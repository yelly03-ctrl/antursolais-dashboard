import { checkPassword, passwordSet, sessionCookie, clearCookie } from "../../lib/auth";

// 틀린 비밀번호를 반복해서 넣는 시도를 늦춘다 (인스턴스 단위)
const attempts = new Map();

export default async function handler(req, res) {
  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", clearCookie());
    return res.status(200).json({ ok: true });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!passwordSet()) return res.status(503).json({ error: "DASHBOARD_PASSWORD 환경변수가 설정되지 않았습니다" });

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  const now = Date.now();
  const rec = attempts.get(ip) || { n: 0, until: 0 };
  if (rec.until > now) return res.status(429).json({ error: "잠시 후 다시 시도해 주세요" });

  if (!checkPassword(req.body?.password)) {
    rec.n += 1;
    if (rec.n >= 5) { rec.until = now + 60000; rec.n = 0; }
    attempts.set(ip, rec);
    await new Promise((r) => setTimeout(r, 400));
    return res.status(401).json({ error: "비밀번호가 맞지 않습니다" });
  }
  attempts.delete(ip);
  res.setHeader("Set-Cookie", sessionCookie(process.env.DASHBOARD_PASSWORD));
  return res.status(200).json({ ok: true });
}
