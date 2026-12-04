import { AppError, sendOk } from "../libs/api-response.js";
import { findLinkedCustomer } from "../services/customer.service.js";
import {
  approveLoan,
  assignLoanReviewer,
  claimLoanReview,
  createLoan,
  getLoan,
  getLoanRepayments,
  getLoanSchedule,
  getOwnLoan,
  listLoans,
  listRepayableLoans,
  loanPortfolioSummary,
  previewLoan,
  rejectLoan,
  requestDisbursement,
  returnLoan,
  submitLoan,
  updateLoan,
} from "../services/loan.service.js";
import { bankingContext } from "./customers.controller.js";

/** Phase 9D loans. The actor always comes from the server session. */
const id = (req) => req.valid.params.id;
const created = (res, result) => sendOk(res, result, result.duplicate ? 200 : 201);

export const getLoans = async (req, res) => sendOk(res, await listLoans(req.valid.query, req.auth.user));
export const getLoanSummary = async (_req, res) => sendOk(res, { summary: await loanPortfolioSummary() });
export const getLoanPreview = async (req, res) => sendOk(res, previewLoan(req.valid.query));
export const getRepayableLoans = async (req, res) => sendOk(res, await listRepayableLoans(req.valid.query, req.auth.user));
export const getLoanById = async (req, res) => sendOk(res, await getLoan(id(req), req.auth.user));
export const getLoanScheduleById = async (req, res) => sendOk(res, await getLoanSchedule(id(req)));
export const getLoanRepaymentsById = async (req, res) => sendOk(res, await getLoanRepayments(id(req)));
export const postLoan = async (req, res) => created(res, await createLoan(req.valid.body, bankingContext(req)));
export const patchLoan = async (req, res) => sendOk(res, await updateLoan(id(req), req.valid.body, bankingContext(req)));
export const postLoanSubmit = async (req, res) => sendOk(res, await submitLoan(id(req), bankingContext(req)));
export const postLoanAssignReviewer = async (req, res) => sendOk(res, await assignLoanReviewer(id(req), req.valid.body, bankingContext(req)));
export const postLoanClaim = async (req, res) => sendOk(res, await claimLoanReview(id(req), bankingContext(req)));
export const postLoanApprove = async (req, res) => sendOk(res, await approveLoan(id(req), req.valid.body, bankingContext(req)));
export const postLoanReject = async (req, res) => sendOk(res, await rejectLoan(id(req), req.valid.body, bankingContext(req)));
export const postLoanReturn = async (req, res) => sendOk(res, await returnLoan(id(req), req.valid.body, bankingContext(req)));
export const postLoanDisbursement = async (req, res) => created(res, await requestDisbursement(id(req), bankingContext(req)));

/** Customer self-service: always scoped to the session user's linked customer record. */
async function linked(req) {
  const customer = await findLinkedCustomer(req.auth.user.id);
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_LINKED", "Your portal account is not yet linked to a customer record. Contact the bank.");
  return customer;
}

export const getMyLoans = async (req, res) => sendOk(res, await listLoans(req.valid.query, req.auth.user, (await linked(req)).id));
export const getMyLoan = async (req, res) => sendOk(res, await getOwnLoan(id(req), (await linked(req)).id));
