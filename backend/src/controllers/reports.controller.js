import { sendOk } from "../libs/api-response.js";
import { reportCatalogue, runReport } from "../services/report.service.js";
import { bankingContext } from "./customers.controller.js";

/** Sends a CSV download (UTF-8 with BOM for spreadsheet apps); never cached. */
export function sendCsv(res, { csv, fileName }) {
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" });
  return res.status(200).send(`﻿${csv}`);
}

/** Phase 9F reports. Role and record scope are enforced in report.service, never by the client. */
export const getReportCatalogue = async (req, res) => sendOk(res, { reports: reportCatalogue(req.auth.user) });

export async function getReport(req, res) {
  const result = await runReport(req.valid.params.report, req.valid.query, bankingContext(req));
  return result.csv ? sendCsv(res, result) : sendOk(res, result.payload);
}
