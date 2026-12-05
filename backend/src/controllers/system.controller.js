import { sendOk } from "../libs/api-response.js";
import { listAuditEvents } from "../services/audit-log.service.js";
import { readSettings, updateSettings } from "../services/settings.service.js";
import { bankingContext } from "./customers.controller.js";
import { sendCsv } from "./reports.controller.js";

/** Administrator-only audit viewer (read-only) and enforced settings. */
export async function getAuditEvents(req, res) {
  const result = await listAuditEvents(req.valid.query, bankingContext(req));
  return result.csv ? sendCsv(res, result) : sendOk(res, result);
}
export const getSettings = async (_req, res) => sendOk(res, await readSettings());
export const patchSettings = async (req, res) => sendOk(res, await updateSettings(req.valid.body, bankingContext(req)));
