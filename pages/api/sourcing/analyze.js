import { guard, fail, loadOwned } from "../../../lib/sourcing/api";
import { analyzeCandidates, resolveSettings } from "../../../lib/sourcing/analyze";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (!guard(req, res, ["POST"])) return;
  try {
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, 6) : [];
    if (!ids.length) return res.status(400).json({ error: "분석할 후보를 골라 주세요" });
    const candidates = await loadOwned(ids);
    const settings = await resolveSettings(b.settings);
    const results = await analyzeCandidates(candidates, settings, {
      enrich: !!b.enrich,
      keepKeyword: !!b.keepKeyword,
      deadline: Date.now() + 45000,
    });
    res.status(200).json({ results });
  } catch (e) {
    fail(res, e);
  }
}
