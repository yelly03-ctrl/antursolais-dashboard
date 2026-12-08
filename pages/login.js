import { useState } from "react";
import Head from "next/head";

export default function Login() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        setError((await res.json().catch(() => ({}))).error || "로그인에 실패했습니다");
        return;
      }
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
    } catch {
      setError("네트워크 오류로 로그인하지 못했습니다");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>로그인 — An Túr Solais</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="robots" content="noindex" />
      </Head>
      <main>
        <form onSubmit={submit}>
          <h1>An Túr Solais</h1>
          <label htmlFor="pw">대시보드 비밀번호</label>
          <input id="pw" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy || !password}>{busy ? "확인 중…" : "들어가기"}</button>
        </form>
      </main>
      <style jsx global>{`
        body { margin: 0; background: #f6f2ea; color: #18170f; font-family: "Pretendard Variable", Pretendard, -apple-system, sans-serif; }
      `}</style>
      <style jsx>{`
        main { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
        form { width: 100%; max-width: 340px; display: grid; gap: 12px; }
        h1 { font-family: Georgia, serif; font-style: italic; font-weight: 500; font-size: 30px; margin: 0 0 12px; }
        label { font-size: 13px; color: #45413a; }
        input { font: inherit; font-size: 16px; padding: 12px; border: 1px solid #d9d2c2; background: #fff; border-radius: 4px; }
        button { font: inherit; font-size: 15px; padding: 12px; border: 0; border-radius: 4px; background: #1e4a38; color: #fff; cursor: pointer; }
        button:disabled { opacity: 0.5; cursor: default; }
        p { margin: 0; font-size: 13px; color: #9e3f2d; }
      `}</style>
    </>
  );
}
