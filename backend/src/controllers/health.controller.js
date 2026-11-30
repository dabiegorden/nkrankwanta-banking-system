import { checkDatabase } from "../config/db.js";
import { sendError, sendOk } from "../libs/api-response.js";

export async function getHealth(_req, res) {
  const database = await checkDatabase();
  if (!database) return sendError(res, 503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable.");
  return sendOk(res, { status: "ok", database: "connected", time: new Date().toISOString() });
}
