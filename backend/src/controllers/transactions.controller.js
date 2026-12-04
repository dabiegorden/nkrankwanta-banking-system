import { AppError, sendOk } from "../libs/api-response.js";
import { findLinkedCustomer } from "../services/customer.service.js";
import { bankAccount } from "../models/banking.schema.js";
import { eq } from "drizzle-orm";
import { buildStatement, getReceipt, listReceipts, statementAccount } from "../services/ledger.service.js";
import {
  approveTransaction,
  assignReviewer,
  claimReview,
  getTransaction,
  listOwnTransactions,
  listTransactions,
  rejectTransaction,
  requestReversal,
  verifyOwnReference,
} from "../services/transaction.service.js";
import { bankingContext } from "./customers.controller.js";

/** Phase 9C verification, ledger, receipts and statements. The actor always comes from the server session. */
const id = (req) => req.valid.params.id;

export const getTransactions = async (req, res) => sendOk(res, await listTransactions(req.valid.query, req.auth.user));
export const getTransactionById = async (req, res) => sendOk(res, await getTransaction(id(req), req.auth.user));
export const postClaim = async (req, res) => sendOk(res, await claimReview(id(req), bankingContext(req)));
export const postAssignReviewer = async (req, res) => sendOk(res, await assignReviewer(id(req), req.valid.body, bankingContext(req)));
export const postApprove = async (req, res) => sendOk(res, await approveTransaction(id(req), req.valid.body, bankingContext(req)));
export const postReject = async (req, res) => sendOk(res, await rejectTransaction(id(req), req.valid.body, bankingContext(req)));
export async function postReversal(req, res) {
  const result = await requestReversal(id(req), req.valid.body, bankingContext(req));
  return sendOk(res, result, result.duplicate ? 200 : 201);
}

export const getReceipts = async (req, res) => sendOk(res, await listReceipts(req.valid.query, req.auth.user));
export const getReceiptById = async (req, res) => sendOk(res, await getReceipt(id(req), req.auth.user));
export const getAccountStatement = async (req, res) => sendOk(res, await buildStatement(await statementAccount(id(req)), req.valid.query));

/** Customer self-service: always scoped to the session user's linked customer record. */
async function linked(req) {
  const customer = await findLinkedCustomer(req.auth.user.id);
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_LINKED", "Your portal account is not yet linked to a customer record. Contact the bank.");
  return customer;
}

export const getMyTransactions = async (req, res) => sendOk(res, await listOwnTransactions((await linked(req)).id, req.valid.query));
export const getMyVerification = async (req, res) => sendOk(res, await verifyOwnReference((await linked(req)).id, req.valid.query));
export const getMyReceipts = async (req, res) => sendOk(res, await listReceipts(req.valid.query, req.auth.user, (await linked(req)).id));
export const getMyReceipt = async (req, res) => sendOk(res, await getReceipt(id(req), req.auth.user, (await linked(req)).id));
export async function getMyStatement(req, res) {
  const owner = await linked(req);
  return sendOk(res, await buildStatement(await statementAccount(id(req), eq(bankAccount.customerId, owner.id)), req.valid.query));
}
