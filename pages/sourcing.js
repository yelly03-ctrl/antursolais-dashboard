import { useEffect, useMemo, useState, useCallback } from "react";
import Head from "next/head";
import Link from "next/link";
import { DEFAULT_SETTINGS, mergeSettings } from "../lib/sourcing/settings";
import { checkRules } from "../lib/sourcing/rules";
import { scoreCandidate, MAX } from "../lib/sourcing/score";

const STORE_KEY = "sourcing.settings.v1";
const won = (n) => (Number.isFinite(n) ? `${Math.round(n).toLocaleString("ko-KR")}원` : "–");
const count = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("ko-KR") : "–");
const pct = (n, d = 0) => (Number.isFinite(n) ? `${(n * 100).toFixed(d)}%` : "–");
const money = (n, cur) => (Number.isFinite(n) ? (cur === "KRW" ? won(n) : `${cur === "CNY" ? "¥" : "$"}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`) : "가격 없음");

const TABS = [
  { key: "후보", label: "분석 완료", match: (c) => c.status === "분석완료" },
  { key: "미분석", label: "미분석", match: (c) => c.status === "수집" },
  { key: "관심", label: "관심", match: (c) => c.status === "관심" },
  { key: "등록대기", label: "등록 대기", match: (c) => c.status === "등록대기" },
  { key: "제외", label: "제외", match: (c) => c.status === "제외" },
];

const VERDICT_TONE = { "유망": "good", "검토": "mid", "보류": "low", "마진 부족": "bad", "제외 권고": "bad", "미분석": "none" };

async function api(path, options) {
  const res = await fetch(path, options && options.body ? { ...options, headers: { "Content-Type": "application/json" } } : options);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && body.code === "UNAUTHORIZED") {
    window.location.href = "/login?next=/sourcing";
    throw new Error("로그인이 필요합니다");
  }
  if (!res.ok) throw Object.assign(new Error(body.error || `요청 실패 (${res.status})`), { code: body.code });
  return body;
}

