/**
 * Central banking state model for customers, KYC and bank accounts (Phase 9A).
 * Database CHECK constraints mirror these values (src/models/banking.schema.js).
 *
 * Suspension applies to accounts, never to the customer record itself:
 * - bank accounts can be suspended (ACCOUNT_STATUSES), and
 * - the customer's portal sign-in account can be suspended (user status).
 * The customer record is only pending KYC, active, inactive or archived.
 * An inactive or archived customer cannot open or reactivate bank accounts.
 *
 * Records created in error can be deleted permanently (customers without bank
 * accounts, accounts without transactions); the audit trail is always kept.
 */
export const CUSTOMER_STATUSES = Object.freeze(["pending_kyc", "active", "inactive", "archived"]);
export const CUSTOMER_CATEGORIES = Object.freeze(["individual", "group", "business"]);
export const GENDERS = Object.freeze(["female", "male"]);
export const KYC_STATUSES = Object.freeze(["not_submitted", "submitted", "verified", "rejected"]);
export const ID_TYPES = Object.freeze(["ghana_card", "passport", "voter_id", "drivers_licence"]);
export const ACCOUNT_TYPES = Object.freeze(["savings", "current", "susu"]);
export const ACCOUNT_STATUSES = Object.freeze(["active", "dormant", "suspended", "closed"]);

/** Allowed customer transitions. "active" additionally requires verified KYC. Archived is terminal. */
export const CUSTOMER_TRANSITIONS = Object.freeze({
  pending_kyc: ["active", "inactive", "archived"],
  active: ["inactive", "archived"],
  inactive: ["active", "archived"],
  archived: [],
});

/** Allowed account transitions. "active" additionally requires an active customer. Closed is terminal. */
export const ACCOUNT_TRANSITIONS = Object.freeze({
  active: ["dormant", "suspended", "closed"],
  dormant: ["active", "suspended", "closed"],
  suspended: ["active", "dormant", "closed"],
  closed: [],
});

/** Staff roles that may read customer and account records (collectors are further scoped). */
export const STAFF_READERS = Object.freeze(["administrator", "bank_officer", "collector"]);

/** Masks an identification reference or account number, keeping the last characters. */
export const maskTail = (value, keep = 4) => (value ? `${"•".repeat(Math.max(3, value.length - keep))}${value.slice(-keep)}` : null);

export const pgErrorCode = (error) => error?.code ?? error?.cause?.code;

/* ------------------------------------------------------ field operations -- */
/*
 * Phase 9B field work: collector assignments, visits and pending collections.
 * Ported from the frontend workflow rules (frontend/lib/banking-workflow.ts,
 * banking-rules.ts) so the server enforces what the portals explain.
 */
export const ASSIGNMENT_PURPOSES = Object.freeze(["deposit_collection", "loan_repayment", "kyc_follow_up", "account_follow_up"]);
/** Every purpose is enabled since Phase 9D (loan repayment visits). */
export const ENABLED_ASSIGNMENT_PURPOSES = ASSIGNMENT_PURPOSES;
export const ASSIGNMENT_PRIORITIES = Object.freeze(["low", "normal", "high", "urgent"]);
/** Stored statuses. "overdue" is derived on read: assigned / in progress past the scheduled day. */
export const ASSIGNMENT_STATUSES = Object.freeze(["assigned", "in_progress", "submitted", "completed", "cancelled"]);

/** Allowed stored transitions. Completed and cancelled are terminal. */
export const ASSIGNMENT_TRANSITIONS = Object.freeze({
  assigned: ["in_progress", "submitted", "cancelled"],
  in_progress: ["submitted", "cancelled"],
  // A Bank Officer completes a nonfinancial visit, or returns it for follow-up (in progress).
  submitted: ["completed", "in_progress"],
  completed: [],
  cancelled: [],
});

export const VISIT_OUTCOMES = Object.freeze(["customer_visited", "collection_received", "customer_unavailable", "follow_up_required", "no_collection", "unable_to_complete"]);
/** Outcomes a collector records without money; "collection_received" comes only from a collection. */
export const NONFINANCIAL_OUTCOMES = Object.freeze(VISIT_OUTCOMES.filter((o) => o !== "collection_received"));

/** Collection types each purpose accepts. Follow-up visits take no money. */
export const PURPOSE_COLLECTION_TYPES = Object.freeze({
  deposit_collection: ["field_collection", "deposit"],
  loan_repayment: ["loan_repayment"],
  kyc_follow_up: [],
  account_follow_up: [],
});

/**
 * Canonical transaction model (bank_transaction). Phase 9B creates only
 * collector collections, always pending verification; Phase 9C approves or
 * rejects the same record without copying it or issuing a new reference.
 */
export const TRANSACTION_TYPES = Object.freeze(["field_collection", "deposit", "withdrawal", "loan_repayment", "loan_disbursement", "adjustment", "reversal"]);
export const TRANSACTION_STATUSES = Object.freeze(["pending_verification", "approved", "rejected", "reversed"]);
/** Deposit collections: credited to the customer's account on approval (and reversible). */
export const COLLECTION_TYPES = Object.freeze(["field_collection", "deposit"]);
/** Everything a Collector may submit: deposit collections and (Phase 9D) external loan repayments. */
export const FIELD_COLLECTION_TYPES = Object.freeze([...COLLECTION_TYPES, "loan_repayment"]);
export const LOAN_TRANSACTION_TYPES = Object.freeze(["loan_disbursement", "loan_repayment"]);

