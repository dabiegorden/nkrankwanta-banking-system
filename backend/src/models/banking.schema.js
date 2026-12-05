import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, jsonb, pgSequence, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth.schema.js";

/**
 * Banking domain records (Phase 9A). These are distinct from Better Auth's
 * `user`/`account` tables: a customer may exist without portal access, and a
 * bank account here is a financial account, never an authentication account.
 * Values mirror src/libs/banking-rules.js. No balance column exists: balances
 * will be derived from the ledger (Phase 9C); every account opens at zero.
 */

// Sequences give concurrency-safe, gap-tolerant references (never row counts).
export const customerReferenceSeq = pgSequence("customer_reference_seq", { startWith: 1 });
export const accountNumberSeq = pgSequence("bank_account_number_seq", { startWith: 1 });

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const customer = pgTable(
  "customer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('CUS-' || lpad(nextval('customer_reference_seq')::text, 6, '0'))`),
    fullName: text("full_name").notNull(),
    dateOfBirth: date("date_of_birth"),
    gender: text("gender"),
    email: text("email"),
    phone: text("phone").notNull(),
    address: text("address").notNull(),
    area: text("area").notNull(),
    occupation: text("occupation"),
    category: text("category").notNull().default("individual"),
    status: text("status").notNull().default("pending_kyc"),
    assignedCollectorId: text("assigned_collector_id").references(() => user.id, { onDelete: "restrict" }),
    portalUserId: text("portal_user_id").references(() => user.id, { onDelete: "restrict" }),
    portalLinkedAt: timestamp("portal_linked_at", { withTimezone: true }),
    portalLinkedBy: text("portal_linked_by").references(() => user.id, { onDelete: "restrict" }),
    registeredBy: text("registered_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    /** Client-generated key that makes a repeated registration return the first result. */
    requestKey: text("request_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("customer_reference_uq").on(t.reference),
    uniqueIndex("customer_portal_user_uq").on(t.portalUserId),
    uniqueIndex("customer_request_key_uq").on(t.requestKey),
    index("customer_status_idx").on(t.status),
    index("customer_collector_idx").on(t.assignedCollectorId),
    index("customer_area_idx").on(t.area),
    index("customer_name_idx").on(sql`lower(${t.fullName})`),
    index("customer_created_idx").on(t.createdAt),
    check("customer_status_check", sql`${t.status} in ('pending_kyc', 'active', 'inactive', 'archived')`),
    check("customer_category_check", sql`${t.category} in ('individual', 'group', 'business')`),
    check("customer_gender_check", sql`${t.gender} is null or ${t.gender} in ('female', 'male')`),
    check("customer_portal_link_check", sql`(${t.portalUserId} is null) = (${t.portalLinkedAt} is null)`),
  ],
);

/** One current KYC record per customer; review history lives in the banking audit log. */
export const customerKyc = pgTable(
  "customer_kyc",
  {
    customerId: uuid("customer_id")
      .primaryKey()
      .references(() => customer.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("not_submitted"),
    idType: text("id_type"),
    /** Sensitive: never returned in full, logged or exported. */
    idReference: text("id_reference"),
    idDocumentRecorded: boolean("id_document_recorded").notNull().default(false),
    addressConfirmed: boolean("address_confirmed").notNull().default(false),
    photoOnFile: boolean("photo_on_file").notNull().default(false),
    nextOfKinRecorded: boolean("next_of_kin_recorded").notNull().default(false),
    submittedBy: text("submitted_by").references(() => user.id, { onDelete: "restrict" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNotes: text("review_notes"),
    ...timestamps,
  },
  (t) => [
    index("customer_kyc_status_idx").on(t.status),
    check("customer_kyc_status_check", sql`${t.status} in ('not_submitted', 'submitted', 'verified', 'rejected')`),
    check("customer_kyc_id_type_check", sql`${t.idType} is null or ${t.idType} in ('ghana_card', 'passport', 'voter_id', 'drivers_licence')`),
    check("customer_kyc_review_check", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.submittedBy}`),
  ],
);

/**
 * KYC images (Ghana Card front/back, passport photograph) held in private
 * storage; only the storage key is kept here. A replacement supersedes the
 * previous image, which is retained for the audit history.
 */
export const kycDocument = pgTable(
  "kyc_document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("kyc_document_current_uq").on(t.customerId, t.kind).where(sql`${t.supersededAt} is null`),
    uniqueIndex("kyc_document_storage_key_uq").on(t.storageKey),
    check("kyc_document_kind_check", sql`${t.kind} in ('id_front', 'id_back', 'passport_photo')`),
    check("kyc_document_type_check", sql`${t.contentType} in ('image/jpeg', 'image/png', 'image/webp')`),
    check("kyc_document_size_check", sql`${t.bytes} > 0 and ${t.bytes} <= 5242880`),
  ],
);

export const bankAccount = pgTable(
  "bank_account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountNumber: text("account_number")
      .notNull()
      .default(sql`('NKB' || lpad(nextval('bank_account_number_seq')::text, 8, '0'))`),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    nickname: text("nickname"),
    currency: text("currency").notNull().default("GHS"),
    status: text("status").notNull().default("active"),
    openedOn: date("opened_on").notNull().default(sql`current_date`),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    requestKey: text("request_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bank_account_number_uq").on(t.accountNumber),
    uniqueIndex("bank_account_request_key_uq").on(t.requestKey),
    index("bank_account_customer_idx").on(t.customerId),
    index("bank_account_status_idx").on(t.status),
    index("bank_account_type_idx").on(t.type),
    index("bank_account_created_idx").on(t.createdAt),
    check("bank_account_type_check", sql`${t.type} in ('savings', 'current', 'susu')`),
    check("bank_account_status_check", sql`${t.status} in ('active', 'dormant', 'suspended', 'closed')`),
    check("bank_account_currency_check", sql`${t.currency} = 'GHS'`),
  ],
);

/**
 * Append-only banking audit trail (a database trigger rejects UPDATE, DELETE
 * and TRUNCATE). Separate from the authentication security log.
 */
export const bankingAuditEvent = pgTable(
  "banking_audit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: text("actor_id").notNull(),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    result: text("result").notNull(),
    correlationId: text("correlation_id"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("banking_audit_entity_idx").on(t.entityType, t.entityId, t.createdAt),
    index("banking_audit_actor_idx").on(t.actorId),
    index("banking_audit_created_idx").on(t.createdAt),
  ],
);

/* ------------------------------------------------------ field operations -- */
/*
 * Phase 9B: collector operational profiles, field assignments, field visits
 * and the canonical transaction table. Values mirror src/libs/banking-rules.js.
 * Collector identity and sign-in eligibility stay with the Better Auth `user`
 * row (role + status); the profile holds operational information only.
 */

export const collectorReferenceSeq = pgSequence("collector_reference_seq", { startWith: 1 });
export const assignmentReferenceSeq = pgSequence("field_assignment_reference_seq", { startWith: 1 });
export const visitReferenceSeq = pgSequence("field_visit_reference_seq", { startWith: 1 });
export const transactionReferenceSeq = pgSequence("bank_transaction_reference_seq", { startWith: 1 });

export const collectorProfile = pgTable(
  "collector_profile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('COL-' || lpad(nextval('collector_reference_seq')::text, 4, '0'))`),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    operatingArea: text("operating_area"),
    /** Operational notes for supervisors (no personal data). */
    notes: text("notes"),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("collector_profile_reference_uq").on(t.reference), uniqueIndex("collector_profile_user_uq").on(t.userId)],
);

export const fieldAssignment = pgTable(
  "field_assignment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('ASG-' || lpad(nextval('field_assignment_reference_seq')::text, 6, '0'))`),
    collectorId: text("collector_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    accountId: uuid("account_id").references(() => bankAccount.id, { onDelete: "restrict" }),
    purpose: text("purpose").notNull(),
    expectedAmountPesewas: bigint("expected_amount_pesewas", { mode: "number" }),
    /** Business date (Africa/Accra) the visit is planned for. */
    scheduledFor: date("scheduled_for").notNull(),
    priority: text("priority").notNull().default("normal"),
    instructions: text("instructions").notNull().default(""),
    status: text("status").notNull().default("assigned"),
    assignedBy: text("assigned_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewDecision: text("review_decision"),
    reviewNotes: text("review_notes"),
    cancelledBy: text("cancelled_by").references(() => user.id, { onDelete: "restrict" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    requestKey: text("request_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("field_assignment_reference_uq").on(t.reference),
    uniqueIndex("field_assignment_request_key_uq").on(t.requestKey),
    index("field_assignment_collector_status_idx").on(t.collectorId, t.status),
    index("field_assignment_customer_idx").on(t.customerId),
    index("field_assignment_scheduled_idx").on(t.scheduledFor),
    index("field_assignment_status_idx").on(t.status),
    check("field_assignment_purpose_check", sql`${t.purpose} in ('deposit_collection', 'loan_repayment', 'kyc_follow_up', 'account_follow_up')`),
    check("field_assignment_priority_check", sql`${t.priority} in ('low', 'normal', 'high', 'urgent')`),
    check("field_assignment_status_check", sql`${t.status} in ('assigned', 'in_progress', 'submitted', 'completed', 'cancelled')`),
    check("field_assignment_amount_check", sql`${t.expectedAmountPesewas} is null or (${t.expectedAmountPesewas} > 0 and ${t.expectedAmountPesewas} <= 10000000)`),
    check("field_assignment_review_check", sql`${t.reviewDecision} is null or ${t.reviewDecision} in ('completed', 'returned')`),
    check("field_assignment_cancel_check", sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancellationReason} is not null)`),
  ],
);

export const fieldVisit = pgTable(
  "field_visit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('VIS-' || lpad(nextval('field_visit_reference_seq')::text, 6, '0'))`),
    assignmentId: uuid("assignment_id").references(() => fieldAssignment.id, { onDelete: "restrict" }),
    collectorId: text("collector_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    purpose: text("purpose").notNull(),
    outcome: text("outcome").notNull(),
    /** User-reported time of the visit; may be earlier than recording (offline). */
    visitedAt: timestamp("visited_at", { withTimezone: true }).notNull(),
    /** Server time the visit reached the bank. */
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes").notNull().default(""),
    followUpOn: date("follow_up_on"),
    /** Optional, self-described by the collector. Never GPS tracking. */
    locationDescription: text("location_description"),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewDecision: text("review_decision"),
    reviewNotes: text("review_notes"),
    /** Device idempotency key for standalone visits (collections carry their own). */
    clientSubmissionId: text("client_submission_id"),
    requestFingerprint: text("request_fingerprint"),
  },
  (t) => [
    uniqueIndex("field_visit_reference_uq").on(t.reference),
    uniqueIndex("field_visit_submission_uq").on(t.collectorId, t.clientSubmissionId),
    index("field_visit_assignment_idx").on(t.assignmentId),
    index("field_visit_collector_idx").on(t.collectorId, t.recordedAt),
    index("field_visit_customer_idx").on(t.customerId),
    check("field_visit_purpose_check", sql`${t.purpose} in ('deposit_collection', 'loan_repayment', 'kyc_follow_up', 'account_follow_up')`),
    check(
      "field_visit_outcome_check",
      sql`${t.outcome} in ('customer_visited', 'collection_received', 'customer_unavailable', 'follow_up_required', 'no_collection', 'unable_to_complete')`,
    ),
    check("field_visit_review_check", sql`${t.reviewDecision} is null or ${t.reviewDecision} in ('completed', 'returned')`),
  ],
);

/**
 * Canonical financial transaction. Every collector collection is one row here,
 * created as pending verification. Approval (Phase 9C) updates this same row;
 * no copy or replacement reference is ever made. There is no balance column
 * anywhere: balances are derived from approved postings only.
 */
export const bankTransaction = pgTable(
  "bank_transaction",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('TXN-' || lpad(nextval('bank_transaction_reference_seq')::text, 8, '0'))`),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccount.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    direction: text("direction").notNull(),
    amountPesewas: bigint("amount_pesewas", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("GHS"),
    channel: text("channel").notNull(),
    collectionMethod: text("collection_method"),
    /** User-reported time the money was collected in the field. */
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    /** Server time the submission reached the bank. */
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status").notNull().default("pending_verification"),
    /** The authenticated maker. */
    initiatedBy: text("initiated_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    collectorId: text("collector_id").references(() => user.id, { onDelete: "restrict" }),
    assignmentId: uuid("assignment_id").references(() => fieldAssignment.id, { onDelete: "restrict" }),
    visitId: uuid("visit_id").references(() => fieldVisit.id, { onDelete: "restrict" }),
    notes: text("notes").notNull().default(""),
    clientSubmissionId: text("client_submission_id"),
    requestFingerprint: text("request_fingerprint"),
    /** Independent checker (Phase 9C); never the maker. */
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewReason: text("review_reason"),
    /* Phase 9C: review queue, corrections and reversals. */
    /** Bank Officer responsible for the independent review (claimed or assigned). */
    assignedReviewerId: text("assigned_reviewer_id").references(() => user.id, { onDelete: "restrict" }),
    assignedReviewerAt: timestamp("assigned_reviewer_at", { withTimezone: true }),
    assignedReviewerBy: text("assigned_reviewer_by").references(() => user.id, { onDelete: "restrict" }),
    /** Set on rejection when the Collector may submit one corrected collection. */
    correctionRequested: boolean("correction_requested").notNull().default(false),
    correctionInstructions: text("correction_instructions"),
    /** A corrected submission links to the rejected original it replaces. */
    correctsTransactionId: uuid("corrects_transaction_id").references(() => bankTransaction.id, { onDelete: "restrict" }),
    /** A reversal links to the approved original it compensates. */
    reversesTransactionId: uuid("reverses_transaction_id").references(() => bankTransaction.id, { onDelete: "restrict" }),
    /** Phase 9D: the loan a disbursement or repayment belongs to. */
    loanId: uuid("loan_id").references(() => loan.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    check("bank_transaction_loan_link_check", sql`(${t.type} in ('loan_disbursement', 'loan_repayment')) = (${t.loanId} is not null)`),
    index("bank_transaction_loan_idx").on(t.loanId, t.status),
    uniqueIndex("bank_transaction_disbursement_open_uq").on(t.loanId).where(sql`${t.type} = 'loan_disbursement' and ${t.status} in ('pending_verification', 'approved')`),
    uniqueIndex("bank_transaction_corrects_uq").on(t.correctsTransactionId),
    uniqueIndex("bank_transaction_reverses_open_uq").on(t.reversesTransactionId).where(sql`${t.status} in ('pending_verification', 'approved')`),
    index("bank_transaction_reviewer_idx").on(t.assignedReviewerId, t.status),
    check("bank_transaction_reviewer_check", sql`${t.assignedReviewerId} is null or ${t.assignedReviewerId} <> ${t.initiatedBy}`),
    check("bank_transaction_reversal_link_check", sql`(${t.type} = 'reversal') = (${t.reversesTransactionId} is not null)`),
    check("bank_transaction_correction_check", sql`not ${t.correctionRequested} or ${t.status} = 'rejected'`),
    uniqueIndex("bank_transaction_reference_uq").on(t.reference),
    uniqueIndex("bank_transaction_submission_uq").on(t.initiatedBy, t.clientSubmissionId),
    index("bank_transaction_account_idx").on(t.accountId),
    index("bank_transaction_customer_idx").on(t.customerId, t.submittedAt),
    index("bank_transaction_collector_idx").on(t.collectorId, t.submittedAt),
    index("bank_transaction_assignment_idx").on(t.assignmentId),
    index("bank_transaction_status_idx").on(t.status),
    index("bank_transaction_submitted_idx").on(t.submittedAt),
    check(
      "bank_transaction_type_check",
      sql`${t.type} in ('field_collection', 'deposit', 'withdrawal', 'loan_repayment', 'loan_disbursement', 'adjustment', 'reversal')`,
    ),
    check("bank_transaction_direction_check", sql`${t.direction} in ('credit', 'debit')`),
    check("bank_transaction_amount_check", sql`${t.amountPesewas} > 0`),
    check("bank_transaction_currency_check", sql`${t.currency} = 'GHS'`),
    check("bank_transaction_channel_check", sql`${t.channel} in ('field', 'branch', 'system')`),
    check("bank_transaction_method_check", sql`${t.collectionMethod} is null or ${t.collectionMethod} in ('cash', 'mobile_money')`),
    check("bank_transaction_status_check", sql`${t.status} in ('pending_verification', 'approved', 'rejected', 'reversed')`),
    check("bank_transaction_maker_checker", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.initiatedBy}`),
    check("bank_transaction_field_check", sql`${t.channel} <> 'field' or (${t.collectorId} is not null and ${t.clientSubmissionId} is not null and ${t.collectionMethod} is not null and ${t.collectedAt} is not null)`),
  ],
);

/* ------------------------------------------------------- financial ledger -- */
/*
 * Phase 9C simplified academic ledger (not a certified general ledger). Each
 * approved transaction posts exactly one balanced journal:
 *   collection approval: debit field_cash_clearing, credit customer_deposits
 *   reversal approval:   debit customer_deposits,   credit field_cash_clearing
 * `customer_deposits` lines carry the bank account; an account's balance is
 * credits minus debits of its approved postings. Journals, postings and
 * receipts are append-only (database triggers) and nothing stores a balance.
 */
export const journalReferenceSeq = pgSequence("ledger_journal_reference_seq", { startWith: 1 });
export const receiptReferenceSeq = pgSequence("financial_receipt_reference_seq", { startWith: 1 });

export const ledgerJournal = pgTable(
  "ledger_journal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('JNL-' || lpad(nextval('ledger_journal_reference_seq')::text, 8, '0'))`),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    /** The independent approver whose decision this journal records. */
    approvedBy: text("approved_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    correlationId: text("correlation_id").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ledger_journal_reference_uq").on(t.reference),
    uniqueIndex("ledger_journal_transaction_uq").on(t.transactionId),
    index("ledger_journal_posted_idx").on(t.postedAt),
    check("ledger_journal_kind_check", sql`${t.kind} in ('collection', 'reversal', 'loan_disbursement', 'loan_repayment')`),
  ],
);

export const ledgerPosting = pgTable(
  "ledger_posting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => ledgerJournal.id, { onDelete: "restrict" }),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    ledgerAccount: text("ledger_account").notNull(),
    bankAccountId: uuid("bank_account_id").references(() => bankAccount.id, { onDelete: "restrict" }),
    direction: text("direction").notNull(),
    amountPesewas: bigint("amount_pesewas", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("GHS"),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("ledger_posting_line_uq").on(t.journalId, t.ledgerAccount, t.direction),
    index("ledger_posting_account_idx").on(t.bankAccountId, t.postedAt, t.id),
    index("ledger_posting_transaction_idx").on(t.transactionId),
    check("ledger_posting_account_check", sql`${t.ledgerAccount} in ('customer_deposits', 'field_cash_clearing', 'loan_principal_receivable', 'loan_interest_income')`),
    check("ledger_posting_bank_account_check", sql`(${t.ledgerAccount} = 'customer_deposits') = (${t.bankAccountId} is not null)`),
    check("ledger_posting_direction_check", sql`${t.direction} in ('debit', 'credit')`),
    check("ledger_posting_amount_check", sql`${t.amountPesewas} > 0`),
    check("ledger_posting_currency_check", sql`${t.currency} = 'GHS'`),
  ],
);

/** One final receipt per approved collection. A later reversal is shown on read; the receipt never changes. */
export const financialReceipt = pgTable(
  "financial_receipt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('RCP-' || lpad(nextval('financial_receipt_reference_seq')::text, 8, '0'))`),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => ledgerJournal.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccount.id, { onDelete: "restrict" }),
    amountPesewas: bigint("amount_pesewas", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("GHS"),
    approvedBy: text("approved_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("financial_receipt_reference_uq").on(t.reference),
    uniqueIndex("financial_receipt_transaction_uq").on(t.transactionId),
    index("financial_receipt_customer_idx").on(t.customerId, t.issuedAt),
    check("financial_receipt_amount_check", sql`${t.amountPesewas} > 0`),
    check("financial_receipt_currency_check", sql`${t.currency} = 'GHS'`),
  ],
);

/**
 * Notification intents recorded inside the financial transaction, delivered
 * after commit. The unique event key makes retries reuse the same intent;
 * provider delivery stays best-effort and its outcome is recorded honestly.
 */
export const bankingNotificationIntent = pgTable(
  "banking_notification_intent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventKey: text("event_key").notNull(),
    /** Null for Phase 9E reconciliation and exception notices (no single transaction). */
    transactionId: uuid("transaction_id").references(() => bankTransaction.id, { onDelete: "restrict" }),
    recipient: text("recipient").notNull(),
    template: text("template").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: text("status").notNull().default("pending"),
    emailStatus: text("email_status"),
    smsStatus: text("sms_status"),
    attempts: integer("attempts").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("banking_notification_event_uq").on(t.eventKey),
    index("banking_notification_status_idx").on(t.status, t.createdAt),
    check("banking_notification_recipient_check", sql`${t.recipient} in ('customer', 'collector', 'staff')`),
    check("banking_notification_status_check", sql`${t.status} in ('pending', 'processing', 'delivered', 'failed')`),
  ],
);

/* ---------------------------------------------- Phase 9F notifications -- */
/*
 * In-app inbox: one row per recipient user and event (read state is per
 * recipient). Rows are created inside the same database transaction as the
 * intent; only read_at and archived_at may change afterwards (drizzle/0013).
 */
export const NOTIFICATION_CATEGORIES = Object.freeze(["customer", "account", "field", "transaction", "loan", "reconciliation", "exception", "reminder"]);

export const userNotification = pgTable(
  "user_notification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventKey: text("event_key").notNull(),
    recipientUserId: text("recipient_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    category: text("category").notNull(),
    priority: text("priority").notNull().default("normal"),
    title: text("title").notNull(),
    message: text("message").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("user_notification_event_recipient_uq").on(t.eventKey, t.recipientUserId),
    index("user_notification_inbox_idx").on(t.recipientUserId, t.createdAt),
    index("user_notification_unread_idx").on(t.recipientUserId).where(sql`${t.readAt} is null and ${t.archivedAt} is null`),
    check("user_notification_category_check", sql`${t.category} in ('customer', 'account', 'field', 'transaction', 'loan', 'reconciliation', 'exception', 'reminder')`),
    check("user_notification_priority_check", sql`${t.priority} in ('low', 'normal', 'high')`),
    check("user_notification_title_check", sql`length(${t.title}) between 1 and 160`),
    check("user_notification_message_check", sql`length(${t.message}) between 1 and 600`),
  ],
);

/**
 * External delivery of one intent on one channel, separate from the in-app
 * read state. "accepted" means the provider accepted the message, never that
 * it reached the recipient. A processing lease (token + expiry) stops two
 * workers from sending the same record.
 */
export const DELIVERY_STATUSES = Object.freeze(["pending", "processing", "accepted", "retry_scheduled", "failed", "unknown", "skipped"]);

export const notificationDelivery = pgTable(
  "notification_delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => bankingNotificationIntent.id, { onDelete: "restrict" }),
    eventKey: text("event_key").notNull(),
    channel: text("channel").notNull(),
    /** Masked address or phone, filled in when the recipient is resolved. */
    recipientRef: text("recipient_ref"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    providerMessageId: text("provider_message_id"),
    failureCategory: text("failure_category"),
    /** Sanitised attempt history: [{ at, outcome, category }]. */
    attemptLog: jsonb("attempt_log").notNull().default([]),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("notification_delivery_event_channel_uq").on(t.eventKey, t.channel),
    index("notification_delivery_due_idx").on(t.status, t.nextAttemptAt),
    index("notification_delivery_created_idx").on(t.createdAt),
    check("notification_delivery_channel_check", sql`${t.channel} in ('email', 'sms')`),
    check("notification_delivery_status_check", sql`${t.status} in ('pending', 'processing', 'accepted', 'retry_scheduled', 'failed', 'unknown', 'skipped')`),
    check("notification_delivery_attempts_check", sql`${t.attempts} >= 0 and ${t.maxAttempts} between 1 and 20`),
    check("notification_delivery_lease_check", sql`(${t.status} = 'processing') = (${t.leaseToken} is not null and ${t.leaseExpiresAt} is not null)`),
  ],
);

/** One row per generated reminder: the unique key (type/recipient/entity/period) prevents repeats across restarts and instances. */
export const scheduledReminder = pgTable(
  "scheduled_reminder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reminderKey: text("reminder_key").notNull(),
    reminderType: text("reminder_type").notNull(),
    recipientUserId: text("recipient_user_id").references(() => user.id, { onDelete: "restrict" }),
    recipientCustomerId: uuid("recipient_customer_id").references(() => customer.id, { onDelete: "restrict" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    period: text("period").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("scheduled_reminder_key_uq").on(t.reminderKey),
    index("scheduled_reminder_type_idx").on(t.reminderType, t.createdAt),
    check("scheduled_reminder_type_check", sql`${t.reminderType} in ('upcoming_installment', 'overdue_installment', 'cash_declaration', 'pending_reviews')`),
    check("scheduled_reminder_recipient_check", sql`${t.recipientUserId} is not null or ${t.recipientCustomerId} is not null`),
  ],
);

/** Administrator settings that the server actually enforces (src/services/settings.service.js). */
export const systemSetting = pgTable(
  "system_setting",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("system_setting_key_check", sql`${t.key} in ('reports', 'delivery', 'reminders')`)],
);

/* ------------------------------------------------------------------ loans -- */
/*
 * Phase 9D loans. Values mirror src/libs/banking-rules.js; arithmetic lives
 * only in src/libs/loan-calculations.js. Money moves solely through the
 * canonical bank_transaction rows (loan_disbursement, loan_repayment) and
 * their balanced journals. No outstanding-balance column exists: obligations
 * are derived from the contractual instalments minus approved allocations.
 * Instalments and allocations are append-only; loan history is the banking
 * audit trail (entity type "loan").
 */
export const loanReferenceSeq = pgSequence("loan_reference_seq", { startWith: 1 });

export const loan = pgTable(
  "loan",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('LN-' || lpad(nextval('loan_reference_seq')::text, 6, '0'))`),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "restrict" }),
    /** Designated account: receives the disbursement and identifies the loan's customer account. */
    accountId: uuid("account_id")
      .notNull()
      .references(() => bankAccount.id, { onDelete: "restrict" }),
    purpose: text("purpose").notNull(),
    requestedPrincipalPesewas: bigint("requested_principal_pesewas", { mode: "number" }).notNull(),
    approvedPrincipalPesewas: bigint("approved_principal_pesewas", { mode: "number" }),
    /** Flat annual rate in basis points (2400 = 24.00 %). */
    annualRateBps: integer("annual_rate_bps").notNull(),
    interestMethod: text("interest_method").notNull().default("flat"),
    termMonths: integer("term_months").notNull(),
    repaymentFrequency: text("repayment_frequency").notNull().default("monthly"),
    status: text("status").notNull().default("draft"),
    /** The Administrator who recorded the application (the maker). */
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    assignedReviewerId: text("assigned_reviewer_id").references(() => user.id, { onDelete: "restrict" }),
    assignedReviewerAt: timestamp("assigned_reviewer_at", { withTimezone: true }),
    assignedReviewerBy: text("assigned_reviewer_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewDecision: text("review_decision"),
    /** Internal: never shown to customers. */
    decisionReason: text("decision_reason"),
    appraisalNotes: text("appraisal_notes"),
    disbursementTransactionId: uuid("disbursement_transaction_id").references(() => bankTransaction.id, { onDelete: "restrict" }),
    disbursedAt: timestamp("disbursed_at", { withTimezone: true }),
    /** Africa/Accra business date of disbursement: the schedule anchor. */
    disbursedOn: date("disbursed_on"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    requestKey: text("request_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("loan_reference_uq").on(t.reference),
    uniqueIndex("loan_request_key_uq").on(t.requestKey),
    uniqueIndex("loan_disbursement_uq").on(t.disbursementTransactionId),
    index("loan_customer_idx").on(t.customerId, t.status),
    index("loan_status_idx").on(t.status, t.createdAt),
    index("loan_reviewer_idx").on(t.assignedReviewerId, t.status),
    check("loan_status_check", sql`${t.status} in ('draft', 'pending_review', 'approved', 'rejected', 'pending_disbursement', 'active', 'completed')`),
    check("loan_principal_check", sql`${t.requestedPrincipalPesewas} between 10000 and 10000000`),
    check("loan_approved_principal_check", sql`${t.approvedPrincipalPesewas} is null or (${t.approvedPrincipalPesewas} > 0 and ${t.approvedPrincipalPesewas} <= ${t.requestedPrincipalPesewas})`),
    check("loan_rate_check", sql`${t.annualRateBps} between 0 and 6000`),
    check("loan_term_check", sql`${t.termMonths} between 1 and 36`),
    check("loan_method_check", sql`${t.interestMethod} = 'flat'`),
    check("loan_frequency_check", sql`${t.repaymentFrequency} = 'monthly'`),
    check("loan_purpose_check", sql`length(trim(${t.purpose})) between 3 and 80`),
    check("loan_reviewer_check", sql`${t.assignedReviewerId} is null or ${t.assignedReviewerId} <> ${t.recordedBy}`),
    check("loan_maker_checker", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.recordedBy}`),
    check("loan_decision_check", sql`${t.reviewDecision} is null or ${t.reviewDecision} in ('approved', 'rejected', 'returned')`),
    check(
      "loan_approved_fields_check",
      sql`${t.status} not in ('approved', 'pending_disbursement', 'active', 'completed') or (${t.approvedPrincipalPesewas} is not null and ${t.reviewedBy} is not null and ${t.reviewDecision} = 'approved')`,
    ),
    check("loan_disbursed_fields_check", sql`(${t.status} in ('active', 'completed')) = (${t.disbursedAt} is not null and ${t.disbursedOn} is not null and ${t.disbursementTransactionId} is not null)`),
    check("loan_completed_check", sql`(${t.status} = 'completed') = (${t.completedAt} is not null)`),
  ],
);

/** Contractual instalments, created once when the disbursement is approved. Append-only. */
export const loanInstallment = pgTable(
  "loan_installment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loan.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    dueDate: date("due_date").notNull(),
    principalPesewas: bigint("principal_pesewas", { mode: "number" }).notNull(),
    interestPesewas: bigint("interest_pesewas", { mode: "number" }).notNull(),
    totalPesewas: bigint("total_pesewas", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("loan_installment_number_uq").on(t.loanId, t.number),
    index("loan_installment_due_idx").on(t.dueDate),
    check("loan_installment_number_check", sql`${t.number} between 1 and 36`),
    check("loan_installment_amounts_check", sql`${t.principalPesewas} >= 0 and ${t.interestPesewas} >= 0 and ${t.totalPesewas} > 0 and ${t.totalPesewas} = ${t.principalPesewas} + ${t.interestPesewas}`),
  ],
);

/** Immutable split of one approved repayment across instalments (principal and interest). */
export const loanRepaymentAllocation = pgTable(
  "loan_repayment_allocation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loan.id, { onDelete: "restrict" }),
    installmentId: uuid("installment_id")
      .notNull()
      .references(() => loanInstallment.id, { onDelete: "restrict" }),
    principalPesewas: bigint("principal_pesewas", { mode: "number" }).notNull(),
    interestPesewas: bigint("interest_pesewas", { mode: "number" }).notNull(),
    allocatedAt: timestamp("allocated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("loan_allocation_line_uq").on(t.transactionId, t.installmentId),
    index("loan_allocation_loan_idx").on(t.loanId),
    index("loan_allocation_installment_idx").on(t.installmentId),
    check("loan_allocation_amounts_check", sql`${t.principalPesewas} >= 0 and ${t.interestPesewas} >= 0 and ${t.principalPesewas} + ${t.interestPesewas} > 0`),
  ],
);

/* ------------------------------------------------------- reconciliation -- */
/*
 * Phase 9E daily cash declarations and reconciliation (operational records,
 * not ledger entries). A batch is a Collector's declaration of physical cash
 * for one Africa/Accra collection date; its members point at canonical
 * bank_transaction rows (never copies). Reconciliation never approves,
 * posts, edits or reverses a transaction. Values mirror src/libs/banking-rules.js;
 * triggers in drizzle/0012 keep declarations, membership and notes append-only.
 */
export const reconciliationReferenceSeq = pgSequence("reconciliation_batch_reference_seq", { startWith: 1 });
export const exceptionReferenceSeq = pgSequence("operational_exception_reference_seq", { startWith: 1 });

export const reconciliationBatch = pgTable(
  "reconciliation_batch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('REC-' || lpad(nextval('reconciliation_batch_reference_seq')::text, 6, '0'))`),
    collectorId: text("collector_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    /** Africa/Accra date the cash was collected (the collections' collected_at). */
    reportingDate: date("reporting_date").notNull(),
    declaredPesewas: bigint("declared_pesewas", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("GHS"),
    declarationNotes: text("declaration_notes").notNull().default(""),
    /** Collector-reported count of device-only (unsynchronized) records at declaration. */
    unsyncedReported: integer("unsynced_reported").notNull().default(0),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status").notNull().default("submitted"),
    assignedReviewerId: text("assigned_reviewer_id").references(() => user.id, { onDelete: "restrict" }),
    assignedReviewerAt: timestamp("assigned_reviewer_at", { withTimezone: true }),
    assignedReviewerBy: text("assigned_reviewer_by").references(() => user.id, { onDelete: "restrict" }),
    /** Physical cash independently counted by the reviewing Bank Officer. */
    countedPesewas: bigint("counted_pesewas", { mode: "number" }),
    /** Independently confirmed cash returned to customers (documented nonposting outcome). */
    returnedPesewas: bigint("returned_pesewas", { mode: "number" }).notNull().default(0),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "restrict" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewDecision: text("review_decision"),
    /** Internal: never shown to customers. */
    reviewNotes: text("review_notes"),
    clientSubmissionId: text("client_submission_id").notNull(),
    requestFingerprint: text("request_fingerprint").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("reconciliation_batch_reference_uq").on(t.reference),
    uniqueIndex("reconciliation_batch_submission_uq").on(t.collectorId, t.clientSubmissionId),
    // One open declaration per Collector and date; later ones only after a decision.
    uniqueIndex("reconciliation_batch_open_uq").on(t.collectorId, t.reportingDate).where(sql`${t.status} in ('submitted', 'under_review')`),
    index("reconciliation_batch_status_idx").on(t.status, t.submittedAt),
    index("reconciliation_batch_collector_idx").on(t.collectorId, t.reportingDate),
    index("reconciliation_batch_reviewer_idx").on(t.assignedReviewerId, t.status),
    check("reconciliation_batch_status_check", sql`${t.status} in ('submitted', 'under_review', 'matched', 'discrepancy', 'escalated', 'resolved')`),
    check("reconciliation_batch_declared_check", sql`${t.declaredPesewas} >= 0 and ${t.declaredPesewas} <= 100000000`),
    check("reconciliation_batch_counted_check", sql`${t.countedPesewas} is null or ${t.countedPesewas} >= 0`),
    check("reconciliation_batch_returned_check", sql`${t.returnedPesewas} >= 0`),
    check("reconciliation_batch_currency_check", sql`${t.currency} = 'GHS'`),
    check("reconciliation_batch_unsynced_check", sql`${t.unsyncedReported} between 0 and 500`),
    check("reconciliation_batch_reviewer_check", sql`${t.assignedReviewerId} is null or ${t.assignedReviewerId} <> ${t.collectorId}`),
    check("reconciliation_batch_maker_checker", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.collectorId}`),
    check("reconciliation_batch_decision_check", sql`${t.reviewDecision} is null or ${t.reviewDecision} in ('matched', 'discrepancy', 'resolved', 'escalated')`),
    check("reconciliation_batch_review_check", sql`${t.status} in ('submitted', 'under_review') or (${t.reviewedBy} is not null and ${t.countedPesewas} is not null)`),
  ],
);

/** Explicit, immutable membership of a declaration. `cashReceiptId` is the root of a correction chain. */
export const reconciliationBatchItem = pgTable(
  "reconciliation_batch_item",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => reconciliationBatch.id, { onDelete: "restrict" }),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    /** The original collection of a correction chain: one physical cash receipt is declared once. */
    cashReceiptId: uuid("cash_receipt_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
    amountPesewas: bigint("amount_pesewas", { mode: "number" }).notNull(),
    statusAtDeclaration: text("status_at_declaration").notNull(),
    collectionMethod: text("collection_method").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reconciliation_item_transaction_uq").on(t.transactionId),
    uniqueIndex("reconciliation_item_cash_receipt_uq").on(t.cashReceiptId),
    index("reconciliation_item_batch_idx").on(t.batchId),
    check("reconciliation_item_amount_check", sql`${t.amountPesewas} > 0`),
    check("reconciliation_item_method_check", sql`${t.collectionMethod} = 'cash'`),
    check("reconciliation_item_status_check", sql`${t.statusAtDeclaration} in ('pending_verification', 'approved', 'rejected', 'reversed')`),
  ],
);

/* ------------------------------------------------------------ exceptions -- */

export const operationalException = pgTable(
  "operational_exception",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference")
      .notNull()
      .default(sql`('EXC-' || lpad(nextval('operational_exception_reference_seq')::text, 6, '0'))`),
    category: text("category").notNull(),
    severity: text("severity").notNull().default("medium"),
    status: text("status").notNull().default("open"),
    title: text("title").notNull(),
    /** Internal: staff only. */
    description: text("description").notNull(),
    /** Signed: negative is a cash shortage, positive an excess. */
    discrepancyPesewas: bigint("discrepancy_pesewas", { mode: "number" }),
    batchId: uuid("batch_id").references(() => reconciliationBatch.id, { onDelete: "restrict" }),
    transactionId: uuid("transaction_id").references(() => bankTransaction.id, { onDelete: "restrict" }),
    loanId: uuid("loan_id").references(() => loan.id, { onDelete: "restrict" }),
    assignmentId: uuid("assignment_id").references(() => fieldAssignment.id, { onDelete: "restrict" }),
    accountId: uuid("account_id").references(() => bankAccount.id, { onDelete: "restrict" }),
    reportedBy: text("reported_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    assignedTo: text("assigned_to").references(() => user.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "restrict" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionOutcome: text("resolution_outcome"),
    resolutionNotes: text("resolution_notes"),
    /** Deduplicates automatic exceptions: one unresolved exception per detected issue. */
    autoKey: text("auto_key"),
    requestKey: text("request_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("operational_exception_reference_uq").on(t.reference),
    uniqueIndex("operational_exception_auto_open_uq").on(t.autoKey).where(sql`${t.status} <> 'resolved'`),
    uniqueIndex("operational_exception_request_uq").on(t.reportedBy, t.requestKey),
    index("operational_exception_status_idx").on(t.status, t.createdAt),
    index("operational_exception_assignee_idx").on(t.assignedTo, t.status),
    index("operational_exception_batch_idx").on(t.batchId),
    index("operational_exception_transaction_idx").on(t.transactionId),
    check(
      "operational_exception_category_check",
      sql`${t.category} in ('reconciliation_discrepancy', 'cash_shortage', 'cash_excess', 'missing_declaration', 'failed_submission', 'duplicate_suspected', 'transaction_verification', 'unresolved_correction', 'reversal_discrepancy', 'field_assignment', 'loan_processing', 'repayment_discrepancy', 'other')`,
    ),
    check("operational_exception_severity_check", sql`${t.severity} in ('low', 'medium', 'high', 'critical')`),
    check("operational_exception_status_check", sql`${t.status} in ('open', 'investigating', 'escalated', 'resolved')`),
    check("operational_exception_title_check", sql`length(trim(${t.title})) between 5 and 120`),
    check("operational_exception_description_check", sql`length(trim(${t.description})) between 10 and 2000`),
    check(
      "operational_exception_resolved_check",
      sql`(${t.status} = 'resolved') = (${t.resolvedBy} is not null and ${t.resolvedAt} is not null and ${t.resolutionOutcome} is not null and length(trim(coalesce(${t.resolutionNotes}, ''))) >= 20)`,
    ),
    check(
      "operational_exception_outcome_check",
      sql`${t.resolutionOutcome} is null or ${t.resolutionOutcome} in ('explained_supported', 'cash_counted_confirmed', 'cash_returned_documented', 'correction_completed', 'record_error_no_financial_impact', 'not_an_issue')`,
    ),
  ],
);

/** Append-only investigation history: notes, clarifications, assignment, escalation, resolution. */
export const exceptionNote = pgTable(
  "exception_note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    exceptionId: uuid("exception_id")
      .notNull()
      .references(() => operationalException.id, { onDelete: "restrict" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    authorRole: text("author_role").notNull(),
    kind: text("kind").notNull(),
    /** "collector": visible to the Collector whose batch the exception concerns. */
    visibility: text("visibility").notNull().default("internal"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("exception_note_exception_idx").on(t.exceptionId, t.createdAt),
    check("exception_note_kind_check", sql`${t.kind} in ('created', 'note', 'clarification_request', 'clarification_response', 'assignment', 'escalation', 'resolution')`),
    check("exception_note_visibility_check", sql`${t.visibility} in ('internal', 'collector')`),
    check("exception_note_body_check", sql`length(trim(${t.body})) between 3 and 2000`),
  ],
);
