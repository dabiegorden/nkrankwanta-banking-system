import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, ilike, isNull, or, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { COLLECTION_TYPES, LOAN_TRANSACTION_TYPES, maskTail, MAX_COLLECTION_PESEWAS, pgErrorCode, REPORTING_TIME_ZONE, TRANSACTION_STATUSES, TRANSACTION_TYPES } from "../libs/banking-rules.js";
import { user } from "../models/auth.schema.js";
import { bankAccount, bankTransaction, customer, customerKyc, fieldAssignment, fieldVisit, financialReceipt, ledgerJournal, ledgerPosting, loan } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { deliverIntents, recordIntents } from "./banking-notification.service.js";
import { accraDate, conflict, ctxOf, escapeLike, isStaff, notFound, userName } from "./field-operations.service.js";
import { accountBalance, journalOf, TYPE_LABELS } from "./ledger.service.js";
import { reversalFollowUp } from "./exception.service.js";
import { applyLoanApproval, loanReviewContext, planLoanApproval, revertDisbursementRequest } from "./loan.service.js";

/**
 * Phase 9C independent verification of canonical bank_transaction rows.
 * Bank Officers claim (or are assigned by an Administrator) and approve or
 * reject; Administrators request reversals but never decide. An approval
 * runs in one database transaction: decision, balanced journal, receipt,
 * assignment/visit closure, audit events and notification intents commit
 * together or not at all. Database triggers re-check every invariant.
 */

const STATUS_TEXT = { pending_verification: "pending verification", approved: "approved", rejected: "rejected", reversed: "reversed" };
const formatGhs = (pesewas) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isCollection = (t) => COLLECTION_TYPES.includes(t.type);
const isLoan = (t) => LOAN_TRANSACTION_TYPES.includes(t.type);
/** Collections and loan repayments receive a final receipt and close their field visit. */
const issuesReceipt = (t) => isCollection(t) || t.type === "loan_repayment";

/* ------------------------------------------------------------ validation -- */

const reasonText = z.string().trim().min(10, "must be at least 10 characters").max(500);

export const transactionListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum(TRANSACTION_STATUSES).optional(),
    type: z.enum(TRANSACTION_TYPES).optional(),
    /** Review queue: mine (assigned to me), unassigned, or all. */
    queue: z.enum(["all", "mine", "unassigned"]).default("all"),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    sort: z.enum(["newest", "oldest", "amount_desc", "amount_asc"]).default("newest"),
  })
  .strict();

export const assignReviewerSchema = z.object({ reviewerId: z.string().min(1).max(64), reason: z.string().trim().max(200).optional() }).strict();
export const approveSchema = z.object({ confirm: z.literal(true, "Confirm the approval explicitly."), notes: z.string().trim().max(500).default("") }).strict();
export const rejectSchema = z
  .object({ reason: reasonText, requestCorrection: z.boolean().default(false), instructions: z.string().trim().max(500).optional() })
  .strict()
  .refine((v) => !v.requestCorrection || (v.instructions?.length ?? 0) >= 10, { path: ["instructions"], message: "Give the Collector correction instructions (at least 10 characters)." });
export const reversalSchema = z.object({ reason: reasonText }).strict();
export const verifyReferenceSchema = z.object({ reference: z.string().trim().toUpperCase().regex(/^TXN-\d{8}$/, "Enter a reference such as TXN-00000012.") }).strict();

/* ------------------------------------------------------------ projection -- */

const t = bankTransaction;
const linked = (where, column = "reference") => sql`(select x.${sql.raw(column)} from bank_transaction x where ${where} order by x.submitted_at desc limit 1)`;

