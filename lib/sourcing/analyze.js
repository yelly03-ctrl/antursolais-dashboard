import { mergeSettings } from "./settings.js";
import { checkRules } from "./rules.js";
import { scoreCandidate } from "./score.js";
import { liveRates } from "./fx.js";
import * as naver from "./naver.js";
import * as keywords from "./keywords.js";
import * as amazon from "./amazon.js";
import { updateCandidate, kstToday } from "./store.js";

// 화면에서 받은 설정에 실시간 환율을 반영한다 (fxAuto가 false면 입력값 그대로)
export async function resolveSettings(partial) {
  const s = mergeSettings(partial);
  if (partial && partial.fxAuto === false) return s;
  const live = await liveRates();
  if (live) {
    s.fxUSD = live.USD;
    s.fxCNY = live.CNY;
  }
  return s;
}

export function integrations() {
  return {
    amazon: amazon.amazonConfigured(),
    searchVolume: naver.searchAdConfigured(),
    shopping: naver.openApiConfigured(),
    keywords: keywords.llmConfigured(),
  };
}

const message = (e) => (e && e.message ? e.message : String(e));

// 후보 하나를 분석해 Notion에 기록한다. 외부 호출이 실패해도 나머지 항목은 계속 채운다.
async function analyzeOne(c, s, opts) {
  const notes = [];
  const patch = {};
  let work = { ...c };

  if (opts.enrich && work.source === "아마존" && work.sourceId && !(work.weightKg > 0 && !work.weightEstimated) && amazon.amazonConfigured()) {
    try {
      const d = await amazon.fetchDetail(work.sourceId);
      if (d.weightKg) { work.weightKg = d.weightKg; work.weightEstimated = false; patch.weightKg = d.weightKg; }
      if (d.brand && !work.brand) { work.brand = d.brand; patch.brand = d.brand; }
      if (d.category && !work.category) { work.category = d.category; patch.category = d.category; }
      if (d.sourcePrice && !work.sourcePrice) { work.sourcePrice = d.sourcePrice; patch.sourcePrice = d.sourcePrice; }
    } catch (e) {
      notes.push(`아마존 상세 조회 실패: ${message(e)}`);
    }
  }

  if (!work.keyword) {
    notes.push("한글 키워드가 없어 국내 수요를 조회하지 못했습니다. 키워드를 입력한 뒤 다시 분석해 주세요.");
  } else {
    if (naver.searchAdConfigured()) {
      try {
        const vols = await naver.monthlySearchVolume([work.keyword, ...(work.alternates || [])]);
        const ranked = Object.entries(vols).sort((a, b) => b[1].total - a[1].total);
        if (ranked.length) {
          const [best, v] = ranked[0];
          if (best !== work.keyword && !opts.keepKeyword) {
            notes.push(`검색량이 더 많은 "${best}"로 키워드를 바꿨습니다 (기존: ${work.keyword}).`);
            work.alternates = [work.keyword, ...(work.alternates || []).filter((a) => a !== best)].slice(0, 2);
            work.keyword = best;
          }
          work.monthlySearch = vols[work.keyword]?.total ?? v.total;
        } else {
          work.monthlySearch = 0;
          notes.push("네이버 키워드 도구에 검색량이 잡히지 않는 키워드입니다.");
        }
      } catch (e) {
        notes.push(`검색량 조회 실패: ${message(e)}`);
      }
    } else {
      notes.push("네이버 검색광고 API 키가 없어 검색량을 조회하지 못했습니다.");
    }

    if (naver.openApiConfigured()) {
      try {
        work.gap = await naver.shoppingGap(work.keyword);
        if (work.gap.refPrice) work.domesticRefPrice = work.gap.refPrice;
      } catch (e) {
        notes.push(`네이버쇼핑 조회 실패: ${message(e)}`);
      }
      try {
        const t = await naver.searchTrend(work.keyword);
        if (t !== null) work.trendPct = t;
      } catch (e) {
        notes.push(`검색 추세 조회 실패: ${message(e)}`);
      }
    } else {
      notes.push("네이버 검색 API 키가 없어 국내 판매 현황을 조회하지 못했습니다.");
    }
  }

  const flags = checkRules(work);
  const result = scoreCandidate(work, flags, s);
  const analyzed = result.total !== null;

  Object.assign(patch, {
    keyword: work.keyword || "",
    monthlySearch: work.monthlySearch ?? null,
    trendPct: work.trendPct ?? null,
    domesticCount: work.gap ? work.gap.domesticCount : null,
    overseasShare: work.gap ? work.gap.overseasShare : null,
    domesticRefPrice: work.domesticRefPrice ?? null,
    expectedMargin: result.margin ? result.margin.margin : null,
    score: result.total,
    verdict: result.verdict,
    warnings: flags.map((f) => f.label).join(" / "),
    evidence: { gap: work.gap || null, alternates: work.alternates || [], weightEstimated: !!work.weightEstimated, notes },
    analyzedAt: kstToday(),
  });
  if (work.weightEstimated && work.weightKg) patch.weightKg = work.weightKg;
  if (analyzed && c.status === "수집") patch.status = "분석완료";

  return updateCandidate(c.id, patch);
}

// candidates: store.fromPage 형태. 반환: [{ id, ok, candidate?, error? }]
export async function analyzeCandidates(candidates, settings, opts = {}) {
  const s = mergeSettings(settings);
  const list = candidates.map((c) => ({ ...c }));

  const needKeyword = list.filter((c) => !c.keyword);
  if (needKeyword.length && keywords.llmConfigured()) {
    try {
      const got = await keywords.suggestKeywords(needKeyword.map((c) => ({ id: c.id, title: c.title, category: c.category })));
      for (const c of needKeyword) {
        const k = got[c.id];
        if (!k) continue;
        c.keyword = k.keyword;
        c.alternates = k.alternates;
        if (!(c.weightKg > 0) && k.weightKg) { c.weightKg = k.weightKg; c.weightEstimated = true; }
      }
    } catch (e) {
      for (const c of needKeyword) c._keywordError = message(e);
    }
  }

  const results = [];
  for (let i = 0; i < list.length; i += 2) {
    const batch = list.slice(i, i + 2);
    const done = await Promise.all(
      batch.map(async (c) => {
        try {
          const updated = await analyzeOne(c, s, opts);
          if (c._keywordError) updated.notes = [`키워드 자동 생성 실패: ${c._keywordError}`, ...(updated.notes || [])];
          return { id: c.id, ok: true, candidate: updated };
        } catch (e) {
          return { id: c.id, ok: false, error: message(e) };
        }
      })
    );
    results.push(...done);
    if (opts.deadline && Date.now() > opts.deadline) break;
  }
  return results;
}
