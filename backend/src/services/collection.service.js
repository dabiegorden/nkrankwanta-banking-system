import { and, asc, count, desc, eq, ilike, inArray, or, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import {
  accraToday,
  COLLECTION_METHODS,
  FIELD_COLLECTION_TYPES,
  maskTail,
  MAX_COLLECTION_PESEWAS,
  pgErrorCode,
  PURPOSE_COLLECTION_TYPES,
  REPORTING_TIME_ZONE,
  TRANSACTION_STATUSES,
} from "../libs/banking-rules.js";
import { bankAccount, bankTransaction, customer, customerKyc, fieldAssignment, fieldVisit, loan } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { notifyCustomer } from "./banking-notification.service.js";
import { formatAccraTime } from "./email.templates.js";
import { loanPortfolioSummary } from "./loan.service.js";
import { unreadCount } from "./notification-inbox.service.js";
import { financialSummary } from "./transaction.service.js";
import {
  accraDate,
  assertWorkable,
  checkFieldTime,
  conflict,
  ctxOf,
  escapeLike,
  fingerprint,
  invalid,
  isoDateTime,
  isStaff,
  lockSubmission,
  notFound,
  submissionId,
  userName,
} from "./field-operations.service.js";

/**
 * Phase 9B digital collections. Every collection is one canonical
 * bank_transaction row created as pending verification, together with its
 * field visit, the assignment status change and an audit event, in one
 * database transaction. Nothing here approves, posts or changes a balance:
 * independent verification and ledger posting live in transaction.service.js.
 * A corrected submission links to the rejected original it replaces.
 */

export const ACKNOWLEDGMENT_NOTICE = "PENDING INDEPENDENT VERIFICATION — NOT AN APPROVED FINANCIAL RECEIPT";
const LEDGER_NOTICE = Object.freeze({ ledgerConnected: true, approvedAmountsAvailable: true, message: "Only independently approved collections are credited. Pending amounts do not change any balance." });

/* ------------------------------------------------------------ validation -- */

export const collectionSchema = z
  .object({
    clientSubmissionId: submissionId,
    customerId: z.uuid(),
    accountId: z.uuid(),
    assignmentId: z.uuid().nullable().optional(),
    type: z.string().min(1).max(40),
    amountPesewas: z.number().int("must be whole pesewas").positive("must be greater than zero").max(MAX_COLLECTION_PESEWAS, "exceeds the field collection limit of GHS 100,000.00"),
    method: z.enum(COLLECTION_METHODS),
    collectedAt: isoDateTime,
    notes: z.string().trim().max(500).default(""),
    queuedAt: isoDateTime.nullable().optional(),
    /** Set when this submission corrects a rejected collection that asked for a correction. */
    correctsTransactionId: z.uuid().nullable().optional(),
    /** Loan repayments only: the active loan being repaid. */
    loanId: z.uuid().nullable().optional(),
  })
  .strict();

export const collectionListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum(TRANSACTION_STATUSES).optional(),
    method: z.enum(COLLECTION_METHODS).optional(),
    type: z.enum(FIELD_COLLECTION_TYPES).optional(),
    collectorId: z.string().min(1).max(64).optional(),
    customerId: z.uuid().optional(),
    assignmentId: z.uuid().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    sort: z.enum(["newest", "oldest", "amount_desc", "amount_asc"]).default("newest"),
  })
  .strict();

export const dailySummarySchema = z.object({ date: z.iso.date().optional(), collectorId: z.string().min(1).max(64).optional() }).strict();

/* ------------------------------------------------------------ projection -- */

