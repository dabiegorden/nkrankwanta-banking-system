import { sendOk } from "../libs/api-response.js";
import { listAuthEvents } from "../services/audit.service.js";

/** Administrator-only view of authentication security events (paged, filterable). */
export async function listSecurityEvents(req, res) {
  const { limit, offset, outcome, category, actorUserId } = req.valid.query;
  return sendOk(res, await listAuthEvents({ limit, offset, outcome, category, actorUserId }));
}
