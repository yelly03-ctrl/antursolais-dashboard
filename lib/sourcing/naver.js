import crypto from "crypto";

const TIMEOUT_MS = 8000;

async function fetchJson(url, init = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* 본문이 JSON이 아니면 아래에서 원문으로 보고 */ }
    if (!res.ok) {
      const detail = body?.errorMessage || body?.title || body?.message || text.slice(0, 200);
      throw new Error(`네이버 API ${res.status}: ${detail}`);
    }
    return body;
  } finally {
    clearTimeout(t);
  }
}

// ── 검색광고 API (키워드 도구): 월간 검색량 ─────────────────────────
export function searchAdConfigured() {
  return !!(process.env.NAVER_AD_API_KEY && process.env.NAVER_AD_SECRET && process.env.NAVER_AD_CUSTOMER_ID);
}

export function signSearchAd(timestamp, method, uri, secret) {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${method}.${uri}`).digest("base64");
}

// "< 10" 같은 문자열도 온다
export function parseCount(v) {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return 0;
  if (v.includes("<")) return 5;
  const n = Number(v.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export const normalizeKeyword = (k) => String(k || "").replace(/\s+/g, "").toUpperCase();

export function pickVolumes(keywordList, wanted) {
  const want = wanted.map(normalizeKeyword);
  const out = {};
  for (const row of keywordList || []) {
    const key = normalizeKeyword(row.relKeyword);
    const i = want.indexOf(key);
    if (i === -1) continue;
    out[wanted[i]] = {
      pc: parseCount(row.monthlyPcQcCnt),
      mobile: parseCount(row.monthlyMobileQcCnt),
      total: parseCount(row.monthlyPcQcCnt) + parseCount(row.monthlyMobileQcCnt),
      competition: row.compIdx || null,
    };
  }
  return out;
}

// keywords: 최대 5개. 반환: { [keyword]: { pc, mobile, total, competition } }
export async function monthlySearchVolume(keywords) {
  const list = [...new Set(keywords.map((k) => String(k || "").trim()).filter(Boolean))].slice(0, 5);
  if (!list.length) return {};
  const uri = "/keywordstool";
  const timestamp = String(Date.now());
  const hint = list.map((k) => k.replace(/\s+/g, "")).join(",");
  const body = await fetchJson(
    `https://api.searchad.naver.com${uri}?hintKeywords=${encodeURIComponent(hint)}&showDetail=1`,
    {
      headers: {
        "X-Timestamp": timestamp,
        "X-API-KEY": process.env.NAVER_AD_API_KEY,
        "X-Customer": String(process.env.NAVER_AD_CUSTOMER_ID),
        "X-Signature": signSearchAd(timestamp, "GET", uri, process.env.NAVER_AD_SECRET),
      },
    }
  );
  return pickVolumes(body?.keywordList, list);
}

// ── 검색 API (쇼핑) · 데이터랩 ──────────────────────────────────────
export function openApiConfigured() {
  return !!(process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET);
}

const openHeaders = () => ({
  "X-Naver-Client-Id": process.env.NAVER_CLIENT_ID,
  "X-Naver-Client-Secret": process.env.NAVER_CLIENT_SECRET,
});

const OVERSEAS_WORDS = /해외|직구|구매대행|관부가세|관세포함|미국\s?배송|미국직배|일본직구|독일직구|아마존|iherb|아이허브|us\s?직배/i;
const OVERSEAS_MALLS = /아이허브|iherb|큐텐|qoo10|알리익스프레스|aliexpress|아마존|amazon|이베이|ebay|몰테일|오플|ople|테무|temu|타오바오/i;

const stripTags = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, " ").trim();

export function isOverseasListing(item) {
  return OVERSEAS_WORDS.test(stripTags(item.title)) || OVERSEAS_MALLS.test(item.mallName || "");
}

const median = (arr) => {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
};

// 쇼핑 검색 응답 → 국내 공백 지표
export function analyzeGap(shopResponse) {
  const all = (shopResponse?.items || []).filter((it) => {
    const type = Number(it.productType);
    return !(type >= 4 && type <= 12); // 중고·단종·판매예정 제외
  });
  const rows = all.map((it) => ({
    title: stripTags(it.title),
    mall: it.mallName || "",
    price: Number(it.lprice) || 0,
    link: it.link || "",
    overseas: isOverseasListing(it),
  }));
  const overseas = rows.filter((r) => r.overseas);
  const domestic = rows.filter((r) => !r.overseas);
  const domesticSellers = new Set(domestic.map((r) => r.mall).filter(Boolean));
  const prices = (overseas.length ? overseas : rows).map((r) => r.price).filter((p) => p > 0);
  return {
    totalResults: Number(shopResponse?.total) || 0,
    sampled: rows.length,
    overseasCount: overseas.length,
    domesticCount: domestic.length,
    domesticSellerCount: domesticSellers.size,
    overseasShare: rows.length ? overseas.length / rows.length : 0,
    refPrice: median(prices),
    refPriceBasis: overseas.length ? "직구 상품 중앙값" : "전체 상품 중앙값",
    minPrice: prices.length ? Math.min(...prices) : null,
    samples: rows.slice(0, 6).map((r) => ({ t: r.title.slice(0, 60), m: r.mall.slice(0, 16), p: r.price, o: r.overseas ? 1 : 0 })),
  };
}

export async function shoppingGap(keyword) {
  const body = await fetchJson(
    `https://openapi.naver.com/v1/search/shop.json?query=${encodeURIComponent(keyword)}&display=40&sort=sim`,
    { headers: openHeaders() }
  );
  return analyzeGap(body);
}

// 최근 3개월 평균 대비 그 이전 3개월 평균의 증감률(%)
export function trendFromRatios(data) {
  const ratios = (data || []).map((d) => Number(d.ratio)).filter(Number.isFinite);
  if (ratios.length < 6) return null;
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const recent = avg(ratios.slice(-3));
  const prev = avg(ratios.slice(-6, -3));
  if (prev <= 0) return null;
  return Math.round(((recent - prev) / prev) * 100);
}

export async function searchTrend(keyword, now = new Date()) {
  // 진행 중인 달은 값이 작게 나오므로 지난달까지만 본다
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 5, 1));
  const fmt = (d) => d.toISOString().slice(0, 10);
  const body = await fetchJson("https://openapi.naver.com/v1/datalab/search", {
    method: "POST",
    headers: { ...openHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({
      startDate: fmt(start),
      endDate: fmt(end),
      timeUnit: "month",
      keywordGroups: [{ groupName: keyword, keywords: [keyword] }],
    }),
  });
  return trendFromRatios(body?.results?.[0]?.data);
}
