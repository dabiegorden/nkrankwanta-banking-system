import { AppError, sendOk } from "../libs/api-response.js";
import { dailySummary, getAcknowledgment, getCollection, listCollections, listOwnCollections, navigationSummary, operationsSummary, submitCollection } from "../services/collection.service.js";
import { findLinkedCustomer } from "../services/customer.service.js";
import {
  cancelAssignment,
  createAssignment,
  getAssignment,
  getCollector,
  getVisit,
  listAssignments,
  listCollectors,
  listVisits,
  reassignAssignment,
  recordVisit,
  reviewAssignment,
  startAssignment,
  updateAssignment,
  updateCollectorProfile,
} from "../services/field-operations.service.js";
import { bankingContext } from "./customers.controller.js";

/** Phase 9B field operations. The actor always comes from the server session. */
const id = (req) => req.valid.params.id;
const created = (res, result) => sendOk(res, result, result.duplicate ? 200 : 201);

export const getCollectors = async (req, res) => sendOk(res, await listCollectors(req.valid.query, req.auth.user));
export const getCollectorById = async (req, res) => sendOk(res, await getCollector(id(req), req.auth.user));
export const patchCollectorProfile = async (req, res) => sendOk(res, await updateCollectorProfile(id(req), req.valid.body, bankingContext(req)));

export const getAssignments = async (req, res) => sendOk(res, await listAssignments(req.valid.query, req.auth.user));
export const getAssignmentById = async (req, res) => sendOk(res, await getAssignment(id(req), req.auth.user));
export const postAssignment = async (req, res) => created(res, await createAssignment(req.valid.body, bankingContext(req)));
export const patchAssignment = async (req, res) => sendOk(res, await updateAssignment(id(req), req.valid.body, bankingContext(req)));
export const postReassign = async (req, res) => sendOk(res, await reassignAssignment(id(req), req.valid.body, bankingContext(req)));
export const postCancel = async (req, res) => sendOk(res, await cancelAssignment(id(req), req.valid.body, bankingContext(req)));
export const postStart = async (req, res) => sendOk(res, await startAssignment(id(req), bankingContext(req)));
export const postReview = async (req, res) => sendOk(res, await reviewAssignment(id(req), req.valid.body, bankingContext(req)));

export const getVisits = async (req, res) => sendOk(res, await listVisits(req.valid.query, req.auth.user));
export const getVisitById = async (req, res) => sendOk(res, await getVisit(id(req), req.auth.user));
export const postVisit = async (req, res) => created(res, await recordVisit(req.valid.body, bankingContext(req)));

export const getCollections = async (req, res) => sendOk(res, await listCollections(req.valid.query, req.auth.user));
export const getCollectionById = async (req, res) => sendOk(res, await getCollection(id(req), req.auth.user));
export const getCollectionAcknowledgment = async (req, res) => sendOk(res, await getAcknowledgment(id(req), req.auth.user));
export const postCollection = async (req, res) => created(res, await submitCollection(req.valid.body, bankingContext(req)));
export const getDailySummary = async (req, res) => sendOk(res, await dailySummary(req.valid.query, req.auth.user));
export const getOperationsSummary = async (_req, res) => sendOk(res, await operationsSummary());
/** Phase 10: sidebar badge counts, scoped to the signed-in user's role. */
export const getNavigationSummary = async (req, res) => sendOk(res, await navigationSummary(req.auth.user));

/** Customer self-service: scoped to the session user's linked customer record. */
export async function getMyCollections(req, res) {
  const customer = await findLinkedCustomer(req.auth.user.id);
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_LINKED", "Your portal account is not yet linked to a customer record. Contact the bank.");
  return sendOk(res, await listOwnCollections(customer.id, req.valid.query));
}