export default function Sourcing() {
  const [status, setStatus] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null); // { tone, text }
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState("후보");
  const [sort, setSort] = useState("score");
  const [open, setOpen] = useState(null);
  const [panel, setPanel] = useState("");
  const [userSettings, setUserSettings] = useState({});
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORE_KEY) || "{}");
      if (saved && typeof saved === "object") setUserSettings(saved);
    } catch { /* 저장된 설정이 깨졌으면 기본값 사용 */ }
  }, []);

  const saveSettings = (next) => {
    setUserSettings(next);
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* 저장 실패는 무시 */ }
  };

  const fxAuto = userSettings.fxAuto !== false;
  const settings = useMemo(() => {
    const s = mergeSettings(userSettings);
    if (fxAuto && status?.rates) { s.fxUSD = status.rates.USD; s.fxCNY = status.rates.CNY; }
    return s;
  }, [userSettings, status, fxAuto]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const st = await api("/api/sourcing/status");
      setStatus(st);
      if (st.passwordSet && st.db) setItems((await api("/api/sourcing/candidates")).items);
    } catch (e) {
      setNotice({ tone: "bad", text: e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(
    () => items.map((c) => {
      const flags = checkRules(c, status?.brandBlocklist || "");
      return { c, flags, r: scoreCandidate(c, flags, settings) };
    }),
    [items, settings, status]
  );

  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, rows.filter((x) => t.match(x.c)).length])), [rows]);

  const visible = useMemo(() => {
    const t = TABS.find((x) => x.key === tab);
    const list = rows.filter((x) => t.match(x.c));
    const by = {
      score: (x) => x.r.total ?? -1,
      margin: (x) => x.r.margin?.margin ?? -Infinity,
      search: (x) => x.c.monthlySearch ?? -1,
    }[sort];
    return by ? [...list].sort((a, b) => by(b) - by(a)) : list;
  }, [rows, tab, sort]);

  const replace = (item) => setItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, ...item } : c)));

  async function run(label, fn) {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ tone: "bad", text: e.message });
    } finally {
      setBusy("");
      setProgress(null);
    }
  }

  const patch = (id, fields) =>
    run(`save:${id}`, async () => {
      const { item } = await api("/api/sourcing/candidates", { method: "PATCH", body: JSON.stringify({ id, ...fields }) });
      replace(item);
    });

  async function analyze(ids, { keepKeyword = false } = {}) {
    let ok = 0;
    const errors = [];
    for (let i = 0; i < ids.length; i += 4) {
      setProgress({ done: i, total: ids.length });
      const { results } = await api("/api/sourcing/analyze", {
        method: "POST",
        body: JSON.stringify({ ids: ids.slice(i, i + 4), settings: { ...userSettings, fxAuto }, enrich: !!userSettings.enrich, keepKeyword }),
      });
      for (const r of results) {
        if (r.ok) { ok += 1; replace(r.candidate); } else errors.push(r.error);
      }
    }
    setNotice(errors.length
      ? { tone: "bad", text: `${ok}건 분석, ${errors.length}건 실패: ${errors[0]}` }
      : { tone: "good", text: `${ok}건을 분석했습니다.` });
  }

  const pendingIds = rows.filter((x) => x.c.status === "수집").map((x) => x.c.id);
  const ready = status && status.passwordSet && status.db;

  return (
    <>
      <Head>
        <title>해외 소싱 발굴 — An Túr Solais</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="robots" content="noindex" />
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
      </Head>

      <div className="wrap">
        <header className="mast">
          <div>
            <Link href="/" className="back">← 대시보드</Link>
            <h1>해외 소싱 발굴</h1>
            <p className="sub">국내 수요는 있는데 아직 해외에서만 팔리는 비식품을 찾아, 무재고 구매대행 기준 마진을 계산합니다.</p>
          </div>
          {ready && (
            <div className="mast-actions">
              <button className={panel === "collect" ? "btn on" : "btn"} onClick={() => setPanel(panel === "collect" ? "" : "collect")}>수집</button>
              <button className={panel === "add" ? "btn on" : "btn"} onClick={() => setPanel(panel === "add" ? "" : "add")}>직접 추가</button>
              <button className={panel === "settings" ? "btn on" : "btn"} onClick={() => setPanel(panel === "settings" ? "" : "settings")}>설정</button>
            </div>
          )}
        </header>

        {notice && <div className={`notice ${notice.tone}`} role="status">{notice.text}<button aria-label="닫기" onClick={() => setNotice(null)}>×</button></div>}

        {loading && !status && <p className="muted">불러오는 중…</p>}

        {status && <Connections status={status} onSetup={() => run("setup", async () => { await api("/api/sourcing/setup", { method: "POST" }); await load(); })} busy={busy === "setup"} />}

        {ready && panel === "collect" && (
          <CollectPanel
            status={status}
            busy={busy === "collect"}
            onCollect={(body) => run("collect", async () => {
              const r = await api("/api/sourcing/discover", { method: "POST", body: JSON.stringify(body) });
              setItems((prev) => [...r.items, ...prev]);
              setTab("미분석");
              setNotice({ tone: "good", text: `${r.fetched}건을 가져와 ${r.added}건을 새로 저장했습니다. (제외 품목 ${r.filtered}건, 중복 ${r.duplicates}건)` });
            })}
          />
        )}

        {ready && panel === "add" && (
          <AddPanel
            busy={busy === "add"}
            onAdd={(body, reset) => run("add", async () => {
              const { item } = await api("/api/sourcing/candidates", { method: "POST", body: JSON.stringify(body) });
              setItems((prev) => [item, ...prev]);
              setTab("미분석");
              setNotice({ tone: "good", text: "후보를 추가했습니다. '미분석' 탭에서 분석을 실행해 주세요." });
              reset();
            })}
          />
        )}

        {ready && panel === "settings" && <SettingsPanel value={userSettings} effective={settings} rates={status.rates} onChange={saveSettings} />}

        {ready && (
          <>
            <nav className="tabs" aria-label="후보 상태">
              {TABS.map((t) => (
                <button key={t.key} className={tab === t.key ? "tab on" : "tab"} onClick={() => setTab(t.key)}>
                  {t.label}<span>{counts[t.key]}</span>
                </button>
              ))}
            </nav>

            <div className="toolbar">
              <label>정렬
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="score">점수순</option>
                  <option value="margin">마진순</option>
                  <option value="search">검색량순</option>
                  <option value="new">최근 수집순</option>
                </select>
              </label>
              {tab === "미분석" && pendingIds.length > 0 && (
                <button className="btn primary" disabled={!!busy} onClick={() => run("analyze", () => analyze(pendingIds.slice(0, 40)))}>
                  {busy === "analyze" && progress ? `분석 중 ${progress.done}/${progress.total}` : `미분석 ${Math.min(pendingIds.length, 40)}건 분석`}
                </button>
              )}
            </div>

            {visible.length === 0 && !loading && (
              <p className="empty">
                {items.length === 0
                  ? "아직 후보가 없습니다. 위의 '수집'으로 아마존 급상승 상품을 가져오거나, '직접 추가'로 눈여겨본 상품을 등록해 주세요."
                  : "이 상태에 해당하는 후보가 없습니다."}
              </p>
            )}

            <ul className="cards">
              {visible.map(({ c, flags, r }) => (
                <Card
                  key={c.id}
                  c={c}
                  flags={flags}
                  r={r}
                  settings={settings}
                  open={open === c.id}
                  busy={busy}
                  onToggle={() => setOpen(open === c.id ? null : c.id)}
                  onPatch={(fields) => patch(c.id, fields)}
                  onAnalyze={(keepKeyword) => run(`analyze:${c.id}`, () => analyze([c.id], { keepKeyword }))}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      <style jsx global>{`
        :root {
          --paper: #f6f2ea; --paper-2: #efe9dd; --card: #fbf9f4; --ink: #18170f; --ink-soft: #45413a; --ink-mute: #7d786c;
          --rule: #d9d2c2; --rule-soft: #e6dfcd; --emerald: #1e4a38; --gold: #8c6a24; --brick: #9e3f2d; --moss: #5c6a3c;
          --sans: "Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, sans-serif;
        }
        * { box-sizing: border-box; }
        html, body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--sans); -webkit-font-smoothing: antialiased; }
        button, input, select, textarea { font: inherit; color: inherit; }
        .wrap { max-width: 1080px; margin: 0 auto; padding: 28px 20px 80px; }
        .mast { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; padding-bottom: 18px; border-bottom: 2px solid var(--ink); margin-bottom: 18px; }
        .back { font-size: 13px; color: var(--ink-mute); text-decoration: none; }
        .mast h1 { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; margin: 6px 0 6px; }
        .sub { margin: 0; font-size: 14px; color: var(--ink-soft); max-width: 60ch; line-height: 1.5; }
        .mast-actions { display: flex; gap: 8px; }
        .btn { padding: 9px 14px; border: 1px solid var(--rule); background: var(--card); border-radius: 6px; font-size: 14px; cursor: pointer; white-space: nowrap; }
        .btn:hover { border-color: var(--ink-mute); }
        .btn.on { background: var(--ink); color: var(--paper); border-color: var(--ink); }
        .btn.primary { background: var(--emerald); color: #fff; border-color: var(--emerald); }
        .btn.small { padding: 6px 10px; font-size: 13px; }
        .btn.danger { color: var(--brick); }
        .btn:disabled { opacity: 0.5; cursor: default; }
        .muted { color: var(--ink-mute); font-size: 14px; }
        .notice { display: flex; justify-content: space-between; gap: 12px; padding: 11px 14px; border-radius: 6px; font-size: 14px; line-height: 1.5; margin-bottom: 14px; border: 1px solid; }
        .notice.good { background: #e9efe6; border-color: #b9c9b3; color: var(--emerald); }
        .notice.bad { background: #f5e6e1; border-color: #dcb3a8; color: var(--brick); }
        .notice button { border: 0; background: none; font-size: 18px; line-height: 1; cursor: pointer; color: inherit; }
        .panel { background: var(--card); border: 1px solid var(--rule); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
        .panel h2 { font-size: 15px; margin: 0 0 4px; }
        .panel p.help { font-size: 13px; color: var(--ink-mute); margin: 0 0 12px; line-height: 1.5; }
        .conn { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px 16px; margin: 10px 0 0; padding: 0; list-style: none; }
        .conn li { font-size: 13px; display: flex; gap: 8px; align-items: baseline; }
        .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--rule); transform: translateY(-1px); }
        .dot.ok { background: var(--emerald); } .dot.no { background: var(--brick); }
        .conn code, .help code { font-size: 12px; background: var(--paper-2); padding: 1px 5px; border-radius: 3px; }
        .form { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; align-items: end; }
        .form label, .toolbar label { display: grid; gap: 4px; font-size: 12px; color: var(--ink-soft); }
        .form .wide { grid-column: 1 / -1; }
        input, select, textarea { padding: 9px 10px; border: 1px solid var(--rule); border-radius: 6px; background: #fff; font-size: 15px; min-width: 0; width: 100%; }
        input:focus, select:focus, textarea:focus, button:focus-visible { outline: 2px solid var(--emerald); outline-offset: 1px; }
        .check { display: flex !important; grid-auto-flow: column; align-items: center; gap: 8px !important; font-size: 13px !important; }
        .check input { width: auto; }
        .tabs { display: flex; gap: 4px; overflow-x: auto; border-bottom: 1px solid var(--rule); margin-top: 20px; }
        .tab { border: 0; background: none; padding: 10px 12px; font-size: 14px; color: var(--ink-mute); cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
        .tab span { margin-left: 6px; font-size: 12px; font-variant-numeric: tabular-nums; }
        .tab.on { color: var(--ink); border-bottom-color: var(--ink); font-weight: 600; }
        .toolbar { display: flex; justify-content: space-between; align-items: end; gap: 12px; margin: 14px 0; }
        .toolbar label { grid-auto-flow: column; align-items: center; gap: 8px; }
        .toolbar select { width: auto; padding: 7px 10px; font-size: 14px; }
        .empty { padding: 40px 16px; text-align: center; color: var(--ink-mute); font-size: 14px; line-height: 1.6; border: 1px dashed var(--rule); border-radius: 8px; }
        .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
        .card { background: var(--card); border: 1px solid var(--rule); border-radius: 8px; padding: 14px; }
        .card.blocked { opacity: 0.75; }
        .head { display: grid; grid-template-columns: 64px 1fr auto; gap: 12px; align-items: start; }
        .thumb { width: 64px; height: 64px; border-radius: 6px; background: #fff; border: 1px solid var(--rule-soft); object-fit: contain; }
        .thumb.none { display: grid; place-items: center; font-size: 11px; color: var(--ink-mute); }
        .title { font-size: 15px; font-weight: 600; line-height: 1.4; margin: 0; overflow-wrap: anywhere; }
        .title a { color: inherit; text-decoration: none; }
        .title a:hover { text-decoration: underline; }
        .meta { font-size: 12.5px; color: var(--ink-mute); margin-top: 4px; line-height: 1.5; }
        .scorebox { text-align: right; min-width: 74px; }
        .score { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1; }
        .score small { font-size: 12px; font-weight: 400; color: var(--ink-mute); }
        .badge { display: inline-block; margin-top: 6px; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
        .badge.good { background: #dfe9dc; color: var(--emerald); } .badge.mid { background: #efe5cc; color: var(--gold); }
        .badge.low, .badge.none { background: var(--paper-2); color: var(--ink-mute); } .badge.bad { background: #f1dcd6; color: var(--brick); }
        .bars { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px; }
        .bar-label { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--ink-mute); margin-bottom: 3px; }
        .bar-label b { color: var(--ink-soft); font-weight: 600; font-variant-numeric: tabular-nums; }
        .track { height: 5px; background: var(--paper-2); border-radius: 3px; overflow: hidden; }
        .fill { height: 100%; background: var(--emerald); border-radius: 3px; }
        .facts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--rule-soft); }
        .fact dt { font-size: 11.5px; color: var(--ink-mute); margin-bottom: 2px; }
        .fact dd { margin: 0; font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
        .fact dd small { display: block; font-size: 12px; font-weight: 400; color: var(--ink-mute); margin-top: 1px; }
        .fact dd.neg { color: var(--brick); }
        .flags { margin: 10px 0 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 6px; }
        .flags li { font-size: 12px; padding: 3px 8px; border-radius: 4px; background: #efe5cc; color: #6d5219; }
        .flags li.block { background: #f1dcd6; color: var(--brick); }
        .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
        .detail { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--rule-soft); display: grid; gap: 16px; }
        .detail h3 { font-size: 13px; margin: 0 0 6px; }
        .ledger { width: 100%; border-collapse: collapse; font-size: 13.5px; }
        .ledger td { padding: 4px 0; border-bottom: 1px solid var(--rule-soft); }
        .ledger td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        .ledger tr.total td { font-weight: 700; border-bottom: 0; padding-top: 7px; }
        .samples { margin: 0; padding: 0; list-style: none; font-size: 13px; }
        .samples li { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; border-bottom: 1px solid var(--rule-soft); }
        .samples .o { color: var(--gold); font-weight: 600; }
        .samples span:last-child { white-space: nowrap; font-variant-numeric: tabular-nums; }
        .notes { margin: 0; padding-left: 18px; font-size: 13px; color: var(--ink-soft); line-height: 1.6; }
        @media (max-width: 640px) {
          .wrap { padding: 18px 14px 60px; }
          .mast h1 { font-size: 22px; }
          .mast-actions { width: 100%; } .mast-actions .btn { flex: 1; }
          .head { grid-template-columns: 52px 1fr; }
          .thumb { width: 52px; height: 52px; }
          .scorebox { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; text-align: left; }
          .badge { margin-top: 0; }
          .bars, .facts { grid-template-columns: repeat(2, 1fr); }
          .toolbar { flex-wrap: wrap; }
        }
      `}</style>
    </>
  );
}

function Connections({ status, onSetup, busy }) {
  const i = status.integrations;
  const rows = [
    { ok: status.passwordSet, name: "대시보드 잠금", env: "DASHBOARD_PASSWORD", need: true },
    { ok: status.notion, name: "Notion 연결", env: "NOTION_TOKEN", need: true },
    { ok: i.keywords, name: "한글 키워드 자동 생성", env: "ANTHROPIC_API_KEY" },
    { ok: i.searchVolume, name: "네이버 검색량", env: "NAVER_AD_API_KEY · NAVER_AD_SECRET · NAVER_AD_CUSTOMER_ID" },
    { ok: i.shopping, name: "네이버쇼핑 · 검색 추세", env: "NAVER_CLIENT_ID · NAVER_CLIENT_SECRET" },
    { ok: i.amazon, name: "아마존 목록 수집", env: "RAINFOREST_API_KEY" },
  ];
  const missing = rows.filter((r) => !r.ok);
  if (!missing.length && status.db) return null;
  return (
    <section className="panel">
      <h2>연동 상태</h2>
      {!status.passwordSet && <p className="help">Vercel 환경변수에 <code>DASHBOARD_PASSWORD</code>를 넣고 다시 배포하면 이 화면을 쓸 수 있습니다. 유료 API가 걸려 있어 잠금 없이는 동작하지 않게 해 두었습니다.</p>}
      {status.passwordSet && missing.length > 0 && <p className="help">미설정 항목은 해당 기능만 빠진 채로 동작합니다. 키 없이도 '직접 추가'와 마진 계산은 쓸 수 있습니다.</p>}
      <ul className="conn">
        {rows.map((r) => (
          <li key={r.name}><span className={`dot ${r.ok ? "ok" : "no"}`} /><span>{r.name} {r.ok ? "연결됨" : <>미설정 <code>{r.env}</code></>}</span></li>
        ))}
        <li><span className={`dot ${status.db ? "ok" : "no"}`} /><span>후보 저장소(Notion DB) {status.db ? "준비됨" : "없음"}</span></li>
      </ul>
      {status.dbError && <p className="help" style={{ marginTop: 10 }}>Notion 확인 중 오류: {status.dbError}</p>}
      {status.passwordSet && status.notion && !status.db && (
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={onSetup}>{busy ? "만드는 중…" : "저장소 만들기"}</button>
        </div>
      )}
    </section>
  );
}

function CollectPanel({ status, busy, onCollect }) {
  const [mode, setMode] = useState("movers");
  const [slug, setSlug] = useState(status.categories[0]?.slug || "");
  const [term, setTerm] = useState("");
  const off = !status.integrations.amazon;
  return (
    <section className="panel">
      <h2>아마존에서 수집</h2>
      <p className="help">
        {off
          ? "아마존 데이터 API 키가 아직 없습니다. 키를 넣기 전까지는 '직접 추가'로 상품을 등록해 주세요."
          : "한 번 실행할 때 API 크레딧 1건을 쓰고 최대 30개를 저장합니다. 식품, 유명 브랜드처럼 제외 권고에 걸리는 상품은 저장하지 않습니다."}
      </p>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onCollect({ mode, slug, term }); }}>
        <label>방식
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="movers">급상승 (Movers &amp; Shakers)</option>
            <option value="bestsellers">베스트셀러</option>
            <option value="search">검색어</option>
          </select>
        </label>
        {mode === "search" ? (
          <label>영문 검색어<input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="예: cable organizer" /></label>
        ) : (
          <label>카테고리
            <select value={slug} onChange={(e) => setSlug(e.target.value)}>
              {status.categories.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
            </select>
          </label>
        )}
        <button className="btn primary" disabled={busy || off || (mode === "search" && !term.trim())}>{busy ? "수집 중…" : "수집 실행"}</button>
      </form>
    </section>
  );
}

function AddPanel({ busy, onAdd }) {
  const blank = { title: "", url: "", sourcePrice: "", currency: "USD", weightKg: "", keyword: "" };
  const [f, setF] = useState(blank);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="panel">
      <h2>후보 직접 추가</h2>
      <p className="help">아마존·알리익스프레스·타오바오 등에서 본 상품을 등록합니다. 한글 키워드를 비워 두면 분석할 때 자동으로 만듭니다.</p>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onAdd(f, () => setF(blank)); }}>
        <label className="wide">상품명<input required value={f.title} onChange={set("title")} placeholder="해외 상품명 그대로" /></label>
        <label className="wide">상품 URL<input type="url" value={f.url} onChange={set("url")} placeholder="https://" /></label>
        <label>소싱가<input required inputMode="decimal" value={f.sourcePrice} onChange={set("sourcePrice")} placeholder="19.99" /></label>
        <label>통화
          <select value={f.currency} onChange={set("currency")}><option value="USD">USD (미국)</option><option value="CNY">CNY (중국)</option></select>
        </label>
        <label>무게 kg (선택)<input inputMode="decimal" value={f.weightKg} onChange={set("weightKg")} placeholder="0.4" /></label>
        <label>한글 키워드 (선택)<input value={f.keyword} onChange={set("keyword")} placeholder="예: 케이블 정리함" /></label>
        <button className="btn primary" disabled={busy}>{busy ? "추가 중…" : "추가"}</button>
      </form>
    </section>
  );
}