const staffColumns = {
  id: bankTransaction.id,
  reference: bankTransaction.reference,
  customerId: bankTransaction.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  accountId: bankTransaction.accountId,
  accountNumber: bankAccount.accountNumber,
  accountType: bankAccount.type,
  type: bankTransaction.type,
  direction: bankTransaction.direction,
  amountPesewas: bankTransaction.amountPesewas,
  currency: bankTransaction.currency,
  channel: bankTransaction.channel,
  collectionMethod: bankTransaction.collectionMethod,
  collectedAt: bankTransaction.collectedAt,
  submittedAt: bankTransaction.submittedAt,
  status: bankTransaction.status,
  collectorId: bankTransaction.collectorId,
  collectorName: userName(bankTransaction.collectorId),
  assignmentId: bankTransaction.assignmentId,
  assignmentReference: sql`(select reference from field_assignment a where a.id = ${bankTransaction.assignmentId})`.mapWith(String),
  visitId: bankTransaction.visitId,
  visitReference: sql`(select reference from field_visit v where v.id = ${bankTransaction.visitId})`.mapWith(String),
  notes: bankTransaction.notes,
  clientSubmissionId: bankTransaction.clientSubmissionId,
  reviewedAt: bankTransaction.reviewedAt,
  reviewReason: bankTransaction.reviewReason,
  correctionRequested: bankTransaction.correctionRequested,
  correctionInstructions: bankTransaction.correctionInstructions,
  correctsReference: sql`(select reference from bank_transaction o where o.id = ${bankTransaction.correctsTransactionId})`.mapWith(String),
  correctedByReference: sql`(select reference from bank_transaction c where c.corrects_transaction_id = ${bankTransaction.id})`.mapWith(String),
  receiptId: sql`(select id from financial_receipt r where r.transaction_id = ${bankTransaction.id})`.mapWith(String),
  receiptReference: sql`(select reference from financial_receipt r where r.transaction_id = ${bankTransaction.id})`.mapWith(String),
  loanId: bankTransaction.loanId,
  loanReference: sql`(select reference from loan l where l.id = ${bankTransaction.loanId})`.mapWith(String),
};

/** Full account numbers never leave the server in collection views. */
const present = ({ accountNumber, ...row }) => ({ ...row, accountNumberMasked: maskTail(accountNumber), ...LEDGER_NOTICE });

const collectionScope = (actor) => (isStaff(actor) ? undefined : actor.role === "collector" ? eq(bankTransaction.collectorId, actor.id) : sql`false`);

const base = (columns = staffColumns) =>
  db
    .select(columns)
    .from(bankTransaction)
    .innerJoin(customer, eq(customer.id, bankTransaction.customerId))
    .innerJoin(bankAccount, eq(bankAccount.id, bankTransaction.accountId));

const SORTS = {
  newest: [desc(bankTransaction.submittedAt), desc(bankTransaction.id)],
  oldest: [asc(bankTransaction.submittedAt), asc(bankTransaction.id)],
  amount_desc: [desc(bankTransaction.amountPesewas), desc(bankTransaction.submittedAt)],
  amount_asc: [asc(bankTransaction.amountPesewas), desc(bankTransaction.submittedAt)],
};

function listFilters(query, scope, actor) {
  const filters = [scope, inArray(bankTransaction.type, FIELD_COLLECTION_TYPES), eq(bankTransaction.channel, "field")];
  if (query.status) filters.push(eq(bankTransaction.status, query.status));
  if (query.method) filters.push(eq(bankTransaction.collectionMethod, query.method));
  if (query.type) filters.push(eq(bankTransaction.type, query.type));
  if (query.collectorId && actor && isStaff(actor)) filters.push(eq(bankTransaction.collectorId, query.collectorId));
  if (query.customerId) filters.push(eq(bankTransaction.customerId, query.customerId));
  if (query.assignmentId) filters.push(eq(bankTransaction.assignmentId, query.assignmentId));
  if (query.from) filters.push(sql`${accraDate(bankTransaction.submittedAt)} >= ${query.from}`);
  if (query.to) filters.push(sql`${accraDate(bankTransaction.submittedAt)} <= ${query.to}`);
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(bankTransaction.reference, pattern), ilike(customer.fullName, pattern), ilike(customer.reference, pattern)));
  }
  return and(...filters.filter(Boolean));
}

async function pagedCollections(query, where, columns, scope) {
  const [rows, [totals], statusCounts] = await Promise.all([
    base(columns).where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db
      .select({ total: count(), amount: sum(bankTransaction.amountPesewas).mapWith(Number) })
      .from(bankTransaction)
      .innerJoin(customer, eq(customer.id, bankTransaction.customerId))
      .where(where),
    db.select({ status: bankTransaction.status, total: count() }).from(bankTransaction).where(and(scope, inArray(bankTransaction.type, FIELD_COLLECTION_TYPES))).groupBy(bankTransaction.status),
  ]);
  return {
    collections: rows.map(present),
    total: totals.total,
    /** Sum of submitted amounts matching the filters: not approved money. */
    submittedPesewas: totals.amount ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
  };
}