const staffColumns = {
  id: t.id,
  reference: t.reference,
  customerId: t.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  customerStatus: customer.status,
  accountId: t.accountId,
  accountNumber: bankAccount.accountNumber,
  accountType: bankAccount.type,
  accountStatus: bankAccount.status,
  type: t.type,
  direction: t.direction,
  amountPesewas: t.amountPesewas,
  currency: t.currency,
  channel: t.channel,
  collectionMethod: t.collectionMethod,
  collectedAt: t.collectedAt,
  submittedAt: t.submittedAt,
  status: t.status,
  initiatedBy: t.initiatedBy,
  initiatedByName: userName(t.initiatedBy),
  collectorId: t.collectorId,
  collectorName: userName(t.collectorId),
  assignmentId: t.assignmentId,
  assignmentReference: sql`(select reference from field_assignment a where a.id = ${t.assignmentId})`.mapWith(String),
  visitReference: sql`(select reference from field_visit v where v.id = ${t.visitId})`.mapWith(String),
  notes: t.notes,
  assignedReviewerId: t.assignedReviewerId,
  assignedReviewerName: userName(t.assignedReviewerId),
  assignedReviewerAt: t.assignedReviewerAt,
  reviewedBy: t.reviewedBy,
  reviewedByName: userName(t.reviewedBy),
  reviewedAt: t.reviewedAt,
  reviewReason: t.reviewReason,
  correctionRequested: t.correctionRequested,
  correctionInstructions: t.correctionInstructions,
  correctsTransactionId: t.correctsTransactionId,
  correctsReference: linked(sql`x.id = ${t.correctsTransactionId}`).mapWith(String),
  correctedById: linked(sql`x.corrects_transaction_id = ${t.id}`, "id").mapWith(String),
  correctedByReference: linked(sql`x.corrects_transaction_id = ${t.id}`).mapWith(String),
  reversesTransactionId: t.reversesTransactionId,
  reversesReference: linked(sql`x.id = ${t.reversesTransactionId}`).mapWith(String),
  reversalId: linked(sql`x.reverses_transaction_id = ${t.id}`, "id").mapWith(String),
  reversalReference: linked(sql`x.reverses_transaction_id = ${t.id}`).mapWith(String),
  reversalStatus: linked(sql`x.reverses_transaction_id = ${t.id}`, "status").mapWith(String),
  receiptId: sql`(select id from financial_receipt r where r.transaction_id = ${t.id})`.mapWith(String),
  receiptReference: sql`(select reference from financial_receipt r where r.transaction_id = ${t.id})`.mapWith(String),
  loanId: t.loanId,
  loanReference: sql`(select reference from loan l where l.id = ${t.loanId})`.mapWith(String),
};

const present = ({ accountNumber, ...row }) => ({ ...row, accountNumberMasked: maskTail(accountNumber), typeLabel: TYPE_LABELS[row.type] ?? row.type, ledgerConnected: true });

/** Staff see every transaction; Collectors their own collections (and corrections). */
const scopeOf = (actor) => (isStaff(actor) ? undefined : actor.role === "collector" ? eq(t.collectorId, actor.id) : sql`false`);

const base = (columns = staffColumns) =>
  db.select(columns).from(t).innerJoin(customer, eq(customer.id, t.customerId)).innerJoin(bankAccount, eq(bankAccount.id, t.accountId));

const SORTS = {
  newest: [desc(t.submittedAt), desc(t.id)],
  oldest: [asc(t.submittedAt), asc(t.id)],
  amount_desc: [desc(t.amountPesewas), desc(t.submittedAt)],
  amount_asc: [asc(t.amountPesewas), desc(t.submittedAt)],
};

function filtersOf(query, scope, actor) {
  const filters = [scope];
  if (query.status) filters.push(eq(t.status, query.status));
  if (query.type) filters.push(eq(t.type, query.type));
  if (query.queue === "mine") filters.push(eq(t.assignedReviewerId, actor.id));
  if (query.queue === "unassigned") filters.push(isNull(t.assignedReviewerId));
  if (query.from) filters.push(sql`${accraDate(t.submittedAt)} >= ${query.from}`);
  if (query.to) filters.push(sql`${accraDate(t.submittedAt)} <= ${query.to}`);
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(t.reference, pattern), ilike(customer.fullName, pattern), ilike(customer.reference, pattern)));
  }
  return and(...filters.filter(Boolean));
}

export async function listTransactions(query, actor) {
  const scope = scopeOf(actor);
  const where = filtersOf(query, scope, actor);
  const [rows, [totals], statusCounts, [queue]] = await Promise.all([
    base().where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count(), amount: sum(t.amountPesewas).mapWith(Number) }).from(t).innerJoin(customer, eq(customer.id, t.customerId)).where(where),
    db.select({ status: t.status, total: count() }).from(t).where(scope).groupBy(t.status),
    db
      .select({
        mine: sql`count(*) filter (where ${t.assignedReviewerId} = ${actor.id})`.mapWith(Number),
        unassigned: sql`count(*) filter (where ${t.assignedReviewerId} is null)`.mapWith(Number),
      })
      .from(t)
      .where(and(scope, eq(t.status, "pending_verification"))),
  ]);
  return {
    transactions: rows.map(present),
    total: totals.total,
    amountPesewas: totals.amount ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
    pendingQueue: queue,
  };
}

