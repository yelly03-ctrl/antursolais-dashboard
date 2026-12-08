import crypto from "crypto";

export const COOKIE = "ats_auth";
const SALT = "antursolais-dashboard:v1:";

export const passwordSet = () => !!process.env.DASHBOARD_PASSWORD;

export function tokenFor(password) {
  return crypto.createHash("sha256").update(SALT + password).digest("hex");
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function checkPassword(input) {
  return passwordSet() && safeEqual(tokenFor(String(input || "")), tokenFor(process.env.DASHBOARD_PASSWORD));
}

export function isAuthed(req) {
  if (!passwordSet()) return false;
  const raw = req.headers.cookie || "";
  const m = raw.split(/;\s*/).find((p) => p.startsWith(COOKIE + "="));
  return !!m && safeEqual(m.slice(COOKIE.length + 1), tokenFor(process.env.DASHBOARD_PASSWORD));
}

export function sessionCookie(password, maxAgeSec = 60 * 60 * 24 * 30) {
  return `${COOKIE}=${tokenFor(password)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// 유료 API를 호출하거나 데이터를 바꾸는 경로에서 쓴다. 비밀번호가 설정돼 있지 않으면 막는다.
export function requireAuth(req, res) {
  if (!passwordSet()) {
    res.status(503).json({ error: "DASHBOARD_PASSWORD 환경변수를 먼저 설정해 주세요. 유료 API가 무단으로 호출되는 것을 막기 위한 잠금입니다.", code: "NO_PASSWORD" });
    return false;
  }
  if (!isAuthed(req)) {
    res.status(401).json({ error: "로그인이 필요합니다", code: "UNAUTHORIZED" });
    return false;
  }
  return true;
}