export const listCollections = (query, actor) => pagedCollections(query, listFilters(query, collectionScope(actor), actor), staffColumns, collectionScope(actor));

async function findCollection(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound("collection");
  const [row] = await base()
    .where(and(eq(bankTransaction.id, id), collectionScope(actor)))
    .limit(1);
  if (!row) throw notFound("collection");
  return present(row);
}

export async function getCollection(id, actor) {
  const collection = await findCollection(id, actor);
  const events = actor.role === "administrator" ? await listEntityEvents("bank_transaction", id) : undefined;
  return { collection, ...(events ? { events } : {}) };
}

const TYPE_LABELS = { field_collection: "Field collection", deposit: "Deposit", loan_repayment: "Loan repayment" };
const METHOD_LABELS = { cash: "Cash", mobile_money: "Mobile money" };
const STATUS_LABELS = { pending_verification: "Pending verification", approved: "Approved", rejected: "Rejected", reversed: "Reversed" };

/** A submission acknowledgment, never a receipt: no receipt reference is issued in this phase. */
export async function getAcknowledgment(id, actor) {
  const c = await findCollection(id, actor);
  return {
    acknowledgment: {
      kind: "submission_acknowledgment",
      notice: ACKNOWLEDGMENT_NOTICE,
      transactionReference: c.reference,
      customerName: c.customerName,
      customerReference: c.customerReference,
      accountNumberMasked: c.accountNumberMasked,
      collectorName: c.collectorName,
      type: c.type,
      typeLabel: TYPE_LABELS[c.type] ?? c.type,
      method: c.collectionMethod,
      methodLabel: METHOD_LABELS[c.collectionMethod] ?? "—",
      amountPesewas: c.amountPesewas,
      currency: c.currency,
      collectedAt: c.collectedAt,
      submittedAt: c.submittedAt,
      status: c.status,
      statusLabel: STATUS_LABELS[c.status],
      assignmentReference: c.assignmentReference,
      loanReference: c.loanReference,
      generatedAt: new Date().toISOString(),
      timeZone: REPORTING_TIME_ZONE,
    },
  };
}

/* ------------------------------------------------------------ submission -- */

const formatGhs = (pesewas) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Submits one collection as a pending transaction. The Collector is always
 * the session user. Idempotent per (Collector, clientSubmissionId): the same
 * payload returns the original transaction and reference, a different payload
 * is refused, and concurrent identical requests are serialized by an advisory
 * lock and the unique constraint, so exactly one transaction is created.
 */
