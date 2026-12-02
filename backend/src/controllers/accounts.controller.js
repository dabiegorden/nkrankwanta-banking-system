import { AppError, sendOk } from "../libs/api-response.js";
import {
  changeAccountStatus,
  deleteAccount,
  getAccount,
  getAccountSummary,
  getOwnAccount,
  listAccounts,
  listOwnAccounts,
  openAccount,
  updateAccount,
} from "../services/bank-account.service.js";
import { findLinkedCustomer } from "../services/customer.service.js";
import { bankingContext } from "./customers.controller.js";

const id = (req) => req.valid.params.id;

export const getAccounts = async (req, res) => sendOk(res, await listAccounts(req.valid.query, req.auth.user));
export const getAccountById = async (req, res) => sendOk(res, await getAccount(id(req), req.auth.user));
export const getSummary = async (req, res) => sendOk(res, await getAccountSummary(id(req), req.auth.user));

export async function postAccount(req, res) {
  const result = await openAccount(req.valid.body, bankingContext(req));
  return sendOk(res, result, result.duplicate ? 200 : 201);
}

export const patchAccount = async (req, res) => sendOk(res, await updateAccount(id(req), req.valid.body, bankingContext(req)));
export const patchAccountStatus = async (req, res) => sendOk(res, await changeAccountStatus(id(req), req.valid.body, bankingContext(req)));

export const removeAccount = async (req, res) => sendOk(res, await deleteAccount(id(req), req.valid.body, bankingContext(req)));

async function linkedCustomerId(req) {
  const customer = await findLinkedCustomer(req.auth.user.id);
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_LINKED", "Your portal account is not yet linked to a customer record. Contact the bank.");
  return customer.id;
}

export const getMyAccounts = async (req, res) => sendOk(res, { accounts: await listOwnAccounts(await linkedCustomerId(req)) });
export const getMyAccount = async (req, res) => sendOk(res, await getOwnAccount(await linkedCustomerId(req), id(req)));
