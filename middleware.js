import { NextResponse } from "next/server";

// DASHBOARD_PASSWORD가 설정되면 대시보드 전체(화면·API)를 로그인 뒤로 잠근다. 설정 전에는 기존처럼 동작한다.
const COOKIE = "ats_auth";
const SALT = "antursolais-dashboard:v1:";

async function tokenFor(password) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SALT + password));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function middleware(req) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return NextResponse.next();
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login" || pathname.startsWith("/api/cron/")) return NextResponse.next();

  const expected = await tokenFor(password);
  if (req.cookies.get(COOKIE)?.value === expected) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "로그인이 필요합니다", code: "UNAUTHORIZED" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] };