async function findTransaction(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound("transaction");
  const [row] = await base().where(and(eq(t.id, id), scopeOf(actor))).limit(1);
  if (!row) throw notFound("transaction");
  return present(row);
}

/** Current validation results shown to the reviewer; the decision re-checks them inside its transaction. */
async function validationOf(row, actor) {
  const checks = [
    { id: "pending", label: "Awaiting a decision", ok: row.status === "pending_verification" },
    { id: "maker_checker", label: "You did not submit this transaction", ok: row.initiatedBy !== actor.id },
    { id: "reviewer", label: "Review is unassigned or assigned to you", ok: !row.assignedReviewerId || row.assignedReviewerId === actor.id },
  ];
  if (isCollection(row)) {
    const [kyc] = await db.select({ status: customerKyc.status }).from(customerKyc).where(eq(customerKyc.customerId, row.customerId)).limit(1);
    checks.push(
      { id: "customer_active", label: "Customer is active", ok: row.customerStatus === "active" },
      { id: "kyc_verified", label: "Customer KYC is verified", ok: kyc?.status === "verified" },
      { id: "account_active", label: "Account is active", ok: row.accountStatus === "active" },
      { id: "amount", label: "Amount is within the field collection limit", ok: row.amountPesewas > 0 && row.amountPesewas <= MAX_COLLECTION_PESEWAS },
    );
  } else if (isLoan(row)) {
    checks.push(...(await loanReviewContext(row)).checks);
  } else if (row.type === "reversal") {
    const balance = await accountBalance(db, row.accountId);
    checks.push(
      { id: "account_open", label: "Account is not closed", ok: row.accountStatus !== "closed" },
      { id: "balance", label: "Ledger balance covers the full reversal", ok: balance >= row.amountPesewas },
    );
  }
  return checks;
}

export async function getTransaction(id, actor) {
  const transaction = await findTransaction(id, actor);
  if (!isStaff(actor)) return { transaction };
  const [events, journal, validation, loanContext] = await Promise.all([
    listEntityEvents("bank_transaction", id, 30),
    journalOf(id),
    validationOf(transaction, actor),
    isLoan(transaction) ? loanReviewContext(transaction) : Promise.resolve(null),
  ]);
  return { transaction, events, journal, validation, ...(loanContext ? { loan: loanContext.loan } : {}) };
}

/* ------------------------------------------------------- review workflow -- */

const lockTransaction = async (tx, id) => {
  const [row] = await tx.select().from(t).where(eq(t.id, id)).for("update").limit(1);
  if (!row) throw notFound("transaction");
  return row;
};

/** Revalidates the reviewer inside the transaction: active Bank Officer with 2FA, not the maker, holding the review. */
async function assertReviewer(tx, row, actor) {
  const [me] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, actor.id)).for("share").limit(1);
  if (me?.role !== "bank_officer" || me.status !== "active" || me.twoFactorEnabled !== true) {
    throw new AppError(403, "REVIEWER_NOT_ELIGIBLE", "Only an active Bank Officer with two-factor authentication can verify transactions.");
  }
  if (row.initiatedBy === actor.id) throw new AppError(403, "SELF_APPROVAL_FORBIDDEN", "A transaction must be verified by someone other than the person who submitted it.");
  if (row.assignedReviewerId && row.assignedReviewerId !== actor.id) {
    throw conflict("REVIEW_ASSIGNED_ELSEWHERE", "This review is assigned to another Bank Officer. Ask an Administrator to reassign it.");
  }
}

const notPending = (row) => conflict("ALREADY_DECIDED", `This transaction is already ${STATUS_TEXT[row.status]}.`);

/** Refused decisions are audited (no financial change was made). */
async function auditDenied(context, action, id, error) {
  if (error instanceof AppError && [403, 409].includes(error.status)) {
    await recordBankingEvent(db, { ...ctxOf(context), action, entityType: "bank_transaction", entityId: id, result: "denied", metadata: { reason: error.code } }).catch(() => {});
  }
}

