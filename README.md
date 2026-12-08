# antursolais-dashboard
앙투어솔레 사령탑 SaaS 대시보드

## 해외 소싱 발굴 (`/sourcing`)

국내 검색 수요는 있는데 아직 해외에서만 팔리는 비식품을 찾아, 무재고 구매대행 기준 마진을 계산하는 화면입니다.
후보는 Notion의 "쿠팡 소싱 후보" 데이터베이스에 저장됩니다.

### 점수 (100점)

| 항목 | 배점 | 근거 |
|---|---|---|
| 국내 수요 | 30 | 네이버 월 검색량(로그 척도)과 최근 3개월 추세 |
| 국내 공백 | 30 | 네이버쇼핑 상위 40개 중 해외직구 비중, 국내 판매 상품 수 |
| 마진 | 25 | 판매가 − 소싱가 − 국제 운송비 − 쿠팡 수수료 − 반품 충당 − 부가세 |
| 유통 편의 | 15 | 무게, 배터리·액체·파손·사이즈 품목 여부, 면세 한도 초과 |

식품, 의약품·의료기기, 통관 제한 품목, 유명 브랜드는 "제외 권고"로 분류하고 수집 단계에서 저장하지 않습니다.
규칙은 `lib/sourcing/rules.js`, 계산식은 `lib/sourcing/margin.js`와 `lib/sourcing/score.js`에 있습니다.

### 환경변수 (Vercel → Settings → Environment Variables)

| 변수 | 필수 | 용도 |
|---|---|---|
| `DASHBOARD_PASSWORD` | 필수 | 대시보드 전체 로그인 잠금. 설정하면 모든 화면과 API가 로그인 뒤로 들어갑니다 |
| `NOTION_TOKEN` | 필수 | 기존과 동일 |
| `ANTHROPIC_API_KEY` | 선택 | 영문 상품명 → 한글 검색어 자동 생성 (`SOURCING_LLM_MODEL`로 모델 변경 가능) |
| `NAVER_AD_API_KEY`, `NAVER_AD_SECRET`, `NAVER_AD_CUSTOMER_ID` | 선택 | 네이버 검색광고 API: 월 검색량 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 선택 | 네이버 개발자센터 검색·데이터랩 API: 국내 판매 현황, 검색 추세 |
| `RAINFOREST_API_KEY` | 선택 | 아마존 급상승·베스트셀러 목록 수집 |
| `CRON_SECRET` | 선택 | 매일 자동 수집·분석 (`/api/cron/sourcing`) |
| `SOURCING_CRON_CATEGORIES` | 선택 | 자동 수집할 아마존 카테고리 slug (쉼표 구분) |
| `SOURCING_BRAND_BLOCKLIST` | 선택 | 제외할 브랜드 추가 (쉼표 구분) |
| `SOURCING_DB_ID`, `SOURCING_PARENT_PAGE_ID` | 선택 | 후보 DB를 직접 지정하거나, 만들 위치를 지정 |

선택 항목이 없으면 해당 기능만 빠진 채로 동작합니다. 키가 하나도 없어도 "직접 추가"와 마진 계산은 쓸 수 있습니다.

### 처음 쓸 때

1. `DASHBOARD_PASSWORD`를 넣고 배포한 뒤 `/sourcing`에 접속해 로그인합니다.
2. "저장소 만들기"를 누르면 기존 진행 업무 DB와 같은 Notion 페이지 아래에 후보 DB가 생깁니다.
3. "설정"에서 배송대행지 운송비와 쿠팡 수수료율을 실제 값으로 맞춥니다. 기본값은 출발점일 뿐입니다.
4. "수집" 또는 "직접 추가"로 후보를 넣고, "미분석" 탭에서 분석을 실행합니다.

### 테스트

```
npm test
```