export async function submitCollection(input, context) {
  const { actor } = context;
  const { clientSubmissionId, queuedAt } = input;
  const payload = {
    customerId: input.customerId,
    accountId: input.accountId,
    assignmentId: input.assignmentId ?? null,
    type: input.type,
    amountPesewas: input.amountPesewas,
    method: input.method,
    collectedAt: new Date(input.collectedAt).toISOString(),
    notes: input.notes,
    ...(input.correctsTransactionId ? { correctsTransactionId: input.correctsTransactionId } : {}),
    ...(input.loanId ? { loanId: input.loanId } : {}),
  };
  const repayment = payload.type === "loan_repayment";
  const fp = fingerprint(payload);
  const offline = Boolean(queuedAt);

  const replay = async (executor) => {
    const [existing] = await executor
      .select({ id: bankTransaction.id, fp: bankTransaction.requestFingerprint })
      .from(bankTransaction)
      .where(and(eq(bankTransaction.initiatedBy, actor.id), eq(bankTransaction.clientSubmissionId, clientSubmissionId)))
      .limit(1);
    if (!existing) return null;
    if (existing.fp !== fp) throw conflict("IDEMPOTENCY_CONFLICT", "This submission identifier was already used for a different collection. Start a new collection.");
    return { id: existing.id, duplicate: true };
  };

  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      await lockSubmission(tx, `collection:${actor.id}:${clientSubmissionId}`);
      const previous = await replay(tx);
      if (previous) return previous;

      const fields = {};
      checkFieldTime(fields, "collectedAt", payload.collectedAt, "collection time");
      if (!FIELD_COLLECTION_TYPES.includes(payload.type)) fields.type = "Choose field collection, deposit or loan repayment.";
      else if (repayment && !payload.loanId) fields.loanId = "Select the loan being repaid.";
      else if (!repayment && payload.loanId) fields.loanId = "Only loan repayments refer to a loan.";
      if (Object.keys(fields).length) throw invalid(fields);

      const [owner] = await tx
        .select({ id: customer.id, status: customer.status, kycStatus: customerKyc.status, assignedCollectorId: customer.assignedCollectorId })
        .from(customer)
        .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
        .where(eq(customer.id, payload.customerId))
        .for("share", { of: customer })
        .limit(1);
      if (!owner || owner.assignedCollectorId !== actor.id) throw notFound("customer");
      if (repayment) {
        // External cash repaying an existing loan: the deposit account is not credited or debited.
        if (owner.status === "archived") throw conflict("CUSTOMER_NOT_ELIGIBLE", "Repayments cannot be recorded for archived customers.");
      } else if (owner.status !== "active" || owner.kycStatus !== "verified") {
        throw conflict("CUSTOMER_NOT_ELIGIBLE", "Collections can only be recorded for active customers with verified KYC.");
      }
      const [account] = await tx.select({ customerId: bankAccount.customerId, status: bankAccount.status }).from(bankAccount).where(eq(bankAccount.id, payload.accountId)).for("share").limit(1);
      if (!account || account.customerId !== payload.customerId) throw invalid({ accountId: "Select one of this customer's accounts." });
      if (!repayment && account.status !== "active") throw conflict("ACCOUNT_NOT_ELIGIBLE", `This account is ${account.status}; collections can only be recorded on active accounts.`);
      let repaidLoan = null;
      if (repayment) {
        // Locks the loan so concurrent submissions see each other's pending amounts.
        [repaidLoan] = await tx.select().from(loan).where(eq(loan.id, payload.loanId)).for("update").limit(1);
        if (!repaidLoan || repaidLoan.customerId !== payload.customerId) throw notFound("loan");
        if (repaidLoan.accountId !== payload.accountId) throw invalid({ accountId: "Use the loan's designated account." });
        if (repaidLoan.status !== "active") throw conflict("LOAN_NOT_ELIGIBLE", "Repayments can only be recorded for active loans.");
        const { rows } = await tx.execute(sql`
          select
            (select coalesce(sum(total_pesewas), 0) from loan_installment where loan_id = ${repaidLoan.id})
            - (select coalesce(sum(principal_pesewas + interest_pesewas), 0) from loan_repayment_allocation where loan_id = ${repaidLoan.id}) as outstanding,
            (select coalesce(sum(amount_pesewas), 0) from bank_transaction where loan_id = ${repaidLoan.id} and type = 'loan_repayment' and status = 'pending_verification') as pending`);
        const collectable = Number(rows[0].outstanding) - Number(rows[0].pending);
        if (payload.amountPesewas > collectable) {
          throw invalid({ amountPesewas: `exceeds the amount still collectable on this loan (${formatGhs(Math.max(0, collectable))}, after repayments awaiting verification)` });
        }
      }

      if (payload.correctsTransactionId) {
        const [original] = await tx
          .select()
          .from(bankTransaction)
          .where(and(eq(bankTransaction.id, payload.correctsTransactionId), eq(bankTransaction.collectorId, actor.id)))
          .for("update")
          .limit(1);
        if (!original) throw notFound("collection");
        if (original.status !== "rejected" || !original.correctionRequested) throw conflict("CORRECTION_NOT_ALLOWED", "Only rejected collections with a correction request can be corrected.");
        const [existing] = await tx.select({ reference: bankTransaction.reference }).from(bankTransaction).where(eq(bankTransaction.correctsTransactionId, original.id)).limit(1);
        if (existing) throw conflict("CORRECTION_EXISTS", `Collection ${original.reference} was already corrected by ${existing.reference}.`);
        if (original.customerId !== payload.customerId) throw invalid({ customerId: "A correction must be for the same customer." });
        if (original.type !== payload.type || (original.loanId ?? null) !== (payload.loanId ?? null)) throw invalid({ type: "A correction must keep the original collection type and loan." });
        if ((original.assignmentId ?? null) !== payload.assignmentId) throw invalid({ assignmentId: "A correction must be recorded against the original field visit." });
      }

      let assignment = null;
      if (payload.assignmentId) {
        [assignment] = await tx
          .select()
          .from(fieldAssignment)
          .where(and(eq(fieldAssignment.id, payload.assignmentId), eq(fieldAssignment.collectorId, actor.id)))
          .for("update")
          .limit(1);
        if (!assignment) throw notFound("field assignment");
        if (assignment.customerId !== payload.customerId) throw invalid({ assignmentId: "This assignment is for a different customer." });
        await assertWorkable(tx, assignment, actor);
        const accepted = PURPOSE_COLLECTION_TYPES[assignment.purpose];
        if (!accepted.length) throw invalid({ assignmentId: "Follow-up visits do not take collections. Record the visit outcome instead." });
        if (!accepted.includes(payload.type)) throw invalid({ type: `This visit is for a ${assignment.purpose === "loan_repayment" ? "loan repayment" : "deposit collection"}; choose the matching collection type.` });
        if (assignment.accountId && assignment.accountId !== payload.accountId) throw invalid({ accountId: "This visit is for a different account of the customer." });
      }

      const [visit] = await tx
        .insert(fieldVisit)
        .values({
          assignmentId: payload.assignmentId,
          collectorId: actor.id,
          customerId: payload.customerId,
          purpose: assignment?.purpose ?? (repayment ? "loan_repayment" : "deposit_collection"),
          outcome: "collection_received",
          visitedAt: new Date(payload.collectedAt),
          notes: payload.notes,
        })
        .returning({ id: fieldVisit.id });
      const [created] = await tx
        .insert(bankTransaction)
        .values({
          customerId: payload.customerId,
          accountId: payload.accountId,
          type: payload.type,
          direction: "credit",
          amountPesewas: payload.amountPesewas,
          channel: "field",
          collectionMethod: payload.method,
          collectedAt: new Date(payload.collectedAt),
          initiatedBy: actor.id,
          collectorId: actor.id,
          assignmentId: payload.assignmentId,
          visitId: visit.id,
          notes: payload.notes,
          clientSubmissionId,
          requestFingerprint: fp,
          correctsTransactionId: payload.correctsTransactionId ?? null,
          loanId: payload.loanId ?? null,
        })
        .returning({ id: bankTransaction.id, reference: bankTransaction.reference });
      if (assignment) {
        await tx
          .update(fieldAssignment)
          .set({ status: "submitted", submittedAt: new Date(), startedAt: assignment.startedAt ?? new Date() })
          .where(eq(fieldAssignment.id, assignment.id));
      }
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: payload.correctsTransactionId ? "collection.correct" : "collection.submit",
        entityType: "bank_transaction",
        entityId: created.id,
        metadata: {
          reference: created.reference,
          customerId: payload.customerId,
          accountId: payload.accountId,
          assignmentId: payload.assignmentId,
          type: payload.type,
          method: payload.method,
          amountPesewas: payload.amountPesewas,
          status: "pending_verification",
          correctsTransactionId: payload.correctsTransactionId ?? null,
          loanId: payload.loanId ?? null,
          loanReference: repaidLoan?.reference ?? null,
          offline,
          queuedAt: queuedAt ?? null,
        },
      });
      return { id: created.id, duplicate: false };
    });
  } catch (error) {
    // A second correction of the same original (unique index) is refused, never a server error.
    if (pgErrorCode(error) === "23505" && (error.constraint ?? error.cause?.constraint) === "bank_transaction_corrects_uq") {
      throw conflict("CORRECTION_EXISTS", "This collection was already corrected.");
    }
    // A concurrent identical request that slipped past the lock: answer with the original.
    if (pgErrorCode(error) === "23505") {
      const previous = await replay(db);
      if (previous) outcome = previous;
      else throw error;
    } else {
      // Refused eligibility or scope checks are audited (the change itself rolled back).
      if (error instanceof AppError && [404, 409].includes(error.status) && error.code !== "IDEMPOTENCY_CONFLICT") {
        await recordBankingEvent(db, {
          ...ctxOf(context),
          action: "collection.submit",
          entityType: "customer",
          entityId: payload.customerId,
          result: "denied",
          metadata: { reason: error.code, offline, assignmentId: payload.assignmentId },
        });
      }
      throw error;
    }
  }

  const collection = await findCollection(outcome.id, actor);
  // A replay never notifies again.
  if (outcome.duplicate) return { collection, duplicate: true, notifications: { email: "duplicate", sms: "not_sent" } };
  const [owner] = await db.select().from(customer).where(eq(customer.id, collection.customerId)).limit(1);
  if (collection.type === "loan_repayment") {
    const notifications = await notifyCustomer(owner, {
      template: "loanNotice",
      data: { event: "repayment_submitted", loanReference: collection.loanReference, reference: collection.reference, amount: formatGhs(collection.amountPesewas) },
      sms: `NKB: ${formatGhs(collection.amountPesewas)} repayment on loan ${collection.loanReference} recorded, ref ${collection.reference}. Pending verification; your loan balance is unchanged until approved.`,
      key: `loan-repayment-submitted/${collection.id}`,
      entity: { type: "transaction", id: collection.id },
    });
    return { collection, duplicate: false, notifications };
  }
  const notifications = await notifyCustomer(owner, {
    template: "collectionSubmitted",
    data: { reference: collection.reference, amount: formatGhs(collection.amountPesewas), maskedAccount: collection.accountNumberMasked, collectedAt: formatAccraTime(new Date(collection.collectedAt)) },
    sms: `NKB: ${formatGhs(collection.amountPesewas)} collection recorded for account ending ${collection.accountNumberMasked.slice(-4)}, ref ${collection.reference}. Pending verification; not yet credited.`,
    key: `collection-submitted/${collection.id}`,
    entity: { type: "transaction", id: collection.id },
  });
  return { collection, duplicate: false, notifications };
}