export async function claimReview(id, context) {
  const { actor } = context;
  await findTransaction(id, actor);
  try {
    await db.transaction(async (tx) => {
      const row = await lockTransaction(tx, id);
      if (row.status !== "pending_verification") throw notPending(row);
      await assertReviewer(tx, row, actor);
      if (row.assignedReviewerId === actor.id) return;
      await tx.update(t).set({ assignedReviewerId: actor.id, assignedReviewerAt: new Date(), assignedReviewerBy: actor.id }).where(eq(t.id, id));
      await recordBankingEvent(tx, { ...ctxOf(context), action: "review.claim", entityType: "bank_transaction", entityId: id, metadata: { reference: row.reference } });
    });
  } catch (error) {
    await auditDenied(context, "review.claim", id, error);
    throw error;
  }
  return { transaction: await findTransaction(id, actor) };
}

/** Administrator assigns (or reassigns) an eligible Bank Officer who is not the maker. */
export async function assignReviewer(id, { reviewerId, reason }, context) {
  const { actor } = context;
  await findTransaction(id, actor);
  await db.transaction(async (tx) => {
    const row = await lockTransaction(tx, id);
    if (row.status !== "pending_verification") throw notPending(row);
    const [officer] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, reviewerId)).for("share").limit(1);
    if (officer?.role !== "bank_officer" || officer.status !== "active" || officer.twoFactorEnabled !== true) {
      throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { reviewerId: "Choose an active Bank Officer with two-factor authentication." });
    }
    if (reviewerId === row.initiatedBy) throw conflict("MAKER_CANNOT_REVIEW", "The person who submitted a transaction cannot review it.");
    if (row.assignedReviewerId === reviewerId) return;
    await tx.update(t).set({ assignedReviewerId: reviewerId, assignedReviewerAt: new Date(), assignedReviewerBy: actor.id }).where(eq(t.id, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "review.assign",
      entityType: "bank_transaction",
      entityId: id,
      metadata: { reference: row.reference, reviewerId, previousReviewerId: row.assignedReviewerId, reason },
    });
  });
  return { transaction: await findTransaction(id, actor) };
}

/** Customer and collector notices for a decision, recorded as intents inside the transaction. */
async function decisionIntents(tx, row, event, extra = {}) {
  const [owner] = await tx.select({ accountNumber: bankAccount.accountNumber }).from(bankAccount).where(eq(bankAccount.id, row.accountId)).limit(1);
  const maskedAccount = maskTail(owner.accountNumber);
  const amount = formatGhs(row.amountPesewas);
  const intents = [];
  const customerEvent = event === "correction" ? "rejected" : event;
  if (isLoan(row)) {
    const loanEvent = row.type === "loan_disbursement" ? (customerEvent === "approved" ? "disbursed" : null) : `repayment_${customerEvent}`;
    const loanReference = extra.loanReference;
    const loanNotice = (ev, sms) => ({
      eventKey: `loan-${ev}/customer/${row.id}`,
      transactionId: row.id,
      recipient: "customer",
      template: "loanNotice",
      payload: { recipientId: row.customerId, data: { event: ev, loanReference, reference: row.reference, amount, maskedAccount, receiptReference: extra.receiptReference ?? null, firstDueDate: extra.firstDueDate ?? null }, sms },
    });
    if (loanEvent === "disbursed") intents.push(loanNotice("disbursed", `NKB: loan ${loanReference} of ${amount} was disbursed to account ending ${maskedAccount.slice(-4)}. First instalment due ${extra.firstDueDate}.`));
    if (loanEvent === "repayment_approved") intents.push(loanNotice("repayment_approved", `NKB: loan repayment ${row.reference} (${amount}) on ${loanReference} was approved. Receipt ${extra.receiptReference}.`));
    if (loanEvent === "repayment_rejected") intents.push(loanNotice("repayment_rejected", `NKB: loan repayment ${row.reference} (${amount}) could not be verified and did not reduce your loan. Contact the bank and quote the reference.`));
    if (extra.loanCompleted) intents.push({ ...loanNotice("completed", `NKB: loan ${loanReference} is fully repaid. Thank you.`), eventKey: `loan-completed/customer/${row.loanId}` });
  } else intents.push({
    eventKey: `transaction-${customerEvent}/customer/${row.id}`,
    transactionId: row.id,
    recipient: "customer",
    template: "transactionDecision",
    payload: {
      recipientId: row.customerId,
      data: { event: customerEvent, reference: extra.originalReference ?? row.reference, amount, maskedAccount, receiptReference: extra.receiptReference ?? null },
      sms: {
        approved: `NKB: ${amount} collection ${row.reference} approved and credited to account ending ${maskedAccount.slice(-4)}. Receipt ${extra.receiptReference}.`,
        rejected: `NKB: collection ${row.reference} (${amount}) could not be verified and was not credited. Contact the bank and quote the reference.`,
        reversed: `NKB: collection ${extra.originalReference} (${amount}) on account ending ${maskedAccount.slice(-4)} was reversed by the bank.`,
      }[customerEvent],
    },
  });
  if (row.collectorId && event !== "reversed") {
    intents.push({
      eventKey: `collection-${event}/collector/${row.id}`,
      transactionId: row.id,
      recipient: "collector",
      template: "collectionDecision",
      payload: { recipientId: row.collectorId, data: { event, reference: row.reference, amount, reason: extra.reason ?? null, instructions: extra.instructions ?? null } },
    });
  }
  await recordIntents(tx, intents);
  return intents.map((i) => i.eventKey);
}

