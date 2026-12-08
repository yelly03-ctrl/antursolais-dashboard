import { guard, fail } from "../../../lib/sourcing/api";
import { fetchList, amazonConfigured, AMAZON_CATEGORIES } from "../../../lib/sourcing/amazon";
import { addMany, requireDb } from "../../../lib/sourcing/store";
import { checkRules, hasBlock } from "../../../lib/sourcing/rules";

export const config = { maxDuration: 60 };

// 아마존 목록을 가져와 후보로 저장한다. 제외 권고 품목(식품·유명 브랜드 등)은 저장하지 않는다.
export async function collect({ mode, slug, url, term, limit = 30 }) {
  const items = await fetchList({ mode, slug, url, term });
  const kept = [];
  let filtered = 0;
  for (const it of items) {
    if (hasBlock(checkRules(it))) { filtered += 1; continue; }
    kept.push(it);
    if (kept.length >= limit) break;
  }
  const { added, skipped } = await addMany(kept);
  return { fetched: items.length, filtered, duplicates: skipped, added: added.length, items: added };
}

export default async function handler(req, res) {
  if (!guard(req, res, ["POST"])) return;
  try {
    if (!amazonConfigured()) {
      return res.status(503).json({ error: "RAINFOREST_API_KEY 환경변수가 없어 아마존 목록을 가져올 수 없습니다. 키를 넣기 전에는 '직접 추가'로 상품을 등록해 주세요.", code: "NO_AMAZON_KEY" });
    }
    await requireDb();
    const b = req.body || {};
    const mode = ["movers", "bestsellers", "search"].includes(b.mode) ? b.mode : "movers";
    const slug = AMAZON_CATEGORIES.some((c) => c.slug === b.slug) ? b.slug : AMAZON_CATEGORIES[0].slug;
    const url = typeof b.url === "string" && /^https:\/\/www\.amazon\.com\//.test(b.url) ? b.url : undefined;
    const term = String(b.term || "").trim().slice(0, 100);
    if (mode === "search" && !term) return res.status(400).json({ error: "검색어를 입력해 주세요" });
    const limit = Math.max(1, Math.min(40, Number(b.limit) || 30));
    res.status(200).json(await collect({ mode, slug, url, term, limit }));
  } catch (e) {
    fail(res, e);
  }
}