/* ------------------------------------------------------- daily summaries -- */

/**
 * Daily collection summary for one Africa/Accra business date. Collectors
 * see their own; staff may choose a Collector or see the whole institution.
 * Submitted amounts are not approved money (approval arrives in Phase 9C).
 */
export async function dailySummary(query, actor) {
  const date = query.date ?? accraToday();
  const collectorId = actor.role === "collector" ? actor.id : query.collectorId;
  const byCollector = (column) => (collectorId ? eq(column, collectorId) : undefined);
  const onDay = (column) => sql`${accraDate(column)} = ${date}`;

  const txWhere = and(byCollector(bankTransaction.collectorId), onDay(bankTransaction.submittedAt), inArray(bankTransaction.type, FIELD_COLLECTION_TYPES));
  const [[assigned], [visits], [txTotals], collections, visitRows] = await Promise.all([
    db
      .select({ total: count() })
      .from(fieldAssignment)
      .where(and(byCollector(fieldAssignment.collectorId), eq(fieldAssignment.scheduledFor, date), sql`${fieldAssignment.status} <> 'cancelled'`)),
    db
      .select({
        total: count(),
        unsuccessful: sql`count(*) filter (where ${fieldVisit.outcome} in ('customer_unavailable', 'no_collection', 'unable_to_complete'))`.mapWith(Number),
        followUps: sql`count(*) filter (where ${fieldVisit.outcome} = 'follow_up_required')`.mapWith(Number),
      })
      .from(fieldVisit)
      .where(and(byCollector(fieldVisit.collectorId), onDay(fieldVisit.recordedAt))),
    db
      .select({
        total: count(),
        submitted: sql`coalesce(sum(${bankTransaction.amountPesewas}), 0)::bigint`.mapWith(Number),
        pendingCount: sql`count(*) filter (where ${bankTransaction.status} = 'pending_verification')`.mapWith(Number),
        pending: sql`coalesce(sum(${bankTransaction.amountPesewas}) filter (where ${bankTransaction.status} = 'pending_verification'), 0)::bigint`.mapWith(Number),
        approvedCount: sql`count(*) filter (where ${bankTransaction.status} in ('approved', 'reversed'))`.mapWith(Number),
        approved: sql`coalesce(sum(${bankTransaction.amountPesewas}) filter (where ${bankTransaction.status} in ('approved', 'reversed')), 0)::bigint`.mapWith(Number),
        rejectedCount: sql`count(*) filter (where ${bankTransaction.status} = 'rejected')`.mapWith(Number),
        cash: sql`coalesce(sum(${bankTransaction.amountPesewas}) filter (where ${bankTransaction.collectionMethod} = 'cash'), 0)::bigint`.mapWith(Number),
        mobileMoney: sql`coalesce(sum(${bankTransaction.amountPesewas}) filter (where ${bankTransaction.collectionMethod} = 'mobile_money'), 0)::bigint`.mapWith(Number),
      })
      .from(bankTransaction)
      .where(txWhere),
    base().where(and(txWhere, collectionScope(actor))).orderBy(asc(bankTransaction.submittedAt)).limit(500),
    db
      .select({
        id: fieldVisit.id,
        reference: fieldVisit.reference,
        customerReference: customer.reference,
        customerName: customer.fullName,
        outcome: fieldVisit.outcome,
        visitedAt: fieldVisit.visitedAt,
        recordedAt: fieldVisit.recordedAt,
        assignmentReference: sql`(select reference from field_assignment a where a.id = ${fieldVisit.assignmentId})`.mapWith(String),
        collectorName: userName(fieldVisit.collectorId),
      })
      .from(fieldVisit)
      .innerJoin(customer, eq(customer.id, fieldVisit.customerId))
      .where(and(byCollector(fieldVisit.collectorId), onDay(fieldVisit.recordedAt)))
      .orderBy(asc(fieldVisit.recordedAt))
      .limit(500),
  ]);
  return {
    date,
    timeZone: REPORTING_TIME_ZONE,
    collectorId: collectorId ?? null,
    generatedAt: new Date().toISOString(),
    assignedVisits: assigned.total,
    recordedVisits: visits.total,
    unsuccessfulVisits: visits.unsuccessful,
    followUpVisits: visits.followUps,
    submittedCollections: txTotals.total,
    submittedPesewas: txTotals.submitted,
    pendingCollections: txTotals.pendingCount,
    pendingPesewas: txTotals.pending,
    byMethod: { cash: txTotals.cash, mobile_money: txTotals.mobileMoney },
    /** Of this day's submissions, the amount independently approved so far (reversed ones included: they were approved). */
    approvedPesewas: txTotals.approved,
    approvedCollections: txTotals.approvedCount,
    rejectedCollections: txTotals.rejectedCount,
    ...LEDGER_NOTICE,
    collections: collections.map(present),
    visits: visitRows,
  };
}

