import { Client } from "@notionhq/client";

const PROJECTS_DB_ID = "d6a2c6681ee349c0ba0a483391cab615"; // 기존 진행 업무 DB. 같은 위치에 소싱 DB를 만든다.
export const DB_TITLE = "쿠팡 소싱 후보";
export const STATUSES = ["수집", "분석완료", "관심", "등록대기", "제외"];
export const SOURCES = ["아마존", "알리익스프레스", "타오바오", "1688", "수동"];

let client = null;
export function notion() {
  if (!process.env.NOTION_TOKEN) throw new Error("NOTION_TOKEN 환경변수가 없습니다");
  if (!client) client = new Client({ auth: process.env.NOTION_TOKEN, baseUrl: process.env.NOTION_BASE_URL || undefined });
  return client;
}

const SCHEMA = {
  "제목": { title: {} },
  "상태": { select: { options: STATUSES.map((name) => ({ name })) } },
  "소스": { select: { options: SOURCES.map((name) => ({ name })) } },
  "소스ID": { rich_text: {} },
  "소스 URL": { url: {} },
  "이미지": { url: {} },
  "브랜드": { rich_text: {} },
  "카테고리": { rich_text: {} },
  "소싱가": { number: {} },
  "통화": { select: { options: [{ name: "USD" }, { name: "CNY" }, { name: "KRW" }] } },
  "무게kg": { number: {} },
  "리뷰수": { number: {} },
  "평점": { number: {} },
  "순위": { number: {} },
  "한글 키워드": { rich_text: {} },
  "월검색량": { number: {} },
  "검색추세": { number: {} },
  "국내 상품수": { number: {} },
  "직구 비중": { number: { format: "percent" } },
  "국내 시세": { number: { format: "won" } },
  "판매가": { number: { format: "won" } },
  "수수료율": { number: { format: "percent" } },
  "예상 마진": { number: { format: "won" } },
  "점수": { number: {} },
  "판정": { rich_text: {} },
  "경고": { rich_text: {} },
  "분석 근거": { rich_text: {} },
  "메모": { rich_text: {} },
  "수집일": { date: {} },
  "분석일": { date: {} },
};

let dbId = null;

export async function findDb() {
  if (process.env.SOURCING_DB_ID) return process.env.SOURCING_DB_ID;
  if (dbId) return dbId;
  const res = await notion().search({ query: DB_TITLE, filter: { property: "object", value: "database" }, page_size: 20 });
  const hit = res.results.find((d) => !d.archived && !d.in_trash && (d.title || []).map((t) => t.plain_text).join("") === DB_TITLE);
  if (hit) dbId = hit.id;
  return dbId;
}

export async function requireDb() {
  const id = await findDb();
  if (!id) {
    const e = new Error("소싱 후보 저장소가 아직 없습니다. 화면의 '저장소 만들기'를 먼저 눌러 주세요.");
    e.code = "NO_DB";
    throw e;
  }
  return id;
}

export async function createDb() {
  const existing = await findDb();
  if (existing) return { id: existing, created: false };
  let parent;
  if (process.env.SOURCING_PARENT_PAGE_ID) {
    parent = { type: "page_id", page_id: process.env.SOURCING_PARENT_PAGE_ID };
  } else {
    const ref = await notion().databases.retrieve({ database_id: PROJECTS_DB_ID });
    if (ref.parent?.type !== "page_id") {
      throw new Error("기존 DB가 페이지 아래에 있지 않아 위치를 정할 수 없습니다. SOURCING_PARENT_PAGE_ID 환경변수에 Notion 페이지 ID를 넣어 주세요.");
    }
    parent = { type: "page_id", page_id: ref.parent.page_id };
  }
  const db = await notion().databases.create({ parent, title: [{ type: "text", text: { content: DB_TITLE } }], properties: SCHEMA });
  dbId = db.id;
  return { id: db.id, created: true, url: db.url };
}

// ── 변환 ─────────────────────────────────────────────────────────────
const text = (rt) => (Array.isArray(rt) ? rt.map((t) => t.plain_text || "").join("") : "");

// Notion rich_text는 조각당 2000자 제한
export function richText(s) {
  const str = String(s ?? "");
  const chunks = [];
  for (let i = 0; i < str.length && chunks.length < 20; i += 1900) chunks.push({ text: { content: str.slice(i, i + 1900) } });
  return chunks;
}

function parseJson(s) {
  try { return s ? JSON.parse(s) : null; } catch { return null; }
}

