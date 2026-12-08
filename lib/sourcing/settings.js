// 마진·점수 계산에 쓰는 기본값. 화면의 "설정"에서 바꾸면 브라우저에 저장되고 분석 요청에 함께 전달된다.
// 환율·운송비·수수료는 실제 값과 다를 수 있는 출발점이므로, 본인 배송대행지 요금표와 쿠팡 윙 수수료표에 맞춰 고쳐 쓴다.
export const DEFAULT_SETTINGS = {
  fxUSD: 1400, // 환율 자동 조회 실패 시 쓰는 값
  fxCNY: 195,
  fxMarkup: 0.02, // 해외 결제 수수료 + 환전 스프레드
  usSalesTaxRate: 0, // 미국 배송대행지 소재 주의 판매세 (오리건·델라웨어 0)
  shipUS: { baseKRW: 9000, per500gKRW: 2500 }, // 0.5kg까지 baseKRW, 이후 0.5kg마다 per500gKRW
  shipCN: { baseKRW: 6000, per500gKRW: 1500 },
  unknownWeightKg: 0.7, // 무게를 모를 때 가정하는 값
  coupangFeeRate: 0.108, // 판매수수료 (부가세 별도). 카테고리마다 다르다
  coupangFeeVat: 0.1,
  returnRate: 0.03,
  returnCostKRW: 25000, // 반품 1건당 손실 (해외 반송 대신 폐기·재판매 기준)
  vatOnMargin: true, // 구매대행 수수료 매출에 대한 부가세 (마진의 10/110)
  dutyFreeUSD: 150, // 목록통관 면세 한도. 미국발은 200
  dutyFreeUSDFromUS: 200,
  dutyRate: 0.08,
  importVatRate: 0.1,
  dutyPaidBy: "buyer", // buyer: 고객 부담, seller: 판매가에 포함
  targetMarginRate: 0.25,
  minMarginKRW: 5000,
  undercutRate: 0.05, // 국내 직구 최저가보다 이만큼 싸게 제안
};

export function mergeSettings(partial) {
  const s = { ...DEFAULT_SETTINGS, ...(partial || {}) };
  s.shipUS = { ...DEFAULT_SETTINGS.shipUS, ...((partial && partial.shipUS) || {}) };
  s.shipCN = { ...DEFAULT_SETTINGS.shipCN, ...((partial && partial.shipCN) || {}) };
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const d = DEFAULT_SETTINGS[k];
    if (typeof d === "number") {
      const n = Number(s[k]);
      s[k] = Number.isFinite(n) && n >= 0 ? n : d;
    }
  }
  for (const k of ["shipUS", "shipCN"]) {
    for (const f of ["baseKRW", "per500gKRW"]) {
      const n = Number(s[k][f]);
      s[k][f] = Number.isFinite(n) && n >= 0 ? n : DEFAULT_SETTINGS[k][f];
    }
  }
  if (s.dutyPaidBy !== "seller") s.dutyPaidBy = "buyer";
  s.vatOnMargin = s.vatOnMargin !== false;
  return s;
}

// 소스별 출발 국가
export const SOURCE_REGION = {
  "아마존": "US",
  "알리익스프레스": "CN",
  "타오바오": "CN",
  "1688": "CN",
  "수동": "US",
};