/**
 * Independent approval. Idempotent: a repeated request by the approving
 * officer (for example after an uncertain commit) returns the original
 * outcome without another journal or receipt.
 */
export async function approveTransaction(id, { notes }, context) {
  const { actor } = context;
  const correlationId = context.requestId ?? randomUUID();
  await findTransaction(id, actor);
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const row = await lockTransaction(tx, id);
      if (["approved", "reversed"].includes(row.status) && row.reviewedBy === actor.id) return { duplicate: true, eventKeys: [] };
      if (row.status !== "pending_verification") throw notPending(row);
      await assertReviewer(tx, row, actor);
      const reversal = row.type === "reversal";
      const [account] = await tx.select({ status: bankAccount.status, customerId: bankAccount.customerId }).from(bankAccount).where(eq(bankAccount.id, row.accountId)).for("update").limit(1);
      let original = null;
      let loanPlan = null;
      if (isLoan(row)) {
        loanPlan = await planLoanApproval(tx, row);
      } else if (reversal) {
        if (account.status === "closed") throw conflict("ACCOUNT_NOT_ELIGIBLE", "The account is closed; the reversal cannot be posted.");
        original = await lockTransaction(tx, row.reversesTransactionId);
        if (original.status !== "approved") throw conflict("REVERSAL_NOT_ELIGIBLE", `The original transaction is ${STATUS_TEXT[original.status]}; only approved transactions are reversed.`);
        if ((await accountBalance(tx, row.accountId)) < row.amountPesewas) {
          throw conflict("INSUFFICIENT_BALANCE", "The account's ledger balance does not cover this full reversal. Overdrafts are not supported; escalate to the bank.");
        }
      } else {
        if (!isCollection(row)) throw conflict("UNSUPPORTED_TRANSACTION", "This transaction type is not verified in this phase.");
        const [owner] = await tx
          .select({ status: customer.status, kycStatus: customerKyc.status })
          .from(customer)
          .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
          .where(eq(customer.id, row.customerId))
          .for("share", { of: customer })
          .limit(1);
        if (owner?.status !== "active" || owner.kycStatus !== "verified") throw conflict("CUSTOMER_NOT_ELIGIBLE", "The customer must be active with verified KYC. Reject the collection or resolve the customer record first.");
        if (account.status !== "active" || account.customerId !== row.customerId) throw conflict("ACCOUNT_NOT_ELIGIBLE", `The account is ${account.status}; only active accounts are credited.`);
        if (row.amountPesewas <= 0 || row.amountPesewas > MAX_COLLECTION_PESEWAS) throw conflict("AMOUNT_NOT_ELIGIBLE", "The amount is outside the permitted collection range.");
      }

      const now = new Date();
      const decided = await tx
        .update(t)
        .set({
          status: "approved",
          reviewedBy: actor.id,
          reviewedAt: now,
          reviewReason: notes || null,
          assignedReviewerId: actor.id,
          assignedReviewerAt: row.assignedReviewerAt ?? now,
          assignedReviewerBy: row.assignedReviewerBy ?? actor.id,
        })
        .where(and(eq(t.id, id), eq(t.status, "pending_verification")))
        .returning({ id: t.id });
      if (!decided.length) throw notPending(row);

      const kind = reversal ? "reversal" : loanPlan ? row.type : "collection";
      const [journal] = await tx.insert(ledgerJournal).values({ transactionId: id, kind, approvedBy: actor.id, correlationId, postedAt: now }).returning();
      const deposits = { ledgerAccount: "customer_deposits", bankAccountId: row.accountId };
      const clearing = { ledgerAccount: "field_cash_clearing", bankAccountId: null };
      const line = { journalId: journal.id, transactionId: id, amountPesewas: row.amountPesewas, postedAt: journal.postedAt };
      await tx.insert(ledgerPosting).values(
        loanPlan
          ? loanPlan.postings.map((p) => ({ ...line, ...p }))
          : [
              { ...line, ...(reversal ? deposits : clearing), direction: "debit" },
              { ...line, ...(reversal ? clearing : deposits), direction: "credit" },
            ],
      );

      const audit = (action, entityType, entityId, metadata) => recordBankingEvent(tx, { actor, correlationId, action, entityType, entityId, metadata });
      await audit("transaction.approve", "bank_transaction", id, { reference: row.reference, type: row.type, amountPesewas: row.amountPesewas, notes: notes || null });
      await audit("ledger.post", "ledger_journal", journal.id, { reference: journal.reference, transactionId: id, amountPesewas: row.amountPesewas, kind: journal.kind });

      let receipt = null;
      let eventKeys;
      if (reversal) {
        await tx.update(t).set({ status: "reversed" }).where(eq(t.id, original.id));
        await audit("reversal.approve", "bank_transaction", original.id, { reference: original.reference, reversalReference: row.reference, journal: journal.reference });
        // Phase 9E: a reversal after a completed reconciliation opens a follow-up exception (the result is not rewritten).
        await reversalFollowUp(tx, original, row, actor, correlationId);
        eventKeys = await decisionIntents(tx, row, "reversed", { originalReference: original.reference });
      } else {
        const loanEffects = loanPlan ? await applyLoanApproval(tx, row, loanPlan, { actor, now, correlationId }) : {};
        if (issuesReceipt(row)) {
          [receipt] = await tx
            .insert(financialReceipt)
            .values({ transactionId: id, journalId: journal.id, customerId: row.customerId, accountId: row.accountId, amountPesewas: row.amountPesewas, approvedBy: actor.id, approvedAt: now })
            .returning();
          await audit("receipt.issue", "financial_receipt", receipt.id, { reference: receipt.reference, transactionId: id });
          const reviewed = { reviewedBy: actor.id, reviewedAt: now, reviewDecision: "completed", reviewNotes: `Collection ${row.reference} independently approved.` };
          if (row.assignmentId) {
            const [assignment] = await tx.select({ status: fieldAssignment.status }).from(fieldAssignment).where(eq(fieldAssignment.id, row.assignmentId)).for("update").limit(1);
            if (assignment?.status === "submitted") await tx.update(fieldAssignment).set({ ...reviewed, status: "completed" }).where(eq(fieldAssignment.id, row.assignmentId));
          }
          if (row.visitId) await tx.update(fieldVisit).set(reviewed).where(eq(fieldVisit.id, row.visitId));
        }
        eventKeys = await decisionIntents(tx, row, "approved", {
          receiptReference: receipt?.reference,
          loanReference: loanPlan?.loan.reference,
          loanCompleted: loanPlan?.completes === true,
          firstDueDate: loanEffects.firstDueDate,
        });
      }
      return { duplicate: false, eventKeys };
    });
  } catch (error) {
    await auditDenied(context, "transaction.approve", id, error);
    throw error;
  }
  // Provider delivery happens only after commit and never undoes the approval.
  const notifications = outcome.duplicate ? { duplicate: true } : await deliverIntents(outcome.eventKeys);
  return { ...(await getTransaction(id, actor)), duplicate: outcome.duplicate, notifications };
}

