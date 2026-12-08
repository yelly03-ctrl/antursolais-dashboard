// 환율 자동 조회. 실패하면 null을 돌려주고, 호출한 쪽에서 설정값을 쓴다.
let cache = null; // { at, USD, CNY }

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export function ratesFromUsdBase(rates) {
  const krw = Number(rates?.KRW);
  const cny = Number(rates?.CNY);
  if (!(krw > 500 && krw < 5000) || !(cny > 1 && cny < 20)) return null;
  return { USD: Math.round(krw), CNY: Math.round((krw / cny) * 10) / 10 };
}

export async function liveRates() {
  if (cache && Date.now() - cache.at < 6 * 3600 * 1000) return cache;
  const sources = [
    async () => ratesFromUsdBase((await get("https://open.er-api.com/v6/latest/USD")).rates),
    async () => ratesFromUsdBase((await get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW,CNY")).rates),
  ];
  for (const src of sources) {
    try {
      const r = await src();
      if (r) {
        cache = { ...r, at: Date.now() };
        return cache;
      }
    } catch { /* 다음 출처 시도 */ }
  }
  return null;
}
