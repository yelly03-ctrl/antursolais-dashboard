import { mergeSettings, SOURCE_REGION } from "./settings.js";

const round = (n) => Math.round(n);
const roundTo = (n, unit) => Math.round(n / unit) * unit;

export function regionOf(candidate) {
  if (candidate.currency === "CNY") return "CN";
  return SOURCE_REGION[candidate.source] || "US";
}

export function toKRW(amount, currency, s) {
  if (!Number.isFinite(amount)) return null;
  if (currency === "KRW") return amount;
  const fx = currency === "CNY" ? s.fxCNY : s.fxUSD;
  return amount * fx * (1 + s.fxMarkup);
}

export function toUSD(amount, currency, s) {
  if (!Number.isFinite(amount)) return null;
  if (currency === "USD") return amount;
  if (currency === "CNY") return (amount * s.fxCNY) / s.fxUSD;
  return amount / s.fxUSD;
}

export function shippingKRW(weightKg, region, s) {
  const table = region === "CN" ? s.shipCN : s.shipUS;
  const w = Number.isFinite(weightKg) && weightKg > 0 ? weightKg : s.unknownWeightKg;
  const steps = Math.max(0, Math.ceil(w / 0.5) - 1);
  return table.baseKRW + steps * table.per500gKRW;
}

// 판매가를 제외한 건당 원가 (소싱가, 현지 세금, 국제 운송비, 반품 충당, 판매자 부담 관부가세)
export function unitCost(candidate, settings) {
  const s = mergeSettings(settings);
  const price = Number(candidate.sourcePrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  const currency = candidate.currency || "USD";
  const region = regionOf(candidate);
  const source = toKRW(price, currency, s);
  const localTax = region === "US" ? source * s.usSalesTaxRate : 0;
  const shipping = shippingKRW(Number(candidate.weightKg), region, s);
  const returns = s.returnRate * s.returnCostKRW;

  const usd = toUSD(price, currency, s);
  const limit = region === "US" ? s.dutyFreeUSDFromUS : s.dutyFreeUSD;
  const overDutyFree = usd > limit;
  let duty = 0;
  if (overDutyFree) {
    // 과세가격은 물품가 + 운송비로 근사한다. 품목별 관세율은 다르므로 추정치다.
    const dutiable = price * (currency === "CNY" ? s.fxCNY : currency === "KRW" ? 1 : s.fxUSD) + shipping;
    const customs = dutiable * s.dutyRate;
    duty = customs + (dutiable + customs) * s.importVatRate;
  }
  const dutyOnSeller = overDutyFree && s.dutyPaidBy === "seller" ? duty : 0;

  return {
    region,
    source: round(source),
    localTax: round(localTax),
    shipping: round(shipping),
    returns: round(returns),
    duty: round(duty),
    dutyOnSeller: round(dutyOnSeller),
    overDutyFree,
    weightAssumed: !(Number(candidate.weightKg) > 0),
    total: round(source + localTax + shipping + returns + dutyOnSeller),
  };
}

export function effectiveFeeRate(candidate, s) {
  const r = Number(candidate.feeRate);
  const rate = Number.isFinite(r) && r > 0 && r < 1 ? r : s.coupangFeeRate;
  return rate * (1 + s.coupangFeeVat);
}

export function computeMargin(candidate, salePrice, settings) {
  const s = mergeSettings(settings);
  const cost = unitCost(candidate, s);
  const P = Number(salePrice);
  if (!cost || !Number.isFinite(P) || P <= 0) return null;
  const fee = P * effectiveFeeRate(candidate, s);
  const beforeVat = P - fee - cost.total;
  const vat = s.vatOnMargin && beforeVat > 0 ? beforeVat / 11 : 0;
  const margin = beforeVat - vat;
  return {
    salePrice: round(P),
    fee: round(fee),
    cost,
    vat: round(vat),
    margin: round(margin),
    marginRate: margin / P,
  };
}

// 목표 마진율을 맞추는 판매가 (100원 단위 올림)
export function priceForTargetMargin(candidate, settings) {
  const s = mergeSettings(settings);
  const cost = unitCost(candidate, s);
  if (!cost) return null;
  const f = effectiveFeeRate(candidate, s);
  const k = s.vatOnMargin ? 10 / 11 : 1;
  const denom = (1 - f) * k - s.targetMarginRate;
  if (denom <= 0.01) return null;
  return Math.ceil((cost.total * k) / denom / 100) * 100;
}

// 예상 판매가 제안: 국내 직구 최저가가 있으면 그보다 조금 낮게, 없으면 목표 마진 기준
export function suggestSalePrice(candidate, settings) {
  const s = mergeSettings(settings);
  const manual = Number(candidate.salePrice);
  if (Number.isFinite(manual) && manual > 0) return { price: manual, basis: "직접 입력" };
  const ref = Number(candidate.domesticRefPrice);
  if (Number.isFinite(ref) && ref > 0) {
    return { price: roundTo(ref * (1 - s.undercutRate), 100), basis: "국내 직구 시세 기준" };
  }
  const p = priceForTargetMargin(candidate, s);
  return p ? { price: p, basis: "목표 마진 기준 (국내 시세 없음)" } : null;
}
