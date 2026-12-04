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
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "restrict" }),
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
    check("banking_notification_recipient_check", sql`${t.recipient} in ('customer', 'collector')`),
    check("banking_notification_status_check", sql`${t.status} in ('pending', 'processing', 'delivered', 'failed')`),
  ],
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
