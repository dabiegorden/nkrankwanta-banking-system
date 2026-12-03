import express, { Router } from "express";
import { z } from "zod";
import {
  getAccountById,
  getAccounts,
  getMyAccount,
  getMyAccounts,
  getSummary,
  patchAccount,
  patchAccountStatus,
  postAccount,
  removeAccount,
} from "../controllers/accounts.controller.js";
import {
  getCustomer,
  getCustomerAccounts,
  getCustomers,
  getKyc,
  getMyCustomer,
  getPortalCandidates,
  patchCustomer,
  patchCustomerCollector,
  patchCustomerStatus,
  patchKyc,
  postCustomer,
  postKycReview,
  postPortalLink,
  removeCustomer,
} from "../controllers/customers.controller.js";
import { getKycDocumentContent, getKycDocuments, postKycDocument } from "../controllers/kyc-documents.controller.js";
import { protect, requireRecentAuth } from "../middleware/auth.js";
import { adminActionLimiter, fieldReviewLimiter, fieldSubmissionLimiter, kycCaptureLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import {
  accountListSchema,
  accountStatusSchema,
  createAccountSchema,
  deleteAccountSchema,
  updateAccountSchema,
} from "../services/bank-account.service.js";
import {
  collectorSchema,
  createCustomerSchema,
  customerListSchema,
  customerStatusSchema,
  deleteSchema,
  kycReviewSchema,
  kycSubmitSchema,
  portalLinkSchema,
  updateCustomerSchema,
} from "../services/customer.service.js";
import { documentIdParams, documentParams, DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from "../services/kyc-document.service.js";
import {
  getAssignmentById,
  getAssignments,
  getCollectionAcknowledgment,
  getCollectionById,
  getCollections,
  getCollectorById,
  getCollectors,
  getDailySummary,
  getMyCollections,
  getOperationsSummary,
  getVisitById,
  getVisits,
  patchAssignment,
  patchCollectorProfile,
  postAssignment,
  postCancel,
  postCollection,
  postReassign,
  postReview,
  postStart,
  postVisit,
} from "../controllers/field-operations.controller.js";
import { collectionListSchema, collectionSchema, dailySummarySchema } from "../services/collection.service.js";
import {
  assignmentListSchema,
  cancelSchema,
  collectorListSchema,
  collectorProfileSchema,
  createAssignmentSchema,
  reassignSchema,
  reviewSchema,
  updateAssignmentSchema,
  visitListSchema,
  visitSchema,
} from "../services/field-operations.service.js";

/**
 * Phase 9A customer and bank account APIs. Every route requires a full
 * session (active account + completed 2FA); record-level scope is enforced
 * again inside each service query.
 */
const router = Router();

const staffRead = protect("administrator", "bank_officer", "collector");
const officeRead = protect("administrator", "bank_officer");
const adminAction = [...protect("administrator"), requireRecentAuth, adminActionLimiter];
// KYC: Bank Officers capture details and documents; Administrators review them.
const kycCapture = [...protect("bank_officer"), kycCaptureLimiter];
const kycReview = adminAction;
const customerOnly = protect("customer");

const idParams = validate(z.object({ id: z.string().min(1).max(64) }).strict(), "params");
const body = (schema) => validate(schema, "body");

router.get("/customers", staffRead, validate(customerListSchema), getCustomers);
router.post("/customers", adminAction, body(createCustomerSchema), postCustomer);
router.get(
  "/customers/portal-candidates",
  protect("administrator"),
  validate(z.object({ search: z.string().trim().max(100).optional().transform((v) => v || undefined) }).strict()),
  getPortalCandidates,
);
router.get("/customers/:id", staffRead, idParams, getCustomer);
router.patch("/customers/:id", adminAction, idParams, body(updateCustomerSchema), patchCustomer);
router.delete("/customers/:id", adminAction, idParams, body(deleteSchema), removeCustomer);
router.patch("/customers/:id/status", adminAction, idParams, body(customerStatusSchema), patchCustomerStatus);
router.patch("/customers/:id/collector", adminAction, idParams, body(collectorSchema), patchCustomerCollector);
router.post("/customers/:id/portal-link", adminAction, idParams, body(portalLinkSchema), postPortalLink);
router.get("/customers/:id/accounts", staffRead, idParams, getCustomerAccounts);
router.get("/customers/:id/kyc", officeRead, idParams, getKyc);
router.patch("/customers/:id/kyc", kycCapture, idParams, body(kycSubmitSchema), patchKyc);
router.post("/customers/:id/kyc/review", kycReview, idParams, body(kycReviewSchema), postKycReview);
router.get("/customers/:id/kyc/documents", officeRead, idParams, getKycDocuments);
router.post(
  "/customers/:id/kyc/documents/:kind",
  kycCapture,
  validate(documentParams, "params"),
  express.raw({ type: DOCUMENT_TYPES, limit: MAX_DOCUMENT_BYTES }),
  postKycDocument,
);
router.get("/customers/:id/kyc/documents/:documentId/content", officeRead, validate(documentIdParams, "params"), getKycDocumentContent);

router.get("/accounts", staffRead, validate(accountListSchema), getAccounts);
router.post("/accounts", adminAction, body(createAccountSchema), postAccount);
router.get("/accounts/:id", staffRead, idParams, getAccountById);
router.patch("/accounts/:id", adminAction, idParams, body(updateAccountSchema), patchAccount);
router.delete("/accounts/:id", adminAction, idParams, body(deleteAccountSchema), removeAccount);
router.patch("/accounts/:id/status", adminAction, idParams, body(accountStatusSchema), patchAccountStatus);
router.get("/accounts/:id/summary", staffRead, idParams, getSummary);

/*
 * Phase 9B field operations. Administrators manage assignments (recent
 * sign-in required), Bank Officers review visits, Collectors work only their
 * own records. Static paths are registered before dynamic ones.
 */
const fieldWork = [...protect("collector"), fieldSubmissionLimiter];
const visitReview = [...protect("bank_officer"), fieldReviewLimiter];

router.get("/operations/summary", officeRead, getOperationsSummary);

router.get("/collectors", officeRead, validate(collectorListSchema), getCollectors);
router.get("/collectors/:id", officeRead, idParams, getCollectorById);
router.patch("/collectors/:id/profile", adminAction, idParams, body(collectorProfileSchema), patchCollectorProfile);

router.get("/assignments", staffRead, validate(assignmentListSchema), getAssignments);
router.post("/assignments", adminAction, body(createAssignmentSchema), postAssignment);
router.get("/assignments/:id", staffRead, idParams, getAssignmentById);
router.patch("/assignments/:id", adminAction, idParams, body(updateAssignmentSchema), patchAssignment);
router.post("/assignments/:id/reassign", adminAction, idParams, body(reassignSchema), postReassign);
router.post("/assignments/:id/cancel", adminAction, idParams, body(cancelSchema), postCancel);
router.post("/assignments/:id/start", fieldWork, idParams, postStart);
router.post("/assignments/:id/review", visitReview, idParams, body(reviewSchema), postReview);

router.get("/visits", staffRead, validate(visitListSchema), getVisits);
router.post("/visits", fieldWork, body(visitSchema), postVisit);
router.get("/visits/:id", staffRead, idParams, getVisitById);

router.get("/collections/daily-summary", staffRead, validate(dailySummarySchema), getDailySummary);
router.get("/collections", staffRead, validate(collectionListSchema), getCollections);
router.post("/collections", fieldWork, body(collectionSchema), postCollection);
router.get("/collections/:id", staffRead, idParams, getCollectionById);
router.get("/collections/:id/acknowledgment", staffRead, idParams, getCollectionAcknowledgment);

router.get("/customer/collections", customerOnly, validate(collectionListSchema.omit({ collectorId: true, customerId: true, assignmentId: true })), getMyCollections);
router.get("/customer/me", customerOnly, getMyCustomer);
router.get("/customer/accounts", customerOnly, getMyAccounts);
router.get("/customer/accounts/:id", customerOnly, idParams, getMyAccount);

export default router;