/** Independent rejection: no postings, the original record is preserved, a correction may be requested. */
export async function rejectTransaction(id, { reason, requestCorrection, instructions }, context) {
  const { actor } = context;
  await findTransaction(id, actor);
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const row = await lockTransaction(tx, id);
      if (row.status === "rejected" && row.reviewedBy === actor.id) return { duplicate: true, eventKeys: [] };
      if (row.status !== "pending_verification") throw notPending(row);
      await assertReviewer(tx, row, actor);
      const correction = requestCorrection && issuesReceipt(row);
      if (requestCorrection && !correction) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { requestCorrection: "Corrections apply to field collections and loan repayments only." });
      const now = new Date();
      await tx
        .update(t)
        .set({
          status: "rejected",
          reviewedBy: actor.id,
          reviewedAt: now,
          reviewReason: reason,
          correctionRequested: correction,
          correctionInstructions: correction ? instructions : null,
          assignedReviewerId: actor.id,
          assignedReviewerAt: row.assignedReviewerAt ?? now,
          assignedReviewerBy: row.assignedReviewerBy ?? actor.id,
        })
        .where(and(eq(t.id, id), eq(t.status, "pending_verification")));
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "transaction.reject",
        entityType: "bank_transaction",
        entityId: id,
        metadata: { reference: row.reference, type: row.type, reason, correctionRequested: correction },
      });
      if (row.type === "loan_disbursement") await revertDisbursementRequest(tx, row, { actor, correlationId: context.requestId, reason });
      if (row.type === "reversal" || row.type === "loan_disbursement") return { duplicate: false, eventKeys: [] };
      // The visit returns to the Collector for follow-up; it is never completed by a rejection.
      const returned = { reviewedBy: actor.id, reviewedAt: now, reviewDecision: "returned", reviewNotes: `Collection ${row.reference} rejected: ${reason}`.slice(0, 500) };
      if (row.assignmentId) {
        const [assignment] = await tx.select({ status: fieldAssignment.status }).from(fieldAssignment).where(eq(fieldAssignment.id, row.assignmentId)).for("update").limit(1);
        if (assignment?.status === "submitted") await tx.update(fieldAssignment).set({ ...returned, status: "in_progress" }).where(eq(fieldAssignment.id, row.assignmentId));
      }
      if (row.visitId) await tx.update(fieldVisit).set(returned).where(eq(fieldVisit.id, row.visitId));
      const [linkedLoan] = row.loanId ? await tx.select({ reference: loan.reference }).from(loan).where(eq(loan.id, row.loanId)).limit(1) : [];
      const eventKeys = await decisionIntents(tx, row, correction ? "correction" : "rejected", { reason, instructions: correction ? instructions : null, loanReference: linkedLoan?.reference });
      return { duplicate: false, eventKeys };
    });
  } catch (error) {
    await auditDenied(context, "transaction.reject", id, error);
    throw error;
  }
  const notifications = outcome.duplicate ? { duplicate: true } : await deliverIntents(outcome.eventKeys);
  return { ...(await getTransaction(id, actor)), duplicate: outcome.duplicate, notifications };
}

