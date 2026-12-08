import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, mergeSettings } from "../lib/sourcing/settings.js";
import { computeMargin, priceForTargetMargin, shippingKRW, suggestSalePrice, unitCost } from "../lib/sourcing/margin.js";
import { checkRules, hasBlock, detectBrand } from "../lib/sourcing/rules.js";
import { demandScore, gapScore, scoreCandidate } from "../lib/sourcing/score.js";
import { signSearchAd, parseCount, pickVolumes, analyzeGap, trendFromRatios, isOverseasListing } from "../lib/sourcing/naver.js";
import { normalizeList, normalizeDetail, parseWeightKg, listUrl } from "../lib/sourcing/amazon.js";
import { ratesFromUsdBase } from "../lib/sourcing/fx.js";
import { parseKeywordResponse } from "../lib/sourcing/keywords.js";
import { toProperties, fromPage, richText } from "../lib/sourcing/store.js";

const S = mergeSettings({ fxUSD: 1400, fxCNY: 195 });
const item = { source: "아마존", currency: "USD", sourcePrice: 20, weightKg: 0.4 };

test("운송비: 0.5kg 단위로 올라간다", () => {
  assert.equal(shippingKRW(0.4, "US", S), 9000);
  assert.equal(shippingKRW(0.5, "US", S), 9000);
  assert.equal(shippingKRW(0.51, "US", S), 11500);
  assert.equal(shippingKRW(1.2, "CN", S), 6000 + 2 * 1500);
  assert.equal(shippingKRW(null, "US", S), 11500); // 무게 미상은 0.7kg 가정
});

test("마진: 손으로 계산한 값과 일치한다", () => {
  const m = computeMargin(item, 60000, S);
  // 소싱 20*1400*1.02=28560, 운송 9000, 반품 0.03*25000=750 → 원가 38310
  assert.equal(m.cost.source, 28560);
  assert.equal(m.cost.total, 38310);
  // 수수료 60000*0.108*1.1=7128 → 부가세 전 14562 → 부가세 1324 → 마진 13238
  assert.equal(m.fee, 7128);
  assert.equal(m.vat, 1324);
  assert.equal(m.margin, 13238);
  assert.ok(Math.abs(m.marginRate - 0.2206) < 0.001);
});

test("마진: 부가세 차감을 끄면 그만큼 늘어난다", () => {
  const m = computeMargin(item, 60000, { ...S, vatOnMargin: false });
  assert.equal(m.margin, 14562);
});

test("목표 마진 판매가: 그 가격으로 계산하면 목표 마진율 이상이다", () => {
  const p = priceForTargetMargin(item, S);
  const m = computeMargin(item, p, S);
  assert.ok(m.marginRate >= S.targetMarginRate - 0.002, `rate ${m.marginRate}`);
  assert.equal(p % 100, 0);
});

test("판매가 제안: 직접 입력 > 국내 시세 > 목표 마진 순", () => {
  assert.equal(suggestSalePrice({ ...item, salePrice: 55000, domesticRefPrice: 70000 }, S).price, 55000);
  assert.equal(suggestSalePrice({ ...item, domesticRefPrice: 70000 }, S).price, 66500);
  assert.match(suggestSalePrice(item, S).basis, /목표 마진/);
  assert.equal(suggestSalePrice({ source: "아마존" }, S), null);
});

test("면세 한도: 미국발 200달러, 그 외 150달러", () => {
  assert.equal(unitCost({ ...item, sourcePrice: 180 }, S).overDutyFree, false);
  assert.equal(unitCost({ ...item, sourcePrice: 210 }, S).overDutyFree, true);
  const cn = unitCost({ source: "알리익스프레스", currency: "CNY", sourcePrice: 1200, weightKg: 1 }, S); // 약 167달러
  assert.equal(cn.overDutyFree, true);
  assert.equal(cn.dutyOnSeller, 0); // 기본은 고객 부담
  const seller = unitCost({ ...item, sourcePrice: 210 }, { ...S, dutyPaidBy: "seller" });
  assert.ok(seller.dutyOnSeller > 0 && seller.total > unitCost({ ...item, sourcePrice: 210 }, S).total);
});

