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
  getNavigationSummary,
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
  getAccountStatement,
  getMyReceipt,
  getMyReceipts,
  getMyStatement,
  getMyTransactions,
  getMyVerification,
  getReceiptById,
  getReceipts,
  getTransactionById,
  getTransactions,
  postApprove,
  postAssignReviewer,
  postClaim,
  postReject,
  postReversal,
} from "../controllers/transactions.controller.js";
import { receiptListSchema, statementSchema } from "../services/ledger.service.js";
import {
  getLoanById,
  getLoanPreview,
  getLoanRepaymentsById,
  getLoans,
  getLoanScheduleById,
  getLoanSummary,
  getMyLoan,
  getMyLoans,
  getRepayableLoans,
  patchLoan,
  postLoan,
  postLoanApprove,
  postLoanAssignReviewer,
  postLoanClaim,
  postLoanDisbursement,
  postLoanReject,
  postLoanReturn,
  postLoanSubmit,
} from "../controllers/loans.controller.js";
import {
  createLoanSchema,
  disbursementSchema,
  loanApproveSchema,
  loanAssignSchema,
  loanListSchema,
  loanRejectSchema,
  loanReturnSchema,
  previewSchema,
  repayableSchema,
  updateLoanSchema,
} from "../services/loan.service.js";
import {
  getBatchById,
  getBatches,
  getDeclarationPreview,
  getExceptionById,
  getExceptions,
  getReconciliationSummary,
  postBatchAssign,
  postBatchClaim,
  postBatchEscalate,
  postBatchFlag,
  postBatchMatch,
  postBatchResolve,
  postDeclaration,
  postException,
  postExceptionAssign,
  postExceptionEscalate,
  postExceptionNote,
  postExceptionResolve,
} from "../controllers/reconciliation.controller.js";
import {
  batchAssignSchema,
  batchEscalateSchema,
  batchListSchema,
  batchResolveSchema,
  declarationSchema,
  flagSchema,
  matchSchema,
  reportingDateSchema,
} from "../services/reconciliation.service.js";
import {
  createExceptionSchema,
  exceptionAssignSchema,
  exceptionEscalateSchema,
  exceptionListSchema,
  exceptionNoteSchema,
  exceptionResolveSchema,
} from "../services/exception.service.js";
import { getReport, getReportCatalogue } from "../controllers/reports.controller.js";
import { getInbox, getUnreadCount, patchRead, postReadAll } from "../controllers/notifications.controller.js";
import { reportParamsSchema, reportQuerySchema } from "../services/report.service.js";
import { inboxListSchema } from "../services/notification-inbox.service.js";
import { approveSchema, assignReviewerSchema, rejectSchema, reversalSchema, transactionListSchema, verifyReferenceSchema } from "../services/transaction.service.js";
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

/*
 * Phase 9C independent verification, ledger, receipts and statements.
 * Only Bank Officers decide (recent sign-in required); Administrators assign
 * reviewers and request reversals; Customers read their own records only.
 */
const reviewAction = [...protect("bank_officer"), requireRecentAuth, fieldReviewLimiter];

router.get("/transactions", staffRead, validate(transactionListSchema), getTransactions);
router.get("/transactions/:id", staffRead, idParams, getTransactionById);
router.post("/transactions/:id/claim", visitReview, idParams, postClaim);
router.post("/transactions/:id/assign-reviewer", adminAction, idParams, body(assignReviewerSchema), postAssignReviewer);
router.post("/transactions/:id/approve", reviewAction, idParams, body(approveSchema), postApprove);
router.post("/transactions/:id/reject", reviewAction, idParams, body(rejectSchema), postReject);
router.post("/transactions/:id/reversal", adminAction, idParams, body(reversalSchema), postReversal);
router.get("/receipts", staffRead, validate(receiptListSchema), getReceipts);
router.get("/receipts/:id", staffRead, idParams, getReceiptById);
router.get("/accounts/:id/statement", officeRead, idParams, validate(statementSchema), getAccountStatement);

/*
 * Phase 9D loans. Administrators record, submit and assign; an independent
 * Bank Officer appraises and decides (recent sign-in required). Disbursement
 * requests (Administrator or Bank Officer, recent sign-in) create a pending
 * canonical transaction verified through /transactions/:id/approve.
 */
const disbursementAction = [...protect("administrator", "bank_officer"), requireRecentAuth, adminActionLimiter];

