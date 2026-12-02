import { sendOk } from "../libs/api-response.js";
import {
  assignCollector,
  changeCustomerStatus,
  deleteCustomer,
  findLinkedCustomer,
  getCustomerDetails,
  getCustomerKyc,
  linkPortalUser,
  listCustomers,
  listPortalCandidates,
  registerCustomer,
  reviewKyc,
  submitKyc,
  updateCustomer,
} from "../services/customer.service.js";
import { listAccountsForCustomer } from "../services/bank-account.service.js";

/** Actor and correlation context; the actor always comes from the server session. */
export const bankingContext = (req) => ({ actor: req.auth.user, headers: req.headers, requestId: req.id });

const id = (req) => req.valid.params.id;

export const getCustomers = async (req, res) => sendOk(res, await listCustomers(req.valid.query, req.auth.user));
export const getCustomer = async (req, res) => sendOk(res, await getCustomerDetails(id(req), req.auth.user));
export const getPortalCandidates = async (req, res) => sendOk(res, await listPortalCandidates(req.valid.query));

export async function postCustomer(req, res) {
  const result = await registerCustomer(req.valid.body, bankingContext(req));
  return sendOk(res, result, result.duplicate ? 200 : 201);
}

export const patchCustomer = async (req, res) => sendOk(res, await updateCustomer(id(req), req.valid.body, bankingContext(req)));
export const patchCustomerStatus = async (req, res) => sendOk(res, await changeCustomerStatus(id(req), req.valid.body, bankingContext(req)));
export const patchCustomerCollector = async (req, res) => sendOk(res, await assignCollector(id(req), req.valid.body, bankingContext(req)));
export const postPortalLink = async (req, res) => sendOk(res, await linkPortalUser(id(req), req.valid.body, bankingContext(req)));

export async function getCustomerAccounts(req, res) {
  const { customer } = await getCustomerDetails(id(req), req.auth.user);
  return sendOk(res, { accounts: await listAccountsForCustomer(customer.id, req.auth.user) });
}

export const removeCustomer = async (req, res) => sendOk(res, await deleteCustomer(id(req), req.valid.body, bankingContext(req)));
export const getKyc = async (req, res) => sendOk(res, await getCustomerKyc(id(req), req.auth.user));
export const patchKyc = async (req, res) => sendOk(res, await submitKyc(id(req), req.valid.body, bankingContext(req)));
export const postKycReview = async (req, res) => sendOk(res, await reviewKyc(id(req), req.valid.body, bankingContext(req)));

/** Customer self-service: identity is derived from the session, never from the request. */
export async function getMyCustomer(req, res) {
  const customer = await findLinkedCustomer(req.auth.user.id);
  return sendOk(res, customer ? { linked: true, customer } : { linked: false, customer: null });
}