test("설정 병합: 잘못된 값은 기본값으로", () => {
  const s = mergeSettings({ fxUSD: "abc", coupangFeeRate: -1, shipUS: { baseKRW: 7000 } });
  assert.equal(s.fxUSD, DEFAULT_SETTINGS.fxUSD);
  assert.equal(s.coupangFeeRate, DEFAULT_SETTINGS.coupangFeeRate);
  assert.equal(s.shipUS.baseKRW, 7000);
  assert.equal(s.shipUS.per500gKRW, DEFAULT_SETTINGS.shipUS.per500gKRW);
});

test("규칙: 식품·브랜드는 제외 권고, 일반 생활용품은 통과", () => {
  assert.ok(hasBlock(checkRules({ title: "Vitamin D3 Supplement 5000 IU" })));
  assert.ok(hasBlock(checkRules({ title: "Stanley Quencher H2.0 Tumbler 40oz" })));
  assert.ok(hasBlock(checkRules({ title: "Travel mug", brand: "YETI" })));
  const plain = checkRules({ title: "Silicone Cable Organizer Clips, 6 Pack" });
  assert.equal(plain.length, 0);
  const warn = checkRules({ title: "Rechargeable Bluetooth Kids Night Light" });
  assert.ok(!hasBlock(warn));
  assert.deepEqual(warn.map((f) => f.id).sort(), ["battery", "kids", "radio"]);
});

test("브랜드: 단어 경계를 지킨다", () => {
  assert.equal(detectBrand("Pineapple corer tool"), null); // apple 오탐 방지
  assert.equal(detectBrand("Command hooks large"), "command");
  assert.equal(detectBrand("Generic strip", "generic,foo"), "generic");
});

test("점수: 수요·공백 경계값", () => {
  assert.equal(demandScore(NaN), null);
  assert.equal(demandScore(300), 0);
  assert.equal(demandScore(40000, 25), 30);
  assert.equal(demandScore(3162, -30), 8); // 로그 중간 12점 - 4
  assert.equal(gapScore(null), null);
  assert.equal(gapScore({ sampled: 40, overseasShare: 1, domesticCount: 0 }), 30);
  assert.equal(gapScore({ sampled: 40, overseasShare: 0, domesticCount: 40 }), 0);
  assert.equal(gapScore({ sampled: 0 }), 24);
});

test("점수: 분석 전에는 합계가 없고, 제외 권고는 30점으로 제한", () => {
  const before = scoreCandidate(item, [], S);
  assert.equal(before.total, null);
  assert.equal(before.verdict, "미분석");
  const full = { ...item, monthlySearch: 20000, trendPct: 30, domesticRefPrice: 70000, gap: { sampled: 40, overseasShare: 0.9, domesticCount: 2 } };
  const good = scoreCandidate(full, [], S);
  assert.ok(good.total >= 70, `total ${good.total}`);
  assert.equal(good.verdict, "유망");
  const blocked = scoreCandidate(full, checkRules({ title: "Nike socks" }), S);
  assert.equal(blocked.total, 30);
  assert.equal(blocked.verdict, "제외 권고");
  const thin = scoreCandidate({ ...full, domesticRefPrice: 44000 }, [], S);
  assert.equal(thin.verdict, "마진 부족");
});

test("네이버 검색광고 서명: HMAC-SHA256 base64", () => {
  // openssl로 계산한 기준값: printf '1700000000000.GET./keywordstool' | openssl dgst -sha256 -hmac secret -binary | base64
  assert.equal(signSearchAd("1700000000000", "GET", "/keywordstool", "secret"), "A6Gzu+sW9C2ovLsH+T+rFrie81KwHy1xrodUFQERKf4=");
});

test("네이버 검색량 파싱", () => {
  assert.equal(parseCount("< 10"), 5);
  assert.equal(parseCount(1200), 1200);
  const v = pickVolumes(
    [{ relKeyword: "케이블정리함", monthlyPcQcCnt: 1200, monthlyMobileQcCnt: 8800, compIdx: "높음" }, { relKeyword: "다른키워드", monthlyPcQcCnt: 1, monthlyMobileQcCnt: 1 }],
    ["케이블 정리함", "cable organizer"]
  );
  assert.deepEqual(v, { "케이블 정리함": { pc: 1200, mobile: 8800, total: 10000, competition: "높음" } });
});

