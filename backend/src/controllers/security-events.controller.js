import { sendOk } from "../libs/api-response.js";
import { listRecentAuthEvents } from "../services/audit.service.js";

/** Administrator-only view of recent authentication security events. */
export async function listSecurityEvents(req, res) {
  const events = await listRecentAuthEvents(req.valid.query.limit);
  return sendOk(res, { events });
}
