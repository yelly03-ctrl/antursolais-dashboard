import { requireAuth } from "../auth";
import { requireDb, notion, fromPage } from "./store";

export function fail(res, e) {
  if (e && e.code === "NO_DB") return res.status(409).json({ error: e.message, code: "NO_DB" });
  const status = e && e.status >= 400 && e.status < 600 ? e.status : 500;
  if (status >= 500) console.error("sourcing error:", e);
  return res.status(status === 401 ? 502 : status).json({ error: (e && e.message) || "알 수 없는 오류" });
}

export function guard(req, res, methods) {
  if (!methods.includes(req.method)) {
    res.setHeader("Allow", methods.join(", "));
    res.status(405).json({ error: "Method not allowed" });
    return false;
  }
  return requireAuth(req, res);
}

// 요청으로 받은 페이지 ID가 소싱 DB의 페이지인지 확인한다 (다른 Notion 페이지를 건드리지 못하게)
export async function loadOwned(ids) {
  const dbId = (await requireDb()).replace(/-/g, "");
  const out = [];
  for (let i = 0; i < ids.length; i += 3) {
    const pages = await Promise.all(ids.slice(i, i + 3).map((id) => notion().pages.retrieve({ page_id: String(id) })));
    for (const page of pages) {
      const parent = (page.parent?.database_id || "").replace(/-/g, "");
      if (parent !== dbId || page.archived) {
        const e = new Error("소싱 후보가 아닌 항목입니다");
        e.status = 400;
        throw e;
      }
      out.push(fromPage(page));
    }
  }
  return out;
}
