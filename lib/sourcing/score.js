import { mergeSettings } from "./settings.js";
import { computeMargin, suggestSalePrice } from "./margin.js";
import { hasBlock } from "./rules.js";

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
// 조회하지 못한 값(null·빈 값)은 0이 아니라 "없음"으로 다룬다
const numOrNaN = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

export const MAX = { demand: 30, gap: 30, margin: 25, logistics: 15 };

// 수요 (30점): 월 검색량은 로그 척도. 약 300회에서 0점, 3만 회 이상에서 만점. 추세로 가감.
export function demandScore(monthlySearch, trendPct) {
  if (!Number.isFinite(monthlySearch)) return null;
  const base = clamp((Math.log10(Math.max(monthlySearch, 1)) - 2.5) / 2, 0, 1) * 24;
  let bonus = 0;
  if (Number.isFinite(trendPct)) {
    if (trendPct >= 20) bonus = 6;
    else if (trendPct > 0) bonus = 3;
    else if (trendPct <= -20) bonus = -4;
  }
  return Math.round(clamp(base + bonus, 0, MAX.demand));
}

// 공백 (30점): 상위 노출 상품 중 해외직구 비중이 높고 국내 판매자가 적을수록 높다.
export function gapScore(gap) {
  if (!gap || !Number.isFinite(gap.sampled)) return null;
  if (gap.sampled === 0) return 24; // 국내에 아예 없는 상품. 검색 수요로 교차 확인해야 한다.
  const share = clamp(gap.overseasShare ?? 0, 0, 1) * 18;
  const d = gap.domesticCount ?? 0;
  const scarcity = d === 0 ? 12 : d <= 3 ? 8 : d <= 8 ? 4 : 0;
  return Math.round(clamp(share + scarcity, 0, MAX.gap));
}

// 마진 (25점): 마진율 35%에서 만점. 건당 마진이 최소 기준 미만이면 8점으로 제한.
export function marginScore(m, s) {
  if (!m) return null;
  if (m.margin <= 0) return 0;
  const pts = clamp(m.marginRate / 0.35, 0, 1) * MAX.margin;
  return Math.round(m.margin < s.minMarginKRW ? Math.min(pts, 8) : pts);
}

// 유통 편의 (15점): 무게와 품목 특성으로 감점.
export function logisticsScore(candidate, flags, m) {
  let pts = MAX.logistics;
  const w = Number(candidate.weightKg);
  if (!(w > 0)) pts -= 2;
  else if (w > 2) pts -= 6;
  else if (w > 1) pts -= 3;
  for (const f of flags || []) pts -= f.logistics || 0;
  if (m && m.cost.overDutyFree) pts -= 3;
  return Math.round(clamp(pts, 0, MAX.logistics));
}

// candidate 필드: sourcePrice, currency, source, weightKg, salePrice, domesticRefPrice, feeRate,
//                 monthlySearch, trendPct, gap{sampled, overseasShare, domesticCount}
export function scoreCandidate(candidate, flags, settings) {
  const s = mergeSettings(settings);
  const suggestion = suggestSalePrice(candidate, s);
  const m = suggestion ? computeMargin(candidate, suggestion.price, s) : null;
  const parts = {
    demand: demandScore(numOrNaN(candidate.monthlySearch), numOrNaN(candidate.trendPct)),
    gap: gapScore(candidate.gap),
    margin: marginScore(m, s),
    logistics: logisticsScore(candidate, flags, m),
  };
  const analyzed = parts.demand !== null && parts.gap !== null;
  let total = null;
  if (analyzed) {
    total = parts.demand + parts.gap + (parts.margin ?? 0) + parts.logistics;
    if (hasBlock(flags)) total = Math.min(total, 30);
  }
  return {
    total,
    parts,
    blocked: hasBlock(flags),
    priceBasis: suggestion ? suggestion.basis : null,
    margin: m,
    verdict: verdict(total, parts, flags, m, s),
  };
}

function verdict(total, parts, flags, m, s) {
  if (hasBlock(flags)) return "제외 권고";
  if (total === null) return "미분석";
  if (m && m.margin < s.minMarginKRW) return "마진 부족";
  if (total >= 70) return "유망";
  if (total >= 50) return "검토";
  return "보류";
}
