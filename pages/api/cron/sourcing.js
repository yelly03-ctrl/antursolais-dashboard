import { collect } from "../sourcing/discover";
import { amazonConfigured, AMAZON_CATEGORIES } from "../../../lib/sourcing/amazon";
import { analyzeCandidates, resolveSettings, integrations } from "../../../lib/sourcing/analyze";
import { listCandidates, findDb, kstToday } from "../../../lib/sourcing/store";

export const config = { maxDuration: 60 };

// 매일 한 카테고리씩 급상승 상품을 수집하고, 아직 분석하지 않은 후보를 시간 한도 안에서 분석한다.
// 카테고리는 SOURCING_CRON_CATEGORIES(쉼표 구분 slug)로 정한다.
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const started = Date.now();
  const report = { collected: null, analyzed: 0, failed: 0, errors: [] };
  try {
    if (!(await findDb())) return res.status(200).json({ skipped: "소싱 후보 저장소가 없습니다" });

    if (amazonConfigured()) {
      const wanted = (process.env.SOURCING_CRON_CATEGORIES || "home-garden,kitchen,sporting-goods,pet-supplies,office-products,automotive,hi")
        .split(",").map((s) => s.trim()).filter((s) => AMAZON_CATEGORIES.some((c) => c.slug === s));
      if (wanted.length) {
        const day = Math.floor((Date.now() + 9 * 3600 * 1000) / 86400000);
        const slug = wanted[day % wanted.length];
        try {
          const r = await collect({ mode: "movers", slug, limit: 20 });
          report.collected = { slug, fetched: r.fetched, added: r.added, filtered: r.filtered, duplicates: r.duplicates };
        } catch (e) {
          report.errors.push(`수집 실패(${slug}): ${e.message}`);
        }
      }
    }

    const canAnalyze = integrations().searchVolume && integrations().shopping;
    // 상태가 "수집"이면 분석이 끝나지 않은 것이다. 일시적인 연동 오류로 멈춘 후보는 수집 후 7일 동안 하루 한 번 다시 시도한다.
    const today = kstToday();
    const weekAgo = new Date(Date.now() + 9 * 3600 * 1000 - 7 * 86400000).toISOString().slice(0, 10);
    const pending = canAnalyze
      ? (await listCandidates({ status: "수집", limit: 100 }))
          .filter((c) => !c.analyzedAt || (c.analyzedAt < today && (c.collectedAt || "") >= weekAgo))
          .sort((a, b) => (a.analyzedAt ? 1 : 0) - (b.analyzedAt ? 1 : 0))
          .slice(0, 60)
      : [];
    const settings = await resolveSettings();
    for (let i = 0; i < pending.length && Date.now() - started < 38000; i += 6) {
      const results = await analyzeCandidates(pending.slice(i, i + 6), settings, { deadline: started + 48000 });
      report.analyzed += results.filter((r) => r.ok).length;
      const bad = results.filter((r) => !r.ok);
      report.failed += bad.length;
      report.errors.push(...bad.slice(0, 2).map((r) => r.error));
    }
    return res.status(200).json({ success: true, seconds: Math.round((Date.now() - started) / 1000), ...report });
  } catch (e) {
    return res.status(500).json({ error: e.message, ...report });
  }
}