/** Institution-wide operational counts for the Administrator and Bank Officer dashboards. */
export async function operationsSummary() {
  const today = accraToday();
  const financialPromise = financialSummary();
  const loansPromise = loanPortfolioSummary();
  const { rows } = await db.execute(sql`
    select
      (select count(*)::int from customer) as customers_total,
      (select count(*)::int from customer where status = 'active') as customers_active,
      (select count(*)::int from customer where status = 'pending_kyc') as customers_pending_kyc,
      (select count(*)::int from bank_account) as accounts_total,
      (select count(*)::int from bank_account where status = 'active') as accounts_active,
      (select count(*)::int from "user" where role = 'collector' and status = 'active') as collectors_active,
      (select count(*)::int from "user" where role = 'collector') as collectors_total,
      (select count(*)::int from field_assignment) as assignments_total,
      (select count(*)::int from field_assignment where status in ('assigned', 'in_progress')) as assignments_open,
      (select count(*)::int from field_assignment where status in ('assigned', 'in_progress') and scheduled_for < ${today}::date) as assignments_overdue,
      (select count(*)::int from field_assignment where status = 'submitted') as assignments_awaiting_review,
      (select count(*)::int from field_assignment where status = 'completed') as assignments_completed,
      (select count(*)::int from field_assignment where scheduled_for = ${today}::date and status <> 'cancelled') as assignments_today,
      (select count(*)::int from field_visit) as visits_total,
      (select count(*)::int from field_visit where (recorded_at at time zone 'Africa/Accra')::date = ${today}::date) as visits_today,
      (select count(*)::int from bank_transaction where status = 'pending_verification' and type in ('field_collection', 'deposit', 'loan_repayment')) as pending_count,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where status = 'pending_verification' and type in ('field_collection', 'deposit', 'loan_repayment')) as pending_pesewas,
      (select count(*)::int from bank_transaction where type in ('field_collection', 'deposit', 'loan_repayment')) as submitted_count,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where type in ('field_collection', 'deposit', 'loan_repayment')) as submitted_pesewas,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where type in ('field_collection', 'deposit', 'loan_repayment') and (submitted_at at time zone 'Africa/Accra')::date = ${today}::date) as submitted_today_pesewas,
      (select count(*)::int from bank_transaction where type in ('field_collection', 'deposit', 'loan_repayment') and (submitted_at at time zone 'Africa/Accra')::date = ${today}::date) as submitted_today_count`);
  const r = rows[0];
  const n = (v) => Number(v ?? 0);
  return {
    date: today,
    timeZone: REPORTING_TIME_ZONE,
    generatedAt: new Date().toISOString(),
    customers: { total: n(r.customers_total), active: n(r.customers_active), pendingKyc: n(r.customers_pending_kyc) },
    accounts: { total: n(r.accounts_total), active: n(r.accounts_active) },
    collectors: { total: n(r.collectors_total), active: n(r.collectors_active) },
    assignments: {
      total: n(r.assignments_total),
      open: n(r.assignments_open),
      overdue: n(r.assignments_overdue),
      awaitingReview: n(r.assignments_awaiting_review),
      completed: n(r.assignments_completed),
      today: n(r.assignments_today),
    },
    visits: { total: n(r.visits_total), today: n(r.visits_today) },
    collections: {
      pendingCount: n(r.pending_count),
      pendingPesewas: n(r.pending_pesewas),
      submittedCount: n(r.submitted_count),
      submittedPesewas: n(r.submitted_pesewas),
      submittedTodayCount: n(r.submitted_today_count),
      submittedTodayPesewas: n(r.submitted_today_pesewas),
    },
    financial: await financialPromise,
    ...LEDGER_NOTICE,
    loans: await loansPromise,
  };
}

