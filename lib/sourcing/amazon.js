// 아마존 데이터 수집. 직접 크롤링하지 않고 데이터 API(Rainforest API)를 통한다.
// 다른 공급자로 바꿀 때는 이 파일의 fetchList / fetchDetail 만 교체하면 된다.

export const AMAZON_CATEGORIES = [
  { slug: "home-garden", label: "홈·키친" },
  { slug: "kitchen", label: "주방용품" },
  { slug: "hi", label: "공구·홈인테리어" },
  { slug: "sporting-goods", label: "스포츠·아웃도어" },
  { slug: "pet-supplies", label: "반려동물용품" },
  { slug: "office-products", label: "사무·문구" },
  { slug: "automotive", label: "자동차용품" },
  { slug: "lawn-garden", label: "정원·야외" },
  { slug: "arts-crafts", label: "공예·취미" },
  { slug: "electronics", label: "전자기기" },
  { slug: "beauty", label: "뷰티" },
  { slug: "baby-products", label: "유아용품" },
  { slug: "toys-and-games", label: "완구" },
];

export function amazonConfigured() {
  return !!process.env.RAINFOREST_API_KEY;
}

export function listUrl(mode, slug) {
  if (mode === "movers") return `https://www.amazon.com/gp/movers-and-shakers/${slug}`;
  return `https://www.amazon.com/Best-Sellers/zgbs/${slug}`;
}

async function call(params) {
  const qs = new URLSearchParams({ api_key: process.env.RAINFOREST_API_KEY, amazon_domain: "amazon.com", ...params });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 40000);
  try {
    const res = await fetch(`https://api.rainforestapi.com/request?${qs}`, { signal: ctrl.signal });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.request_info?.success === false) {
      throw new Error(`아마존 데이터 API ${res.status}: ${body?.request_info?.message || "응답을 해석하지 못했습니다"}`);
    }
    return body;
  } finally {
    clearTimeout(t);
  }
}

const num = (v) => {
  const n = typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : Number(v);
  return Number.isFinite(n) ? n : null;
};

export function normalizeItem(it) {
  if (!it || !it.asin || !it.title) return null;
  const price = it.price?.value ?? it.prices?.[0]?.value ?? null;
  const currency = it.price?.currency ?? it.prices?.[0]?.currency ?? "USD";
  return {
    source: "아마존",
    sourceId: String(it.asin),
    title: String(it.title).slice(0, 300),
    url: `https://www.amazon.com/dp/${it.asin}`,
    image: it.image || null,
    brand: it.brand || null,
    category: it.current_category?.name || it.categories?.[0]?.name || null,
    sourcePrice: num(price),
    currency: currency === "USD" ? "USD" : currency,
    rating: num(it.rating),
    reviews: num(it.ratings_total),
    rank: num(it.rank ?? it.position),
  };
}

export function normalizeList(body) {
  const raw = body?.bestsellers || body?.search_results || [];
  return raw.map(normalizeItem).filter(Boolean);
}

// mode: "movers"(급상승) | "bestsellers" | "search"
export async function fetchList({ mode, slug, url, term }) {
  let body;
  if (mode === "search") {
    if (!term) throw new Error("검색어가 필요합니다");
    body = await call({ type: "search", search_term: term });
  } else {
    body = await call({ type: "bestsellers", url: url || listUrl(mode, slug) });
  }
  return normalizeList(body);
}

const KG = { pounds: 0.4536, pound: 0.4536, lbs: 0.4536, lb: 0.4536, ounces: 0.02835, ounce: 0.02835, oz: 0.02835, kilograms: 1, kg: 1, grams: 0.001, g: 0.001 };

export function parseWeightKg(text) {
  const m = String(text || "").toLowerCase().match(/([\d.]+)\s*(pounds?|lbs?|ounces?|oz|kilograms?|kg|grams?|g)\b/);
  if (!m) return null;
  const kg = Number(m[1]) * KG[m[2]];
  return Number.isFinite(kg) && kg > 0 ? Math.round(kg * 100) / 100 : null;
}

export function normalizeDetail(body) {
  const p = body?.product;
  if (!p) return {};
  const specs = [...(p.specifications || []), ...(p.attributes || [])];
  const find = (re) => specs.find((s) => re.test(s?.name || ""))?.value;
  const weight = parseWeightKg(p.weight) ?? parseWeightKg(find(/weight/i)) ?? parseWeightKg(p.dimensions);
  return {
    weightKg: weight,
    brand: p.brand || find(/^brand/i) || null,
    category: p.categories?.map((c) => c.name).filter(Boolean).slice(-2).join(" > ") || null,
    sourcePrice: num(p.buybox_winner?.price?.value),
  };
}

// 무게·브랜드 보강 (호출 1회 = 크레딧 1)
export async function fetchDetail(asin) {
  return normalizeDetail(await call({ type: "product", asin }));
}
