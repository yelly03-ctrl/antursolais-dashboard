import { guard, fail, loadOwned } from "../../../lib/sourcing/api";
import { listCandidates, addMany, updateCandidate, STATUSES, SOURCES } from "../../../lib/sourcing/store";

const EDITABLE = ["status", "keyword", "salePrice", "sourcePrice", "currency", "weightKg", "feeRate", "memo", "category", "brand"];

function cleanNumber(v, { min = 0, max = Infinity } = {}) {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw Object.assign(new Error("숫자 값이 올바르지 않습니다"), { status: 400 });
  return n;
}

function sanitize(body) {
  const out = {};
  for (const k of EDITABLE) {
    if (!Object.prototype.hasOwnProperty.call(body, k)) continue;
    const v = body[k];
    if (k === "status") {
      if (!STATUSES.includes(v)) throw Object.assign(new Error("알 수 없는 상태입니다"), { status: 400 });
      out.status = v;
    } else if (k === "currency") {
      out.currency = ["USD", "CNY", "KRW"].includes(v) ? v : "USD";
    } else if (k === "feeRate") {
      out.feeRate = cleanNumber(v, { max: 0.5 });
    } else if (["salePrice", "sourcePrice", "weightKg"].includes(k)) {
      out[k] = cleanNumber(v, { max: 1e9 });
    } else {
      out[k] = String(v ?? "").slice(0, k === "memo" ? 1500 : 200);
    }
  }
  return out;
}

export default async function handler(req, res) {
  if (!guard(req, res, ["GET", "POST", "PATCH"])) return;
  try {
    if (req.method === "GET") {
      return res.status(200).json({ items: await listCandidates() });
    }

    if (req.method === "POST") {
      const b = req.body || {};
      const title = String(b.title || "").trim();
      if (!title) return res.status(400).json({ error: "상품명은 필수입니다" });
      const url = String(b.url || "").trim();
      if (url && !/^https?:\/\//i.test(url)) return res.status(400).json({ error: "URL은 http(s)로 시작해야 합니다" });
      const asin = url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1]?.toUpperCase();
      const source = SOURCES.includes(b.source) ? b.source : asin ? "아마존" : "수동";
      const item = {
        title,
        url,
        source,
        sourceId: asin || "",
        ...sanitize({ sourcePrice: b.sourcePrice, currency: b.currency || "USD", weightKg: b.weightKg, keyword: b.keyword || "", memo: b.memo || "" }),
      };
      const { added, skipped } = await addMany([item]);
      if (skipped) return res.status(409).json({ error: "이미 등록된 상품입니다" });
      return res.status(200).json({ item: added[0] });
    }

    const { id, ...rest } = req.body || {};
    if (!id) return res.status(400).json({ error: "id가 필요합니다" });
    const fields = sanitize(rest);
    if (!Object.keys(fields).length) return res.status(400).json({ error: "바꿀 항목이 없습니다" });
    await loadOwned([id]);
    return res.status(200).json({ item: await updateCandidate(id, fields) });
  } catch (e) {
    fail(res, e);
  }
}
