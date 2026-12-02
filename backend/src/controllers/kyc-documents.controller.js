import { sendOk } from "../libs/api-response.js";
import { listKycDocuments, readKycDocument, uploadKycDocument } from "../services/kyc-document.service.js";
import { bankingContext } from "./customers.controller.js";

export async function postKycDocument(req, res) {
  const { id, kind } = req.valid.params;
  const result = await uploadKycDocument({ customerId: id, kind, body: req.body, contentType: req.headers["content-type"] }, bankingContext(req));
  return sendOk(res, result, 201);
}

export const getKycDocuments = async (req, res) => sendOk(res, await listKycDocuments(req.valid.params.id));

/** Streams one ID image to authorised staff; never cached by the browser or proxies. */
export async function getKycDocumentContent(req, res) {
  const { id, documentId } = req.valid.params;
  const file = await readKycDocument(id, documentId, bankingContext(req));
  res.set({ "Content-Type": file.contentType, "Cache-Control": "no-store, private", "Content-Disposition": "inline" });
  return res.send(file.buffer);
}