/**
 * Administrator reversal request: a separate pending, full-amount reversal
 * transaction that needs independent Bank Officer approval. One open
 * reversal per original (unique index); a repeat by the same requester
 * returns the existing request.
 */
export async function requestReversal(id, { reason }, context) {
  const { actor } = context;
  await findTransaction(id, actor);
  let reversalId;
  let duplicate = false;
  try {
    reversalId = await db.transaction(async (tx) => {
      const original = await lockTransaction(tx, id);
      const [open] = await tx
        .select({ id: t.id, initiatedBy: t.initiatedBy })
        .from(t)
        .where(and(eq(t.reversesTransactionId, id), sql`${t.status} in ('pending_verification', 'approved')`))
        .limit(1);
      if (open) {
        if (open.initiatedBy === actor.id) {
          duplicate = true;
          return open.id;
        }
        throw conflict("REVERSAL_EXISTS", "A reversal for this transaction is already pending or approved.");
      }
      if (!isCollection(original)) throw conflict("REVERSAL_NOT_SUPPORTED", "Only approved field collections and deposits can be reversed. Loan disbursements and repayments cannot be reversed in this phase.");
      if (original.status !== "approved") throw conflict("REVERSAL_NOT_ELIGIBLE", `This transaction is ${STATUS_TEXT[original.status]}; only approved transactions can be reversed.`);
      if ((await accountBalance(tx, original.accountId)) < original.amountPesewas) {
        throw conflict("INSUFFICIENT_BALANCE", "The account's ledger balance does not cover a full reversal. Overdrafts are not supported; escalate to the bank.");
      }
      const [created] = await tx
        .insert(t)
        .values({
          customerId: original.customerId,
          accountId: original.accountId,
          type: "reversal",
          direction: "debit",
          amountPesewas: original.amountPesewas,
          channel: "branch",
          initiatedBy: actor.id,
          notes: reason,
          reversesTransactionId: id,
        })
        .returning({ id: t.id, reference: t.reference });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "reversal.request", entityType: "bank_transaction", entityId: id, metadata: { reference: original.reference, reversalReference: created.reference, reason } });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "reversal.create", entityType: "bank_transaction", entityId: created.id, metadata: { reference: created.reference, reverses: original.reference, amountPesewas: original.amountPesewas } });
      return created.id;
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw conflict("REVERSAL_EXISTS", "A reversal for this transaction is already pending or approved.");
    await auditDenied(context, "reversal.request", id, error);
    throw error;
  }
  return { transaction: await findTransaction(reversalId, actor), duplicate };
}