test("네이버쇼핑 공백 분석", () => {
  const shop = {
    total: 1234,
    items: [
      { title: "<b>케이블</b> 정리함 해외직구", mallName: "글로벌샵", lprice: "30000", productType: "2" },
      { title: "케이블 정리함 미국 구매대행", mallName: "직구몰", lprice: "34000", productType: "2" },
      { title: "케이블 정리함", mallName: "Amazon", lprice: "32000", productType: "2" },
      { title: "국산 케이블 정리함", mallName: "국내샵", lprice: "9000", productType: "2" },
      { title: "중고 케이블 정리함", mallName: "중고나라", lprice: "1000", productType: "4" },
    ],
  };
  const g = analyzeGap(shop);
  assert.equal(g.sampled, 4);
  assert.equal(g.overseasCount, 3);
  assert.equal(g.domesticCount, 1);
  assert.equal(g.overseasShare, 0.75);
  assert.equal(g.refPrice, 32000);
  assert.equal(g.samples[0].t, "케이블 정리함 해외직구");
  assert.equal(isOverseasListing({ title: "직수입 정품", mallName: "국내샵" }), false);
  assert.equal(analyzeGap({ items: [] }).sampled, 0);
});

test("검색 추세: 최근 3개월 대 이전 3개월", () => {
  assert.equal(trendFromRatios([10, 10, 10, 12, 12, 12].map((ratio) => ({ ratio }))), 20);
  assert.equal(trendFromRatios([{ ratio: 1 }]), null);
});

test("아마존 응답 정규화", () => {
  const list = normalizeList({
    bestsellers: [
      { rank: 3, asin: "B0TEST0001", title: "Cable Organizer", image: "https://img/x.jpg", rating: 4.6, ratings_total: 1523, price: { value: 12.99, currency: "USD" } },
      { rank: 4, title: "no asin" },
    ],
  });
  assert.equal(list.length, 1);
  assert.deepEqual(
    { id: list[0].sourceId, price: list[0].sourcePrice, rank: list[0].rank, url: list[0].url, reviews: list[0].reviews },
    { id: "B0TEST0001", price: 12.99, rank: 3, url: "https://www.amazon.com/dp/B0TEST0001", reviews: 1523 }
  );
  assert.equal(normalizeList({ search_results: [{ position: 1, asin: "B0TEST0002", title: "X", prices: [{ value: 5, currency: "USD" }] }] })[0].sourcePrice, 5);
  assert.equal(parseWeightKg("1.5 pounds"), 0.68);
  assert.equal(parseWeightKg("8 Ounces"), 0.23);
  assert.equal(parseWeightKg("350 g"), 0.35);
  assert.equal(parseWeightKg("n/a"), null);
  assert.equal(normalizeDetail({ product: { specifications: [{ name: "Item Weight", value: "2 Pounds" }], brand: "Acme" } }).weightKg, 0.91);
  assert.equal(listUrl("movers", "kitchen"), "https://www.amazon.com/gp/movers-and-shakers/kitchen");
});

test("환율 파싱: 범위를 벗어나면 버린다", () => {
  assert.deepEqual(ratesFromUsdBase({ KRW: 1400, CNY: 7 }), { USD: 1400, CNY: 200 });
  assert.equal(ratesFromUsdBase({ KRW: 14, CNY: 7 }), null);
  assert.equal(ratesFromUsdBase({}), null);
});

test("키워드 응답 파싱", () => {
  const out = parseKeywordResponse({
    stop_reason: "end_turn",
    content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify({ items: [{ id: "a", keyword: " 케이블 정리함 ", alternates: ["선정리", "케이블 홀더", "extra"], weightKg: 0.2 }, { id: "b", keyword: "", alternates: [], weightKg: null }] }) }],
  });
  assert.deepEqual(out, { a: { keyword: "케이블 정리함", alternates: ["선정리", "케이블 홀더"], weightKg: 0.2 } });
  assert.throws(() => parseKeywordResponse({ stop_reason: "refusal", content: [] }), /거절/);
});