/* ----------------------------------------------------------------- loans -- */
/*
 * Phase 9D loan lifecycle (stored statuses; "overdue" is derived on read from
 * unpaid instalments past their due date). Database triggers mirror the
 * transitions (drizzle/0011_loan_management.sql).
 */
export const LOAN_STATUSES = Object.freeze(["draft", "pending_review", "approved", "rejected", "pending_disbursement", "active", "completed"]);
export const LOAN_TRANSITIONS = Object.freeze({
  draft: ["pending_review"],
  // Returned for correction goes back to draft for the recording Administrator.
  pending_review: ["approved", "rejected", "draft"],
  approved: ["pending_disbursement"],
  // A rejected disbursement returns the loan to approved so a new request can be made.
  pending_disbursement: ["active", "approved"],
  active: ["completed"],
  rejected: [],
  completed: [],
});
export const canTransitionLoan = (from, to) => LOAN_TRANSITIONS[from]?.includes(to) ?? false;
export const COLLECTION_METHODS = Object.freeze(["cash", "mobile_money"]);

/** Largest single field collection: GHS 100,000.00 in integer pesewas (matches the frontend MAX_POSTING). */
export const MAX_COLLECTION_PESEWAS = 10_000_000;
/** Collections and visits older than this must be recorded at the branch. */
export const MAX_FIELD_RECORD_AGE_DAYS = 14;
/** Allowance for device clocks running slightly ahead. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;
/** Client submission identifiers (idempotency keys) generated on the device. */
export const SUBMISSION_ID = /^[A-Za-z0-9-]{8,64}$/;

export const REPORTING_TIME_ZONE = "Africa/Accra";
/** Today's business date (YYYY-MM-DD) in Africa/Accra. */
export const accraToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: REPORTING_TIME_ZONE }).format(now);

/* -------------------------------------------------------- reconciliation -- */
/*
 * Phase 9E daily cash declarations and exceptions. Database triggers mirror
 * these transitions (drizzle/0012_reconciliation_exceptions.sql).
 * Reconciliation is operational: it never approves, posts or edits a
 * transaction and never changes a balance.
 */
export const RECONCILIATION_STATUSES = Object.freeze(["submitted", "under_review", "matched", "discrepancy", "escalated", "resolved"]);
export const RECONCILIATION_TRANSITIONS = Object.freeze({
  submitted: ["under_review"],
  under_review: ["matched", "discrepancy"],
  discrepancy: ["resolved", "escalated"],
  escalated: ["resolved"],
  matched: [],
  resolved: [],
});
export const canTransitionBatch = (from, to) => RECONCILIATION_TRANSITIONS[from]?.includes(to) ?? false;
/** Statuses that still need a reviewer's attention. */
export const OPEN_BATCH_STATUSES = Object.freeze(["submitted", "under_review", "discrepancy", "escalated"]);

export const EXCEPTION_CATEGORIES = Object.freeze([
  "reconciliation_discrepancy",
  "cash_shortage",
  "cash_excess",
  "missing_declaration",
  "failed_submission",
  "duplicate_suspected",
  "transaction_verification",
  "unresolved_correction",
  "reversal_discrepancy",
  "field_assignment",
  "loan_processing",
  "repayment_discrepancy",
  "other",
]);
/** Categories about money: they resolve only with a supported financial explanation. */
export const FINANCIAL_EXCEPTION_CATEGORIES = Object.freeze(["reconciliation_discrepancy", "cash_shortage", "cash_excess", "missing_declaration", "unresolved_correction", "reversal_discrepancy", "repayment_discrepancy", "duplicate_suspected"]);
export const EXCEPTION_SEVERITIES = Object.freeze(["low", "medium", "high", "critical"]);
export const EXCEPTION_STATUSES = Object.freeze(["open", "investigating", "escalated", "resolved"]);
export const EXCEPTION_TRANSITIONS = Object.freeze({
  open: ["investigating", "escalated", "resolved"],
  investigating: ["escalated", "resolved"],
  escalated: ["resolved"],
  resolved: [],
});
export const canTransitionException = (from, to) => EXCEPTION_TRANSITIONS[from]?.includes(to) ?? false;
export const RESOLUTION_OUTCOMES = Object.freeze(["explained_supported", "cash_counted_confirmed", "cash_returned_documented", "correction_completed", "record_error_no_financial_impact", "not_an_issue"]);

/** Severity of a cash difference (absolute pesewas): GHS 1,000 is high, GHS 10,000 critical. */
export const discrepancySeverity = (pesewas) => {
  const abs = Math.abs(pesewas);
  return abs >= 1_000_000 ? "critical" : abs >= 100_000 ? "high" : abs > 0 ? "medium" : "low";
};

/** GHS display text from integer pesewas (display only; arithmetic stays in pesewas). */
export const formatGhs = (pesewas) => `GHS ${(Number(pesewas) / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Adds whole days to an ISO business date (YYYY-MM-DD). */
export const addIsoDays = (isoDate, days) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