/* --------------------------------------------------------- self-service -- */

const customerColumns = {
  id: bankTransaction.id,
  reference: bankTransaction.reference,
  accountId: bankTransaction.accountId,
  accountNumber: bankAccount.accountNumber,
  accountType: bankAccount.type,
  type: bankTransaction.type,
  amountPesewas: bankTransaction.amountPesewas,
  currency: bankTransaction.currency,
  collectionMethod: bankTransaction.collectionMethod,
  collectedAt: bankTransaction.collectedAt,
  submittedAt: bankTransaction.submittedAt,
  status: bankTransaction.status,
  collectorName: userName(bankTransaction.collectorId),
  decidedAt: bankTransaction.reviewedAt,
  receiptId: staffColumns.receiptId,
  receiptReference: staffColumns.receiptReference,
};

/** The signed-in Customer's own submitted collections (linked record only). */
export function listOwnCollections(customerId, query) {
  const scope = eq(bankTransaction.customerId, customerId);
  return pagedCollections(query, listFilters({ ...query, collectorId: undefined }, scope, null), customerColumns, scope);
}


/**
 * Phase 10 navigation badges: a few role-scoped counts in one query, so the
 * sidebar never derives figures in the browser. Officers count only review
 * work assigned to them or still unassigned; Collectors count only their own
 * field work; Customers get nothing beyond their unread notifications.
 */