export function fromPage(page) {
  const p = page.properties;
  const evidence = parseJson(text(p["분석 근거"]?.rich_text)) || {};
  return {
    id: page.id,
    notionUrl: page.url,
    title: text(p["제목"]?.title),
    status: p["상태"]?.select?.name || "수집",
    source: p["소스"]?.select?.name || "수동",
    sourceId: text(p["소스ID"]?.rich_text),
    url: p["소스 URL"]?.url || "",
    image: p["이미지"]?.url || "",
    brand: text(p["브랜드"]?.rich_text),
    category: text(p["카테고리"]?.rich_text),
    sourcePrice: p["소싱가"]?.number ?? null,
    currency: p["통화"]?.select?.name || "USD",
    weightKg: p["무게kg"]?.number ?? null,
    reviews: p["리뷰수"]?.number ?? null,
    rating: p["평점"]?.number ?? null,
    rank: p["순위"]?.number ?? null,
    keyword: text(p["한글 키워드"]?.rich_text),
    monthlySearch: p["월검색량"]?.number ?? null,
    trendPct: p["검색추세"]?.number ?? null,
    domesticRefPrice: p["국내 시세"]?.number ?? null,
    salePrice: p["판매가"]?.number ?? null,
    feeRate: p["수수료율"]?.number ?? null,
    score: p["점수"]?.number ?? null,
    memo: text(p["메모"]?.rich_text),
    collectedAt: p["수집일"]?.date?.start || null,
    analyzedAt: p["분석일"]?.date?.start || null,
    gap: evidence.gap || null,
    alternates: evidence.alternates || [],
    weightEstimated: !!evidence.weightEstimated,
    notes: evidence.notes || [],
  };
}

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// 넘겨받은 필드만 Notion 속성으로 바꾼다
export function toProperties(c) {
  const p = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(c, k);
  if (has("title")) p["제목"] = { title: richText(String(c.title).slice(0, 300)) };
  if (has("status")) p["상태"] = { select: { name: c.status } };
  if (has("source")) p["소스"] = { select: { name: c.source } };
  if (has("sourceId")) p["소스ID"] = { rich_text: richText(c.sourceId) };
  if (has("url")) p["소스 URL"] = { url: c.url || null };
  if (has("image")) p["이미지"] = { url: c.image || null };
  if (has("brand")) p["브랜드"] = { rich_text: richText(c.brand || "") };
  if (has("category")) p["카테고리"] = { rich_text: richText(c.category || "") };
  if (has("sourcePrice")) p["소싱가"] = { number: num(c.sourcePrice) };
  if (has("currency")) p["통화"] = { select: { name: c.currency || "USD" } };
  if (has("weightKg")) p["무게kg"] = { number: num(c.weightKg) };
  if (has("reviews")) p["리뷰수"] = { number: num(c.reviews) };
  if (has("rating")) p["평점"] = { number: num(c.rating) };
  if (has("rank")) p["순위"] = { number: num(c.rank) };
  if (has("keyword")) p["한글 키워드"] = { rich_text: richText(c.keyword || "") };
  if (has("monthlySearch")) p["월검색량"] = { number: num(c.monthlySearch) };
  if (has("trendPct")) p["검색추세"] = { number: num(c.trendPct) };
  if (has("domesticCount")) p["국내 상품수"] = { number: num(c.domesticCount) };
  if (has("overseasShare")) p["직구 비중"] = { number: num(c.overseasShare) };
  if (has("domesticRefPrice")) p["국내 시세"] = { number: num(c.domesticRefPrice) };
  if (has("salePrice")) p["판매가"] = { number: num(c.salePrice) };
  if (has("feeRate")) p["수수료율"] = { number: num(c.feeRate) };
  if (has("expectedMargin")) p["예상 마진"] = { number: num(c.expectedMargin) };
  if (has("score")) p["점수"] = { number: num(c.score) };
  if (has("verdict")) p["판정"] = { rich_text: richText(c.verdict || "") };
  if (has("warnings")) p["경고"] = { rich_text: richText(c.warnings || "") };
  if (has("evidence")) p["분석 근거"] = { rich_text: richText(JSON.stringify(c.evidence)) };
  if (has("memo")) p["메모"] = { rich_text: richText(c.memo || "") };
  if (has("collectedAt")) p["수집일"] = { date: c.collectedAt ? { start: c.collectedAt } : null };
  if (has("analyzedAt")) p["분석일"] = { date: c.analyzedAt ? { start: c.analyzedAt } : null };
  return p;
}

export function kstToday() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ── 조회·저장 ────────────────────────────────────────────────────────
export async function listCandidates({ status, limit = 400 } = {}) {
  const database_id = await requireDb();
  const out = [];
  let cursor;
  do {
    const res = await notion().databases.query({
      database_id,
      page_size: 100,
      start_cursor: cursor,
      filter: status ? { property: "상태", select: { equals: status } } : undefined,
      sorts: [{ timestamp: "created_time", direction: "descending" }],
    });
    out.push(...res.results.map(fromPage));
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor && out.length < limit);
  return out.slice(0, limit);
}

export async function getCandidate(id) {
  return fromPage(await notion().pages.retrieve({ page_id: id }));
}

export async function existingSourceIds(ids) {
  const database_id = await requireDb();
  const found = new Set();
  for (let i = 0; i < ids.length; i += 25) {
    const batch = ids.slice(i, i + 25);
    const res = await notion().databases.query({
      database_id,
      page_size: 100,
      filter: { or: batch.map((id) => ({ property: "소스ID", rich_text: { equals: id } })) },
    });
    for (const page of res.results) found.add(text(page.properties["소스ID"]?.rich_text));
  }
  return found;
}

export async function addCandidate(c) {
  const database_id = await requireDb();
  const page = await notion().pages.create({
    parent: { database_id },
    properties: toProperties({ status: "수집", collectedAt: kstToday(), ...c }),
  });
  return fromPage(page);
}

// 이미 있는 소스ID는 건너뛴다. Notion 속도 제한(초당 약 3건)에 맞춰 3개씩 저장.
export async function addMany(items) {
  const withId = items.filter((i) => i.sourceId);
  const dup = withId.length ? await existingSourceIds(withId.map((i) => i.sourceId)) : new Set();
  const fresh = items.filter((i) => !i.sourceId || !dup.has(i.sourceId));
  const added = [];
  for (let i = 0; i < fresh.length; i += 3) {
    const done = await Promise.all(fresh.slice(i, i + 3).map((c) => addCandidate(c)));
    added.push(...done);
  }
  return { added, skipped: items.length - fresh.length };
}

export async function updateCandidate(id, fields) {
  const page = await notion().pages.update({ page_id: id, properties: toProperties(fields) });
  return fromPage(page);
}
