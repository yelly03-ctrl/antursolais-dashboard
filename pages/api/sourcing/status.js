import { passwordSet, isAuthed } from "../../../lib/auth";
import { integrations } from "../../../lib/sourcing/analyze";
import { liveRates } from "../../../lib/sourcing/fx";
import { findDb } from "../../../lib/sourcing/store";
import { AMAZON_CATEGORIES } from "../../../lib/sourcing/amazon";

export default async function handler(req, res) {
  let db = false;
  let dbError = null;
  try {
    db = !!(await findDb());
  } catch (e) {
    dbError = e.message;
  }
  const rates = await liveRates();
  res.status(200).json({
    passwordSet: passwordSet(),
    authed: isAuthed(req),
    notion: !!process.env.NOTION_TOKEN,
    db,
    dbError,
    integrations: integrations(),
    rates: rates ? { USD: rates.USD, CNY: rates.CNY } : null,
    categories: AMAZON_CATEGORIES,
    brandBlocklist: process.env.SOURCING_BRAND_BLOCKLIST || "",
  });
}