export async function navigationSummary(actor) {
  const me = actor.id;
  const open = (assigneeColumn) => (actor.role === "bank_officer" ? sql`and (${sql.raw(assigneeColumn)} is null or ${sql.raw(assigneeColumn)} = ${me})` : sql``);
  const unreadPromise = unreadCount(me);
  let counts = {};
  if (actor.role === "administrator" || actor.role === "bank_officer") {
    const { rows } = await db.execute(sql`
      select
        (select count(*)::int from bank_transaction where status = 'pending_verification' ${open("assigned_reviewer_id")}) as pending_verifications,
        (select count(*)::int from loan where status in ('pending_review', 'pending_disbursement') ${open("assigned_reviewer_id")}) as pending_loans,
        (select count(*)::int from reconciliation_batch where status in ('submitted', 'under_review') ${open("assigned_reviewer_id")}) as awaiting_reconciliation,
        (select count(*)::int from operational_exception where status <> 'resolved' ${actor.role === "bank_officer" ? sql`and assigned_to = ${me}` : sql``}) as open_exceptions`);
    const r = rows[0];
    counts = {
      pendingVerifications: Number(r.pending_verifications),
      pendingLoans: Number(r.pending_loans),
      awaitingReconciliation: Number(r.awaiting_reconciliation),
      openExceptions: Number(r.open_exceptions),
    };
  } else if (actor.role === "collector") {
    const { rows } = await db.execute(sql`
      select
        (select count(*)::int from field_assignment where collector_id = ${me} and status in ('assigned', 'in_progress')) as open_assignments,
        (select count(*)::int from bank_transaction where collector_id = ${me} and status = 'pending_verification') as pending_collections`);
    counts = { openAssignments: Number(rows[0].open_assignments), pendingCollections: Number(rows[0].pending_collections) };
  }
  return { generatedAt: new Date().toISOString(), unreadNotifications: await unreadPromise, ...counts };
}