function SettingsPanel({ value, effective, rates, onChange }) {
  const num = (k, label, { step = "any", percent = false, nested } = {}) => {
    const current = nested ? effective[nested][k] : effective[k];
    const shown = percent ? Math.round(current * 1000) / 10 : current;
    return (
      <label>{label}
        <input
          type="number" inputMode="decimal" step={step} min="0" value={shown}
          onChange={(e) => {
            const raw = e.target.value === "" ? 0 : Number(e.target.value);
            const v = percent ? raw / 100 : raw;
            onChange(nested ? { ...value, [nested]: { ...(value[nested] || {}), [k]: v } } : { ...value, [k]: v });
          }}
        />
      </label>
    );
  };
  const fxAuto = value.fxAuto !== false;
  return (
    <section className="panel">
      <h2>마진 계산 설정</h2>
      <p className="help">이 브라우저에 저장되고, 바꾸는 즉시 아래 후보의 마진과 점수에 반영됩니다. 운송비는 이용하시는 배송대행지 요금표에, 수수료는 쿠팡 윙의 카테고리별 수수료표에 맞춰 주세요.</p>
      <div className="form">
        <label className="check wide">
          <input type="checkbox" checked={fxAuto} onChange={(e) => onChange({ ...value, fxAuto: e.target.checked })} />
          환율 자동 조회 {fxAuto && (rates ? `(현재 USD ${count(rates.USD)}원 · CNY ${rates.CNY}원)` : "(조회 실패 — 아래 입력값 사용)")}
        </label>
        {(!fxAuto || !rates) && num("fxUSD", "USD 환율 (원)")}
        {(!fxAuto || !rates) && num("fxCNY", "CNY 환율 (원)")}
        {num("fxMarkup", "해외 결제 수수료 (%)", { percent: true })}
        {num("baseKRW", "미국 운송비: 0.5kg까지 (원)", { nested: "shipUS" })}
        {num("per500gKRW", "미국 운송비: 0.5kg 추가당 (원)", { nested: "shipUS" })}
        {num("baseKRW", "중국 운송비: 0.5kg까지 (원)", { nested: "shipCN" })}
        {num("per500gKRW", "중국 운송비: 0.5kg 추가당 (원)", { nested: "shipCN" })}
        {num("coupangFeeRate", "쿠팡 판매수수료 (%, 부가세 별도)", { percent: true })}
        {num("returnRate", "예상 반품률 (%)", { percent: true })}
        {num("returnCostKRW", "반품 1건당 손실 (원)")}
        {num("targetMarginRate", "목표 마진율 (%)", { percent: true })}
        {num("minMarginKRW", "최소 건당 마진 (원)")}
        {num("undercutRate", "국내 시세 대비 할인 (%)", { percent: true })}
        <label>면세 한도 초과 시 관부가세
          <select value={effective.dutyPaidBy} onChange={(e) => onChange({ ...value, dutyPaidBy: e.target.value })}>
            <option value="buyer">고객 부담</option>
            <option value="seller">판매가에 포함</option>
          </select>
        </label>
        <label className="check wide">
          <input type="checkbox" checked={effective.vatOnMargin} onChange={(e) => onChange({ ...value, vatOnMargin: e.target.checked })} />
          마진에서 부가세(10/110) 차감
        </label>
        <label className="check wide">
          <input type="checkbox" checked={!!value.enrich} onChange={(e) => onChange({ ...value, enrich: e.target.checked })} />
          분석할 때 아마존 상세 조회로 실제 무게 확인 (상품당 API 크레딧 1건)
        </label>
        <button type="button" className="btn" onClick={() => onChange({})}>기본값으로 되돌리기</button>
      </div>
    </section>
  );
}