test("Notion 변환: 넘긴 필드만 쓰고, 읽으면 되돌아온다", () => {
  const props = toProperties({ title: "T", sourcePrice: "12.5", keyword: "키워드", weightKg: "", evidence: { gap: { sampled: 3 }, notes: ["n"] } });
  assert.deepEqual(Object.keys(props).sort(), ["무게kg", "분석 근거", "소싱가", "제목", "한글 키워드"].sort());
  assert.equal(props["소싱가"].number, 12.5);
  assert.equal(props["무게kg"].number, null);
  const page = {
    id: "p1", url: "u",
    properties: {
      "제목": { title: [{ plain_text: "T" }] },
      "소싱가": { number: 12.5 },
      "한글 키워드": { rich_text: [{ plain_text: "키워드" }] },
      "분석 근거": { rich_text: props["분석 근거"].rich_text.map((r) => ({ plain_text: r.text.content })) },
    },
  };
  const c = fromPage(page);
  assert.equal(c.title, "T");
  assert.equal(c.status, "수집");
  assert.equal(c.gap.sampled, 3);
  assert.deepEqual(c.notes, ["n"]);
  assert.equal(richText("가".repeat(4000)).length, 3);
});

test("규칙: 흔한 오탐을 내지 않는다", () => {
  const ids = (title) => checkRules({ title }).map((f) => f.id);
  assert.deepEqual(ids("Coffee Mug Warmer Coaster Pad"), []);
  assert.deepEqual(ids("Digital Meat Thermometer for Grilling"), []);
  assert.deepEqual(ids("Shoe Rack Organizer for Closet, 4 Tier"), []);
  assert.deepEqual(ids("Coat Hangers Non-Slip 20 Pack"), []);
  assert.deepEqual(ids("Adhesive Wall Hooks Heavy Duty"), []);
  assert.deepEqual(ids("Vacuum Insulated Water Bottle 24oz"), []);
  assert.deepEqual(ids("Magnetic Charging Cable Holder for Desk"), []);
  assert.deepEqual(ids("Interactive Dog Toy Ball"), []);
  assert.deepEqual(ids("Snack Containers with Lids"), []);
  // 걸려야 하는 것
  assert.deepEqual(ids("Running Shoes for Men"), ["size"]);
  assert.deepEqual(ids("Womens Summer Dresses"), ["size"]);
  assert.deepEqual(ids("Baby Forehead Thermometer"), ["medical", "kids"]);
  assert.deepEqual(ids("Instant Coffee Pods 48 Count"), ["food"]);
  assert.deepEqual(ids("Cordless Handheld Vacuum Cleaner"), ["electric", "battery"]);
  assert.deepEqual(ids("Kids Toy Storage Bin"), ["kids"]);
  assert.deepEqual(ids("Folding Pocket Knife"), ["customs"]);
});

test("점수: 검색량을 조회하지 못한 후보(null)는 분석 완료로 치지 않는다", () => {
  const gap = { sampled: 40, overseasShare: 0.9, domesticCount: 2 };
  const missing = scoreCandidate({ ...item, monthlySearch: null, trendPct: null, domesticRefPrice: 70000, gap }, [], S);
  assert.equal(missing.parts.demand, null);
  assert.equal(missing.total, null);
  assert.equal(missing.verdict, "미분석");
  const zero = scoreCandidate({ ...item, monthlySearch: 0, trendPct: null, domesticRefPrice: 70000, gap }, [], S);
  assert.equal(zero.parts.demand, 0); // 실제로 검색량이 0인 경우는 0점으로 채점
  assert.notEqual(zero.total, null);
});

test("브랜드: 서버가 내려준 추가 목록으로도 제외된다", () => {
  assert.ok(hasBlock(checkRules({ title: "Acme Desk Tray" }, "acme, other")));
  assert.ok(!hasBlock(checkRules({ title: "Acme Desk Tray" }, "")));
});