router.get("/loans", officeRead, validate(loanListSchema), getLoans);
router.post("/loans", adminAction, body(createLoanSchema), postLoan);
router.get("/loans/summary", officeRead, getLoanSummary);
router.get("/loans/preview", officeRead, validate(previewSchema), getLoanPreview);
router.get("/loans/repayable", protect("collector"), validate(repayableSchema), getRepayableLoans);
router.get("/loans/:id", officeRead, idParams, getLoanById);
router.patch("/loans/:id", adminAction, idParams, body(updateLoanSchema), patchLoan);
router.get("/loans/:id/schedule", officeRead, idParams, getLoanScheduleById);
router.get("/loans/:id/repayments", officeRead, idParams, getLoanRepaymentsById);
router.post("/loans/:id/submit", adminAction, idParams, postLoanSubmit);
router.post("/loans/:id/assign-reviewer", adminAction, idParams, body(loanAssignSchema), postLoanAssignReviewer);
router.post("/loans/:id/claim", visitReview, idParams, postLoanClaim);
router.post("/loans/:id/approve", reviewAction, idParams, body(loanApproveSchema), postLoanApprove);
router.post("/loans/:id/reject", reviewAction, idParams, body(loanRejectSchema), postLoanReject);
router.post("/loans/:id/return", reviewAction, idParams, body(loanReturnSchema), postLoanReturn);
router.post("/loans/:id/disbursement", disbursementAction, idParams, body(disbursementSchema), postLoanDisbursement);

/*
 * Phase 9E daily cash declarations, reconciliation and exceptions.
 * Collectors declare and read their own batches; only a Bank Officer who is
 * not the Collector reconciles (recent sign-in for decisions);
 * Administrators assign reviewers and investigators. Reconciliation never
 * approves, posts or edits a transaction.
 */
const staffOrOwn = protect("administrator", "bank_officer", "collector");
const officeAction = [...protect("administrator", "bank_officer"), requireRecentAuth, adminActionLimiter];

router.get("/reconciliation", staffOrOwn, validate(batchListSchema), getBatches);
router.get("/reconciliation/summary", staffOrOwn, getReconciliationSummary);
router.get("/reconciliation/declaration", protect("collector"), validate(reportingDateSchema), getDeclarationPreview);
router.post("/reconciliation", fieldWork, body(declarationSchema), postDeclaration);
router.get("/reconciliation/:id", staffOrOwn, idParams, getBatchById);
router.post("/reconciliation/:id/assign-reviewer", adminAction, idParams, body(batchAssignSchema), postBatchAssign);
router.post("/reconciliation/:id/claim", visitReview, idParams, postBatchClaim);
router.post("/reconciliation/:id/match", reviewAction, idParams, body(matchSchema), postBatchMatch);
router.post("/reconciliation/:id/flag", reviewAction, idParams, body(flagSchema), postBatchFlag);
router.post("/reconciliation/:id/resolve", reviewAction, idParams, body(batchResolveSchema), postBatchResolve);
router.post("/reconciliation/:id/escalate", reviewAction, idParams, body(batchEscalateSchema), postBatchEscalate);

router.get("/exceptions", officeRead, validate(exceptionListSchema), getExceptions);
router.post("/exceptions", officeAction, body(createExceptionSchema), postException);
router.get("/exceptions/:id", officeRead, idParams, getExceptionById);
router.post("/exceptions/:id/assign", officeAction, idParams, body(exceptionAssignSchema), postExceptionAssign);
router.post("/exceptions/:id/note", [...staffOrOwn, fieldReviewLimiter], idParams, body(exceptionNoteSchema), postExceptionNote);
router.post("/exceptions/:id/resolve", reviewAction, idParams, body(exceptionResolveSchema), postExceptionResolve);
router.post("/exceptions/:id/escalate", officeAction, idParams, body(exceptionEscalateSchema), postExceptionEscalate);

/*
 * Phase 9F reports and personal notifications. Report scope (Collectors:
 * own field work only; Customers: none) is enforced in report.service.
 * Every user reads and marks only their own notifications.
 */
router.get("/reports", staffOrOwn, getReportCatalogue);
router.get("/reports/:report", staffOrOwn, validate(reportParamsSchema, "params"), validate(reportQuerySchema), getReport);

const anyUser = protect();
router.get("/notifications", anyUser, validate(inboxListSchema), getInbox);
router.get("/notifications/unread-count", anyUser, getUnreadCount);
router.get("/navigation/summary", anyUser, getNavigationSummary);
router.post("/notifications/read-all", anyUser, postReadAll);
router.patch("/notifications/:id/read", anyUser, validate(z.object({ id: z.uuid() }).strict(), "params"), patchRead);

router.get("/customer/loans", customerOnly, validate(loanListSchema.omit({ queue: true, customerId: true })), getMyLoans);
router.get("/customer/loans/:id", customerOnly, idParams, getMyLoan);

router.get("/customer/transactions", customerOnly, validate(transactionListSchema.omit({ queue: true })), getMyTransactions);
router.get("/customer/verify", customerOnly, validate(verifyReferenceSchema), getMyVerification);
router.get("/customer/receipts", customerOnly, validate(receiptListSchema), getMyReceipts);
router.get("/customer/receipts/:id", customerOnly, idParams, getMyReceipt);
router.get("/customer/accounts/:id/statement", customerOnly, idParams, validate(statementSchema), getMyStatement);
router.get("/customer/collections", customerOnly, validate(collectionListSchema.omit({ collectorId: true, customerId: true, assignmentId: true })), getMyCollections);
router.get("/customer/me", customerOnly, getMyCustomer);
router.get("/customer/accounts", customerOnly, getMyAccounts);
router.get("/customer/accounts/:id", customerOnly, idParams, getMyAccount);

export default router;