/* ----------------------------------------------------- financial totals -- */

/** Ledger and verification figures for the operations dashboards. */
export async function financialSummary() {
  const { rows } = await db.execute(sql`
    select
      (select count(*)::int from bank_transaction where status = 'approved' and type in ('field_collection', 'deposit')) as approved_count,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where status in ('approved', 'reversed') and type in ('field_collection', 'deposit')) as approved_pesewas,
      (select count(*)::int from bank_transaction where status = 'rejected') as rejected_count,
      (select count(*)::int from bank_transaction where status = 'reversed') as reversed_count,
      (select coalesce(sum(case when direction = 'credit' then amount_pesewas else -amount_pesewas end), 0)::bigint from ledger_posting where ledger_account = 'customer_deposits') as deposits_pesewas,
      (select count(*)::int from bank_transaction where status = 'pending_verification' and assigned_reviewer_id is null) as unassigned_reviews,
      (select count(*)::int from bank_transaction where status = 'pending_verification' and type = 'reversal') as pending_reversals,
      (select count(*)::int from financial_receipt) as receipts_count`);
  const r = rows[0];
  const n = (v) => Number(v ?? 0);
  return {
    approvedCount: n(r.approved_count),
    approvedPesewas: n(r.approved_pesewas),
    rejectedCount: n(r.rejected_count),
    reversedCount: n(r.reversed_count),
    customerDepositsPesewas: n(r.deposits_pesewas),
    unassignedReviews: n(r.unassigned_reviews),
    pendingReversals: n(r.pending_reversals),
    receiptsCount: n(r.receipts_count),
  };
}

/* --------------------------------------------------------- self-service -- */

const customerColumns = {
  id: t.id,
  reference: t.reference,
  accountId: t.accountId,
  accountNumber: bankAccount.accountNumber,
  type: t.type,
  direction: t.direction,
  amountPesewas: t.amountPesewas,
  currency: t.currency,
  collectionMethod: t.collectionMethod,
  collectedAt: t.collectedAt,
  submittedAt: t.submittedAt,
  status: t.status,
  decidedAt: t.reviewedAt,
  collectorName: userName(t.collectorId),
  reversesReference: staffColumns.reversesReference,
  reversalReference: staffColumns.reversalReference,
  reversedAt: linked(sql`x.reverses_transaction_id = ${t.id} and x.status = 'approved'`, "reviewed_at").mapWith((v) => (v ? new Date(v).toISOString() : null)),
  receiptId: staffColumns.receiptId,
  receiptReference: staffColumns.receiptReference,
  loanReference: staffColumns.loanReference,
};

/** Customers never see internal reasons, reviewer identities or audit data. */
const presentOwn = ({ accountNumber, ...row }) => ({ ...row, accountNumberMasked: maskTail(accountNumber), typeLabel: TYPE_LABELS[row.type] ?? row.type, receiptAvailable: Boolean(row.receiptId) });

export async function listOwnTransactions(customerId, query) {
  const scope = eq(t.customerId, customerId);
  const where = filtersOf({ ...query, queue: "all" }, scope, null);
  const [rows, [{ total }], statusCounts] = await Promise.all([
    base(customerColumns).where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(t).innerJoin(customer, eq(customer.id, t.customerId)).where(where),
    db.select({ status: t.status, total: count() }).from(t).where(scope).groupBy(t.status),
  ]);
  return { transactions: rows.map(presentOwn), total, page: query.page, pageSize: query.pageSize, counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])) };
}

/** Read-only reference lookup within the customer's own records; unknown and foreign references look the same. */
export async function verifyOwnReference(customerId, { reference }) {
  const [row] = await base(customerColumns)
    .where(and(eq(t.reference, reference), eq(t.customerId, customerId)))
    .limit(1);
  if (!row) throw new AppError(404, "NOT_FOUND", "No transaction with this reference was found for your accounts.");
  return { transaction: presentOwn(row), checkedAt: new Date().toISOString(), timeZone: REPORTING_TIME_ZONE };
}