function Bar({ label, value, max }) {
  return (
    <div>
      <div className="bar-label"><span>{label}</span><b>{value === null ? "–" : `${value}/${max}`}</b></div>
      <div className="track"><div className="fill" style={{ width: `${value === null ? 0 : (value / max) * 100}%` }} /></div>
    </div>
  );
}

function Field({ label, value, onSave, suffix, placeholder, text }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  const commit = () => {
    const next = text ? String(v).trim() : v === "" ? null : Number(v);
    const prev = text ? String(value ?? "") : value ?? null;
    if (!text && next !== null && !Number.isFinite(next)) return setV(value ?? "");
    if (next !== prev) onSave(next);
  };
  return (
    <label>{label}{suffix ? ` (${suffix})` : ""}
      <input
        value={v} placeholder={placeholder} inputMode={text ? "text" : "decimal"}
        onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </label>
  );
}

function Card({ c, flags, r, settings, open, busy, onToggle, onPatch, onAnalyze }) {
  const m = r.margin;
  const gap = c.gap;
  const mine = busy === `analyze:${c.id}`;
  const tone = VERDICT_TONE[r.verdict] || "none";
  return (
    <li className={r.blocked ? "card blocked" : "card"}>
      <div className="head">
        {c.image ? <img className="thumb" src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb none">사진 없음</div>}
        <div>
          <p className="title">{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}</p>
          <div className="meta">
            {c.source} · {money(c.sourcePrice, c.currency)}
            {c.weightKg ? ` · ${c.weightKg}kg${c.weightEstimated ? "(추정)" : ""}` : " · 무게 미상"}
            {Number.isFinite(c.reviews) && c.reviews !== null ? ` · 리뷰 ${count(c.reviews)}` : ""}
            {c.rank ? ` · ${c.rank}위` : ""}
            {c.keyword ? <><br />검색어 “{c.keyword}”</> : null}
          </div>
        </div>
        <div className="scorebox">
          <div className="score">{r.total ?? "–"}<small>/100</small></div>
          <span className={`badge ${tone}`}>{r.verdict}</span>
        </div>
      </div>

      <div className="bars">
        <Bar label="국내 수요" value={r.parts.demand} max={MAX.demand} />
        <Bar label="국내 공백" value={r.parts.gap} max={MAX.gap} />
        <Bar label="마진" value={r.parts.margin} max={MAX.margin} />
        <Bar label="유통 편의" value={r.parts.logistics} max={MAX.logistics} />
      </div>

      <dl className="facts">
        <div className="fact"><dt>월 검색량</dt><dd>{count(c.monthlySearch)}<small>{Number.isFinite(c.trendPct) && c.trendPct !== null ? `최근 3개월 ${c.trendPct > 0 ? "+" : ""}${c.trendPct}%` : "추세 정보 없음"}</small></dd></div>
        <div className="fact"><dt>국내 판매 현황</dt><dd>{gap ? `국내 ${gap.domesticCount} · 직구 ${gap.overseasCount}` : "–"}<small>{gap ? `상위 ${gap.sampled}개 기준` : "조회 전"}</small></dd></div>
        <div className="fact"><dt>판매가</dt><dd>{m ? won(m.salePrice) : "–"}<small>{r.priceBasis || "소싱가 필요"}</small></dd></div>
        <div className="fact"><dt>건당 마진</dt><dd className={m && m.margin <= 0 ? "neg" : ""}>{m ? won(m.margin) : "–"}<small>{m ? `마진율 ${pct(m.marginRate, 1)}` : ""}</small></dd></div>
      </dl>

      {flags.length > 0 && <ul className="flags">{flags.map((f) => <li key={f.id} className={f.level}>{f.label}</li>)}</ul>}

      <div className="actions">
        <button className="btn small" disabled={!!busy} onClick={() => onAnalyze(false)}>{mine ? "분석 중…" : c.analyzedAt ? "다시 분석" : "분석"}</button>
        {c.status !== "관심" && c.status !== "제외" && <button className="btn small" disabled={!!busy} onClick={() => onPatch({ status: "관심" })}>관심</button>}
        {c.status === "관심" && <button className="btn small" disabled={!!busy} onClick={() => onPatch({ status: "등록대기" })}>등록 대기로</button>}
        {c.status !== "제외"
          ? <button className="btn small danger" disabled={!!busy} onClick={() => onPatch({ status: "제외" })}>제외</button>
          : <button className="btn small" disabled={!!busy} onClick={() => onPatch({ status: c.analyzedAt ? "분석완료" : "수집" })}>되돌리기</button>}
        <button className="btn small" onClick={onToggle} aria-expanded={open}>{open ? "접기" : "근거·수정"}</button>
      </div>

      {open && (
        <div className="detail">
          <div className="form">
            <Field text label="한글 키워드" value={c.keyword} placeholder="국내 검색어" onSave={(v) => onPatch({ keyword: v })} />
            <Field label="판매가" suffix="원, 비우면 자동" value={c.salePrice} onSave={(v) => onPatch({ salePrice: v })} />
            <Field label="소싱가" suffix={c.currency} value={c.sourcePrice} onSave={(v) => onPatch({ sourcePrice: v })} />
            <Field label="무게" suffix="kg" value={c.weightKg} onSave={(v) => onPatch({ weightKg: v })} />
            <Field label="쿠팡 수수료율" suffix="%, 비우면 기본값" value={c.feeRate ? Math.round(c.feeRate * 1000) / 10 : ""} onSave={(v) => onPatch({ feeRate: v === null ? null : v / 100 })} />
            {c.keyword && <button className="btn small" disabled={!!busy} onClick={() => onAnalyze(true)}>이 키워드로 다시 분석</button>}
          </div>

          {m && (
            <div>
              <h3>마진 계산</h3>
              <table className="ledger"><tbody>
                <tr><td>판매가</td><td>{won(m.salePrice)}</td></tr>
                <tr><td>소싱가 ({money(c.sourcePrice, c.currency)}, 결제 수수료 포함)</td><td>−{won(m.cost.source)}</td></tr>
                {m.cost.localTax > 0 && <tr><td>현지 판매세</td><td>−{won(m.cost.localTax)}</td></tr>}
                <tr><td>국제 운송비 ({m.cost.region === "CN" ? "중국" : "미국"}{m.cost.weightAssumed ? `, 무게 ${settings.unknownWeightKg}kg 가정` : ""})</td><td>−{won(m.cost.shipping)}</td></tr>
                <tr><td>쿠팡 수수료 (부가세 포함)</td><td>−{won(m.fee)}</td></tr>
                <tr><td>반품 충당</td><td>−{won(m.cost.returns)}</td></tr>
                {m.cost.dutyOnSeller > 0 && <tr><td>관부가세 (판매가에 포함)</td><td>−{won(m.cost.dutyOnSeller)}</td></tr>}
                {m.vat > 0 && <tr><td>부가세</td><td>−{won(m.vat)}</td></tr>}
                <tr className="total"><td>건당 마진</td><td>{won(m.margin)} ({pct(m.marginRate, 1)})</td></tr>
              </tbody></table>
              {m.cost.overDutyFree && <p className="muted" style={{ marginTop: 8 }}>면세 한도를 넘는 가격입니다. 관부가세 약 {won(m.cost.duty)}{settings.dutyPaidBy === "buyer" ? "을 고객이 따로 부담하므로 구매 전환이 떨어질 수 있습니다." : "을 판매가에 포함해 계산했습니다."}</p>}
            </div>
          )}

          {gap && gap.samples && gap.samples.length > 0 && (
            <div>
              <h3>네이버쇼핑 상위 노출 (전체 {count(gap.totalResults)}건{gap.refPrice ? ` · ${gap.refPriceBasis} ${won(gap.refPrice)}` : ""})</h3>
              <ul className="samples">
                {gap.samples.map((s, i) => (
                  <li key={i}><span>{s.o ? <span className="o">직구 </span> : null}{s.t} <span className="muted">· {s.m}</span></span><span>{won(s.p)}</span></li>
                ))}
              </ul>
            </div>
          )}

          {c.notes && c.notes.length > 0 && (
            <div><h3>분석 메모</h3><ul className="notes">{c.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>
          )}

          <Field text label="메모" value={c.memo} placeholder="공급사 문의, 확인할 점 등" onSave={(v) => onPatch({ memo: v })} />
          {c.notionUrl && <a className="back" href={c.notionUrl} target="_blank" rel="noreferrer">Notion에서 열기 →</a>}
        </div>
      )}
    </li>
  );
}
