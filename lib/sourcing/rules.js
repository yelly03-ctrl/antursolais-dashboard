// 상품명·브랜드·카테고리 문자열만 보고 거르는 1차 필터다.
// 법적 판단이 아니라 "등록 전에 반드시 확인할 것"을 놓치지 않게 하는 용도다.

// level: block = 제외 권고, warn = 확인 필요.  logistics = 유통 편의 점수 감점
const RULES = [
  { id: "food", level: "block", logistics: 0, label: "식품·건강기능식품 (비식품만 취급)",
    re: /\b(vitamins?|supplements?|protein (powder|bars?)|probiotics?|collagen (peptides|powder)|gummies|softgels|capsules|pet food|dog food|cat food|(dog|cat) treats?|infant formula|baby food|energy drinks?|coffee beans|ground coffee|instant coffee|coffee pods|k-cups?|tea bags|loose leaf tea|snack (bars?|mix|packs?)|candy (bars?|bags?)|beef jerky|hot sauce|seasoning (blend|mix))\b|영양제|건강기능식품|비타민|사료/i },
  { id: "medical", level: "block", logistics: 0, label: "의약품·의료기기 (구매대행 불가 품목 가능성)",
    re: /\b(blood pressure|pulse oximeter|glucose (meter|monitor|test)|(forehead|ear|oral|body|baby|infrared forehead) thermometer|contact lens(es)?|hearing aids?|nebulizer|tens unit|pregnancy test|pain relief|ointment|medicated|syringes?|cpap)\b|의료기기|의약품|혈압계|체온계/i },
  { id: "weapon", level: "block", logistics: 0, label: "도검·호신용품 등 통관 제한 품목",
    re: /\b(pepper spray|stun gun|taser|switchblade|butterfly knife|throwing kni(fe|ves)|crossbow|airsoft|bb gun|slingshot|brass knuckles|machete)\b|도검|석궁|전기충격기/i },
  { id: "customs", level: "warn", logistics: 3, label: "칼·레이저 등 통관 심사 대상 가능성",
    re: /\b(pocket kni(fe|ves)|tactical kni(fe|ves)|hunting kni(fe|ves)|laser pointer)\b/i },
  { id: "adult_tobacco", level: "block", logistics: 0, label: "담배·전자담배·성인용품",
    re: /\b(vape|e-?cigarette|tobacco|nicotine|cigar|hookah)\b|전자담배/i },
  { id: "kids", level: "warn", logistics: 3, label: "어린이제품: KC 안전인증·안전확인 필요 여부 확인",
    re: /^(?!.*\b(dogs?|cats?|pets?|puppy|kitten)\b).*(\b(baby|babies|infant|toddler|kids?|children'?s?|newborn|nursery|teether|pacifier|stroller|car seat|toys?)\b|유아|아기|어린이|완구|장난감)/i },
  { id: "electric", level: "warn", logistics: 3, label: "전기용품: KC 인증·전압(110V) 확인",
    re: /\b(110v|120v|plug[- ]?in|ac adapter|wall charger|power strip|extension cord|space heater|hair dryer|blow dryer|curling iron|flat iron|hair straightener|toaster|air fryer|electric kettle|coffee maker|vacuum cleaner|robot vacuum|handheld vacuum|humidifier|dehumidifier|heating pad|electric blanket|led strip|desk lamp|floor lamp|table lamp|light bulbs?)\b|전기|충전기|어댑터/i },
  { id: "radio", level: "warn", logistics: 1, label: "무선기기: 전파인증 대상 여부 확인",
    re: /\b(bluetooth|wireless|wi-?fi|rf remote|walkie talkie|gps tracker|smart ?watch|earbuds|headphones?)\b|블루투스|무선/i },
  { id: "battery", level: "warn", logistics: 4, label: "배터리 내장: 항공 운송 제한·추가 운임",
    re: /\b(lithium|li-ion|rechargeable|battery powered|batteries included|power bank|cordless)\b|리튬|배터리|충전식/i },
  { id: "liquid", level: "warn", logistics: 4, label: "액체·스프레이·가연성: 항공 운송 제한",
    re: /\b(spray|aerosol|liquid|lotion|shampoo|conditioner|perfume|cologne|nail polish|essential oils?|fragrance oil|lighter fluid|super glue)\b|스프레이|액체|향수/i },
  { id: "chemical", level: "warn", logistics: 3, label: "생활화학제품: 안전확인 신고 대상 여부 확인",
    re: /\b(detergent|bleach|disinfectant|sanitizer|cleaning solution|all[- ]purpose cleaner|stain remover|air freshener|deodorizer|insecticide|bug spray|repellent|pesticide|scented candles?|wax melts?|incense)\b|세제|살균|방향제|탈취제|살충/i },
  { id: "cosmetic", level: "warn", logistics: 2, label: "화장품: 성분·표시 규정 확인",
    re: /\b(serum|moisturizer|sunscreen|spf|makeup|mascara|lipstick|foundation|concealer|skincare|skin care|face mask|toner|cleanser|retinol|hair dye|teeth whitening)\b|화장품|선크림|세럼/i },
  { id: "fragile", level: "warn", logistics: 3, label: "파손 위험: 유리·도자기",
    re: /\b(glass|ceramic|porcelain|crystal|mirror|vase|stoneware)\b|유리|도자기/i },
  { id: "size", level: "warn", logistics: 4, label: "사이즈 교환·반품이 잦은 품목",
    re: /\b(shoe|sneaker|boot|sandal|dress|jacket|coat|jean|legging|bra|shirt|hoodie|sweater|swimsuit)(?:e?s)?\b(?!\s+(?:racks?|organizers?|hangers?|holders?|storage|trays?|bags?|box(?:es)?|brush(?:es)?|horn|trees?|laces?|stands?|hooks?|cabinet|bench|dryer|cleaner|covers?|insoles?))|\b(pants|underwear|ring size)\b(?!\s+(?:racks?|organizers?|hangers?|holders?|storage|trays?|bags?|box(?:es)?|brush(?:es)?|horn|trees?|laces?|stands?|hooks?|cabinet|bench|dryer|cleaner|covers?|insoles?))|신발|의류|원피스/i },
  { id: "bulky", level: "warn", logistics: 5, label: "부피·무게가 큰 품목: 운송비 급증",
    re: /\b(furniture|mattress|sofa|couch|standing desk|office desk|computer desk|bookshelf|treadmill|dumbbells?|kettlebell|weight bench|ladder|gas grill|charcoal grill|kayak|trampoline|\d+\s?gallon)\b|가구|매트리스/i },
];

// 국내에 공식 수입사·상표권자가 있어 판매 중지 신고가 잦은 브랜드. 환경변수 SOURCING_BRAND_BLOCKLIST(쉼표 구분)로 추가한다.
const BRANDS = [
  "apple", "samsung", "sony", "bose", "jbl", "beats", "anker", "logitech", "razer", "gopro", "garmin", "fitbit", "casio",
  "nintendo", "playstation", "xbox", "pokemon", "disney", "marvel", "star wars", "lego", "barbie", "hot wheels", "nerf",
  "funko", "squishmallows", "hello kitty", "sanrio", "nike", "adidas", "new balance", "under armour", "lululemon",
  "the north face", "north face", "patagonia", "columbia", "carhartt", "levi's", "levis", "crocs", "birkenstock", "ugg",
  "ray-ban", "oakley", "stanley", "yeti", "owala", "hydro flask", "contigo", "thermos", "zojirushi", "dyson", "shark",
  "ninja", "kitchenaid", "vitamix", "instant pot", "keurig", "nespresso", "breville", "cuisinart", "le creuset", "lodge",
  "oxo", "pyrex", "tupperware", "rubbermaid", "yankee candle", "bath & body works", "philips", "braun", "oral-b",
  "gillette", "dewalt", "milwaukee", "makita", "bosch", "weber", "coleman", "osprey", "black diamond", "titleist",
  "callaway", "taylormade", "wilson", "spalding", "bic", "sharpie", "crayola", "moleskine", "3m", "command", "scotch",
  "ziploc", "swiffer", "febreze", "tide", "dawn", "clorox", "lysol", "cerave", "cetaphil", "neutrogena", "olaplex",
  "the ordinary", "laneige", "cosrx", "amazon basics", "amazonbasics", "kindle", "echo dot", "fire tv",
];

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function brandList(extra) {
  const more = String(extra ?? (typeof process !== "undefined" ? process.env.SOURCING_BRAND_BLOCKLIST : "") ?? "")
    .split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...BRANDS, ...more])];
}

export function detectBrand(text, extra) {
  const t = ` ${String(text || "").toLowerCase()} `;
  for (const b of brandList(extra)) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRe(b)}([^a-z0-9]|$)`, "i");
    if (re.test(t)) return b;
  }
  return null;
}

// candidate: { title, brand, category }
export function checkRules(candidate, extraBrands) {
  const text = [candidate.title, candidate.category].filter(Boolean).join(" · ");
  const flags = [];
  for (const r of RULES) {
    if (r.re.test(text)) flags.push({ id: r.id, level: r.level, label: r.label, logistics: r.logistics });
  }
  const brand = detectBrand(`${candidate.brand || ""} ${candidate.title || ""}`, extraBrands);
  if (brand) {
    flags.push({ id: "brand", level: "block", logistics: 0, label: `유명 브랜드(${brand}): 상표권 신고·판매 권한 소명 위험` });
  }
  return flags;
}

export const hasBlock = (flags) => (flags || []).some((f) => f.level === "block");
