import { sendOk } from "../libs/api-response.js";
import { addExceptionNote, assignException, createException, escalateException, getException, listExceptions, resolveException } from "../services/exception.service.js";
import {
  assignBatchReviewer,
  claimBatch,
  declarationPreview,
  escalateBatch,
  flagBatch,
  getBatch,
  listBatches,
  matchBatch,
  reconciliationSummary,
  resolveBatch,
  submitDeclaration,
} from "../services/reconciliation.service.js";
import { bankingContext } from "./customers.controller.js";

/** Phase 9E reconciliation and exceptions. The actor always comes from the server session. */
const id = (req) => req.valid.params.id;

export const getBatches = async (req, res) => sendOk(res, await listBatches(req.valid.query, req.auth.user));
export const getReconciliationSummary = async (req, res) => sendOk(res, await reconciliationSummary(req.auth.user));
export const getDeclarationPreview = async (req, res) => sendOk(res, await declarationPreview(req.valid.query, req.auth.user));
export async function postDeclaration(req, res) {
  const result = await submitDeclaration(req.valid.body, bankingContext(req));
  return sendOk(res, result, result.duplicate ? 200 : 201);
}
export const getBatchById = async (req, res) => sendOk(res, await getBatch(id(req), req.auth.user));
export const postBatchClaim = async (req, res) => sendOk(res, await claimBatch(id(req), bankingContext(req)));
export const postBatchAssign = async (req, res) => sendOk(res, await assignBatchReviewer(id(req), req.valid.body, bankingContext(req)));
export const postBatchMatch = async (req, res) => sendOk(res, await matchBatch(id(req), req.valid.body, bankingContext(req)));
export const postBatchFlag = async (req, res) => sendOk(res, await flagBatch(id(req), req.valid.body, bankingContext(req)));
export const postBatchResolve = async (req, res) => sendOk(res, await resolveBatch(id(req), req.valid.body, bankingContext(req)));
export const postBatchEscalate = async (req, res) => sendOk(res, await escalateBatch(id(req), req.valid.body, bankingContext(req)));

export const getExceptions = async (req, res) => sendOk(res, await listExceptions(req.valid.query, req.auth.user));
export const postException = async (req, res) => sendOk(res, await createException(req.valid.body, bankingContext(req)), 201);
export const getExceptionById = async (req, res) => sendOk(res, await getException(id(req)));
export const postExceptionAssign = async (req, res) => sendOk(res, await assignException(id(req), req.valid.body, bankingContext(req)));
export const postExceptionNote = async (req, res) => sendOk(res, await addExceptionNote(id(req), req.valid.body, bankingContext(req)), 201);
export const postExceptionResolve = async (req, res) => sendOk(res, await resolveException(id(req), req.valid.body, bankingContext(req)));
export const postExceptionEscalate = async (req, res) => sendOk(res, await escalateException(id(req), req.valid.body, bankingContext(req)));
