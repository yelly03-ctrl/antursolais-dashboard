import { guard, fail } from "../../../lib/sourcing/api";
import { createDb } from "../../../lib/sourcing/store";

export default async function handler(req, res) {
  if (!guard(req, res, ["POST"])) return;
  try {
    res.status(200).json(await createDb());
  } catch (e) {
    fail(res, e);
  }
}
