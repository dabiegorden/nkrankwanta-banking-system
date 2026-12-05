import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { accraToday, canTransitionBatch, discrepancySeverity, OPEN_BATCH_STATUSES, pgErrorCode, RECONCILIATION_STATUSES, REPORTING_TIME_ZONE, RESOLUTION_OUTCOMES } from "../libs/banking-rules.js";
import { user } from "../models/auth.schema.js";
import { exceptionNote, operationalException, reconciliationBatch, reconciliationBatchItem } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { deliverIntents, recordIntents } from "./banking-notification.service.js";
import { conflict, ctxOf, escapeLike, fingerprint, invalid, isStaff, lockSubmission, notFound, submissionId, userName } from "./field-operations.service.js";

/**
 * Phase 9E daily cash declarations and independent reconciliation.
 *
 * A Collector declares the physical cash collected on one Africa/Accra date;
 * the server fixes the batch membership (the Collector's own field cash
 * collections, explicit canonical transaction ids) and every total. A Bank
 * Officer, never the Collector, counts the cash and matches, flags, resolves
 * or escalates. Reconciliation is operational only: it never approves,
 * posts, edits or reverses a transaction and never changes a balance;
 * pending collections still go through /transactions/:id/approve.
 *
 * Calculation basis (integer pesewas). Each member is followed down its
 * correction chain to the latest submission ("effective" status and
 * amount), so a rejected original and its correction count once:
 *   expected   = all effective member amounts (cash physically collected)
 *   difference = declared - expected      (+ excess, - shortage)
 *   unexplained = counted + documented returned - expected
 * Approval is not proof of cash, and a rejection or reversal is not proof
 * that cash was returned: those need counted or documented evidence.
 */

const b = reconciliationBatch;
const DECLARATION_WINDOW_DAYS = 31;
const formatGhs = (pesewas) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS_TEXT = { submitted: "submitted", under_review: "under review", matched: "matched", discrepancy: "flagged with a discrepancy", escalated: "escalated", resolved: "resolved" };
const addDays = (isoDate, days) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const n = (v) => Number(v ?? 0);

/* ------------------------------------------------------------ validation -- */

const pesewas = z.number().int("must be whole pesewas").min(0).max(100_000_000);
const notesText = (min) => z.string().trim().min(min, `must be at least ${min} characters`).max(1000);

export const reportingDateSchema = z.object({ date: z.iso.date().optional() }).strict();
export const declarationSchema = z
  .object({
    clientSubmissionId: submissionId,
    reportingDate: z.iso.date(),
    declaredPesewas: pesewas,
    transactionIds: z.array(z.uuid()).max(500),
    notes: z.string().trim().max(500).default(""),
    unsyncedCount: z.number().int().min(0).max(500).default(0),
    unsyncedExplanation: z.string().trim().max(500).optional(),
    confirm: z.literal(true, "Confirm the declared amount explicitly."),
  })
  .strict()
  .refine((v) => v.unsyncedCount === 0 || (v.unsyncedExplanation?.length ?? 0) >= 10, {
    path: ["unsyncedExplanation"],
    message: "Synchronize first, or explain the unsynchronized records (at least 10 characters).",
  });
export const batchListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum([...RECONCILIATION_STATUSES, "open"]).optional(),
    queue: z.enum(["all", "mine", "unassigned"]).default("all"),
    collectorId: z.string().min(1).max(64).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    sort: z.enum(["newest", "oldest", "date_desc", "declared_desc"]).default("newest"),
  })
  .strict();
export const batchAssignSchema = z.object({ reviewerId: z.string().min(1).max(64), reason: z.string().trim().max(200).optional() }).strict();
export const matchSchema = z.object({ countedPesewas: pesewas, notes: z.string().trim().max(1000).default(""), confirm: z.literal(true, "Confirm the cash count explicitly.") }).strict();
export const flagSchema = z.object({ countedPesewas: pesewas, reason: notesText(10) }).strict();
export const batchResolveSchema = z
  .object({ countedPesewas: pesewas, returnedPesewas: pesewas.default(0), outcome: z.enum(RESOLUTION_OUTCOMES).exclude(["not_an_issue"]), notes: notesText(20) })
  .strict();
export const batchEscalateSchema = z.object({ reason: notesText(10) }).strict();

/* ----------------------------------------------------------- eligibility -- */

/**
 * The Collector's own field cash collections for one collection date that
 * are not yet declared: superseded originals are skipped (their correction
 * carries the cash) and anything whose correction chain is already in a
 * batch is excluded, so one physical receipt is declared once.
 */
export async function eligibleCollections(executor, collectorId, date) {
  const { rows } = await executor.execute(sql`
    with recursive up as (
      select x.id as tx_id, x.id, x.corrects_transaction_id
      from bank_transaction x
      where x.collector_id = ${collectorId} and x.channel = 'field' and x.collection_method = 'cash'
        and x.type in ('field_collection', 'deposit', 'loan_repayment')
        and (x.collected_at at time zone ${REPORTING_TIME_ZONE})::date = ${date}
        and not exists (select 1 from bank_transaction c where c.corrects_transaction_id = x.id)
      union all
      select up.tx_id, p.id, p.corrects_transaction_id from up join bank_transaction p on p.id = up.corrects_transaction_id
    )
    select x.id, x.reference, x.type, x.status, x.amount_pesewas, x.collected_at, x.submitted_at, x.reviewed_at,
           up.id as cash_receipt_id, c.full_name as customer_name, c.reference as customer_reference,
           (select reference from bank_transaction o where o.id = x.corrects_transaction_id) as corrects_reference,
           (select reference from loan l where l.id = x.loan_id) as loan_reference
    from up
    join bank_transaction x on x.id = up.tx_id
    join customer c on c.id = x.customer_id
    where up.corrects_transaction_id is null
      and not exists (select 1 from reconciliation_batch_item i where i.cash_receipt_id = up.id or i.transaction_id = x.id)
    order by x.collected_at, x.id
    limit 501`);
  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    type: r.type,
    status: r.status,
    amountPesewas: n(r.amount_pesewas),
    collectedAt: new Date(r.collected_at).toISOString(),
    submittedAt: new Date(r.submitted_at).toISOString(),
    decidedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    cashReceiptId: r.cash_receipt_id,
    customerName: r.customer_name,
    customerReference: r.customer_reference,
    correctsReference: r.corrects_reference,
    loanReference: r.loan_reference,
  }));
}

const totalsOf = (rows) => {
  const sum = (status) => rows.filter((r) => r.status === status).reduce((s, r) => s + r.amountPesewas, 0);
  return {
    count: rows.length,
    recordedPesewas: rows.reduce((s, r) => s + r.amountPesewas, 0),
    approvedPesewas: sum("approved"),
    pendingPesewas: sum("pending_verification"),
    rejectedPesewas: sum("rejected"),
    reversedPesewas: sum("reversed"),
    pendingCount: rows.filter((r) => r.status === "pending_verification").length,
  };
};

const checkReportingDate = (date) => {
  const today = accraToday();
  if (date > today) throw invalid({ reportingDate: "The collection date cannot be in the future." });
  if (date < addDays(today, -DECLARATION_WINDOW_DAYS)) throw invalid({ reportingDate: `Declarations older than ${DECLARATION_WINDOW_DAYS} days are handled at the branch.` });
};

/** Collector's declaration workspace for one date: undeclared eligible cash, totals and existing batches. */
export async function declarationPreview({ date = accraToday() }, actor) {
  checkReportingDate(date);
  const [eligible, batches] = await Promise.all([
    eligibleCollections(db, actor.id, date),
    listBatches({ page: 1, pageSize: 20, queue: "all", sort: "newest", from: date, to: date }, actor),
  ]);
  return {
    date,
    timeZone: REPORTING_TIME_ZONE,
    generatedAt: new Date().toISOString(),
    eligible: eligible.slice(0, 500),
    totals: totalsOf(eligible),
    openBatch: batches.batches.find((x) => ["submitted", "under_review"].includes(x.status)) ?? null,
    batches: batches.batches,
    notice: "Only synchronized cash collections are listed. Device-only records are not included until they reach the bank.",
  };
}

/* ------------------------------------------------------------ projection -- */

const batchColumns = {
  id: b.id,
  reference: b.reference,
  collectorId: b.collectorId,
  collectorName: userName(b.collectorId),
  reportingDate: b.reportingDate,
  declaredPesewas: b.declaredPesewas,
  currency: b.currency,
  declarationNotes: b.declarationNotes,
  unsyncedReported: b.unsyncedReported,
  submittedAt: b.submittedAt,
  status: b.status,
  assignedReviewerId: b.assignedReviewerId,
  assignedReviewerName: userName(b.assignedReviewerId),
  assignedReviewerAt: b.assignedReviewerAt,
  countedPesewas: b.countedPesewas,
  returnedPesewas: b.returnedPesewas,
  reviewedBy: b.reviewedBy,
  reviewedByName: userName(b.reviewedBy),
  reviewedAt: b.reviewedAt,
  reviewDecision: b.reviewDecision,
  reviewNotes: b.reviewNotes,
  itemCount: sql`(select count(*) from reconciliation_batch_item i where i.batch_id = reconciliation_batch.id)`.mapWith(Number),
  recordedPesewas: sql`(select coalesce(sum(i.amount_pesewas), 0) from reconciliation_batch_item i where i.batch_id = reconciliation_batch.id)`.mapWith(Number),
  openExceptions: sql`(select count(*) from operational_exception e where e.batch_id = reconciliation_batch.id and e.status <> 'resolved')`.mapWith(Number),
};

/** Collectors never see internal review notes. */
const present = (row, actor) => {
  const out = { ...row, declaredDifferencePesewas: row.declaredPesewas - row.recordedPesewas };
  if (!isStaff(actor)) delete out.reviewNotes;
  return out;
};

const scopeOf = (actor) => (isStaff(actor) ? undefined : actor.role === "collector" ? eq(b.collectorId, actor.id) : sql`false`);

const SORTS = {
  newest: [desc(b.submittedAt), desc(b.id)],
  oldest: [asc(b.submittedAt), asc(b.id)],
  date_desc: [desc(b.reportingDate), desc(b.submittedAt)],
  declared_desc: [desc(b.declaredPesewas), desc(b.submittedAt)],
};

export async function listBatches(query, actor) {
  const scope = scopeOf(actor);
  const filters = [scope];
  if (query.status === "open") filters.push(inArray(b.status, OPEN_BATCH_STATUSES));
  else if (query.status) filters.push(eq(b.status, query.status));
  if (query.queue === "mine") filters.push(eq(b.assignedReviewerId, actor.id));
  if (query.queue === "unassigned") filters.push(isNull(b.assignedReviewerId));
  if (query.collectorId && isStaff(actor)) filters.push(eq(b.collectorId, query.collectorId));
  if (query.from) filters.push(sql`${b.reportingDate} >= ${query.from}`);
  if (query.to) filters.push(sql`${b.reportingDate} <= ${query.to}`);
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(b.reference, pattern), sql`${userName(b.collectorId)} ilike ${pattern}`));
  }
  const where = and(...filters.filter(Boolean));
  const [rows, [{ total }], statusCounts] = await Promise.all([
    db.select(batchColumns).from(b).where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(b).where(where),
    db.select({ status: b.status, total: count() }).from(b).where(scope).groupBy(b.status),
  ]);
  return {
    batches: rows.map((r) => present(r, actor)),
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
  };
}

/** Members with their correction chain resolved to the latest submission. */
async function membersOf(executor, batchId) {
  const { rows } = await executor.execute(sql`
    with recursive chain as (
      select i.transaction_id as member_id, x.id, 0 as depth
      from reconciliation_batch_item i join bank_transaction x on x.id = i.transaction_id
      where i.batch_id = ${batchId}
      union all
      select chain.member_id, c.id, chain.depth + 1 from chain join bank_transaction c on c.corrects_transaction_id = chain.id
    ),
    latest as (select distinct on (member_id) member_id, id from chain order by member_id, depth desc)
    select i.transaction_id, i.amount_pesewas, i.status_at_declaration, i.created_at as declared_at,
           x.reference, x.type, x.status, x.collected_at, x.submitted_at, x.reviewed_at, x.correction_requested,
           c.full_name as customer_name, c.reference as customer_reference,
           (select reference from loan l where l.id = x.loan_id) as loan_reference,
           e.id as effective_id, e.reference as effective_reference, e.status as effective_status, e.amount_pesewas as effective_amount,
           e.correction_requested as effective_correction_requested,
           (select r.reference from bank_transaction r where r.reverses_transaction_id = e.id and r.status = 'approved' limit 1) as reversal_reference
    from reconciliation_batch_item i
    join bank_transaction x on x.id = i.transaction_id
    join customer c on c.id = x.customer_id
    join latest on latest.member_id = i.transaction_id
    join bank_transaction e on e.id = latest.id
    where i.batch_id = ${batchId}
    order by x.collected_at, x.id`);
  return rows.map((r) => ({
    transactionId: r.transaction_id,
    reference: r.reference,
    type: r.type,
    customerName: r.customer_name,
    customerReference: r.customer_reference,
    loanReference: r.loan_reference,
    amountPesewas: n(r.amount_pesewas),
    statusAtDeclaration: r.status_at_declaration,
    currentStatus: r.status,
    collectedAt: new Date(r.collected_at).toISOString(),
    submittedAt: new Date(r.submitted_at).toISOString(),
    decidedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    declaredAt: new Date(r.declared_at).toISOString(),
    correctedByReference: r.effective_id === r.transaction_id ? null : r.effective_reference,
    effectiveStatus: r.effective_status,
    effectiveAmountPesewas: n(r.effective_amount),
    awaitingCorrection: r.effective_status === "rejected" && r.effective_correction_requested === true,
    reversalReference: r.reversal_reference,
  }));
}

/** Server-side reconciliation figures and detected issues (never trusted from the client). */
function calculate(batch, members) {
  const sum = (status) => members.filter((m) => m.effectiveStatus === status).reduce((s, m) => s + m.effectiveAmountPesewas, 0);
  const expectedPesewas = members.reduce((s, m) => s + m.effectiveAmountPesewas, 0);
  const figures = {
    recordedPesewas: members.reduce((s, m) => s + m.amountPesewas, 0),
    expectedPesewas,
    declaredPesewas: batch.declaredPesewas,
    approvedPesewas: sum("approved"),
    pendingPesewas: sum("pending_verification"),
    rejectedPesewas: sum("rejected"),
    reversedPesewas: sum("reversed"),
    countedPesewas: batch.countedPesewas,
    returnedPesewas: batch.returnedPesewas,
    differencePesewas: batch.declaredPesewas - expectedPesewas,
    unexplainedPesewas: (batch.countedPesewas ?? batch.declaredPesewas) + batch.returnedPesewas - expectedPesewas,
  };
  const findings = [];
  const add = (kind, detail, pesewasValue = null) => findings.push({ kind, detail, amountPesewas: pesewasValue });
  if (figures.differencePesewas < 0) add("cash_shortage", "Declared cash is less than the recorded collections.", -figures.differencePesewas);
  if (figures.differencePesewas > 0) add("cash_excess", "Declared cash is more than the recorded collections.", figures.differencePesewas);
  if (figures.pendingPesewas) add("pending_verification", "Some collections still await independent verification.", figures.pendingPesewas);
  if (figures.rejectedPesewas) add("rejected_unexplained", "Rejected collections need documented evidence of what happened to the cash.", figures.rejectedPesewas);
  if (members.some((m) => m.awaitingCorrection)) add("unresolved_correction", "A correction was requested and has not been submitted.");
  if (figures.reversedPesewas) add("reversal", "A collection was reversed after approval; a reversal does not prove cash was returned.", figures.reversedPesewas);
  if (members.some((m) => m.currentStatus !== m.statusAtDeclaration)) add("status_changed", "Some collections changed status after the declaration.");
  if (batch.unsyncedReported) add("unsynchronized", `${batch.unsyncedReported} device-only record(s) were reported unsynchronized at declaration.`);
  if (batch.countedPesewas != null && batch.countedPesewas !== batch.declaredPesewas) add("count_differs", "The counted cash differs from the declaration.", batch.countedPesewas - batch.declaredPesewas);
  const systemMatch = figures.pendingPesewas === 0 && figures.rejectedPesewas === 0 && figures.reversedPesewas === 0 && batch.declaredPesewas === figures.approvedPesewas;
  return { figures, findings, systemMatch };
}

async function linkedExceptions(batchId, actor) {
  const rows = await db
    .select({
      id: operationalException.id,
      reference: operationalException.reference,
      category: operationalException.category,
      severity: operationalException.severity,
      status: operationalException.status,
      title: operationalException.title,
      autoKey: operationalException.autoKey,
      discrepancyPesewas: operationalException.discrepancyPesewas,
      assignedToName: userName(operationalException.assignedTo),
      resolvedAt: operationalException.resolvedAt,
    })
    .from(operationalException)
    .where(eq(operationalException.batchId, batchId))
    .orderBy(asc(operationalException.createdAt));
  if (isStaff(actor)) return rows;
  // Collectors see only the reference, status and the feedback addressed to them.
  const notes = rows.length
    ? await db
        .select({ exceptionId: exceptionNote.exceptionId, kind: exceptionNote.kind, body: exceptionNote.body, authorName: userName(exceptionNote.authorId), createdAt: exceptionNote.createdAt })
        .from(exceptionNote)
        .where(and(inArray(exceptionNote.exceptionId, rows.map((r) => r.id)), eq(exceptionNote.visibility, "collector")))
        .orderBy(asc(exceptionNote.createdAt))
    : [];
  return rows.map((r) => ({ id: r.id, reference: r.reference, status: r.status, title: r.title, feedback: notes.filter((x) => x.exceptionId === r.id) }));
}

async function findBatch(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound("reconciliation batch");
  const [row] = await db.select(batchColumns).from(b).where(and(eq(b.id, id), scopeOf(actor))).limit(1);
  if (!row) throw notFound("reconciliation batch");
  return row;
}

/** Pre-decision checks shown to the reviewer; every action re-checks them inside its transaction. */
function checksOf(batch, calc, openExceptions, actor) {
  return [
    { id: "independent", label: "You are not the declaring Collector", ok: batch.collectorId !== actor.id },
    { id: "reviewer", label: "Review is unassigned or assigned to you", ok: !batch.assignedReviewerId || batch.assignedReviewerId === actor.id },
    { id: "decided", label: "Every collection is independently decided", ok: calc.figures.pendingPesewas === 0 },
    { id: "approved_only", label: "No rejected or reversed collections need explanation", ok: calc.figures.rejectedPesewas === 0 && calc.figures.reversedPesewas === 0 },
    { id: "declared_matches", label: "Declared cash equals approved collections", ok: batch.declaredPesewas === calc.figures.approvedPesewas },
    { id: "no_exceptions", label: "No unresolved exception is linked", ok: openExceptions === 0 },
  ];
}

export async function getBatch(id, actor) {
  const batch = await findBatch(id, actor);
  const [members, exceptions] = await Promise.all([membersOf(db, id), linkedExceptions(id, actor)]);
  const calc = calculate(batch, members);
  const result = { batch: present(batch, actor), members, ...calc, exceptions };
  if (!isStaff(actor)) return result;
  const events = await listEntityEvents("reconciliation_batch", id, 30);
  return { ...result, checks: checksOf(batch, calc, batch.openExceptions, actor), events };
}

/* ------------------------------------------------------------ declaration -- */

const batchNotice = (batch, event, extra = {}) => ({
  eventKey: `reconciliation-${event}/collector/${batch.id}${extra.suffix ?? ""}`,
  transactionId: null,
  recipient: "collector",
  template: "reconciliationNotice",
  payload: { recipientId: batch.collectorId, data: { event, reference: batch.reference, reportingDate: batch.reportingDate, declared: formatGhs(batch.declaredPesewas) } },
});

export async function submitDeclaration(input, context) {
  const { actor } = context;
  checkReportingDate(input.reportingDate);
  const ids = [...new Set(input.transactionIds)].sort();
  if (ids.length !== input.transactionIds.length) throw invalid({ transactionIds: "Each collection can be declared once." });
  const print = fingerprint({ d: input.reportingDate, a: input.declaredPesewas, ids, n: input.notes, u: input.unsyncedCount, e: input.unsyncedExplanation ?? "" });
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      await lockSubmission(tx, `reconciliation:${actor.id}:${input.clientSubmissionId}`);
      const [existing] = await tx.select({ id: b.id, requestFingerprint: b.requestFingerprint }).from(b).where(and(eq(b.collectorId, actor.id), eq(b.clientSubmissionId, input.clientSubmissionId))).limit(1);
      if (existing) {
        if (existing.requestFingerprint !== print) throw conflict("IDEMPOTENCY_CONFLICT", "This declaration key was already used for a different declaration.");
        return { id: existing.id, duplicate: true, eventKeys: [] };
      }
      await lockSubmission(tx, `reconciliation-date:${actor.id}:${input.reportingDate}`);
      const [open] = await tx.select({ reference: b.reference }).from(b).where(and(eq(b.collectorId, actor.id), eq(b.reportingDate, input.reportingDate), inArray(b.status, ["submitted", "under_review"]))).limit(1);
      if (open) throw conflict("DECLARATION_OPEN", `Declaration ${open.reference} for this date is still awaiting review.`);
      const eligible = await eligibleCollections(tx, actor.id, input.reportingDate);
      if (eligible.length > 500) throw conflict("DECLARATION_TOO_LARGE", "Too many collections for one declaration. Contact the branch.");
      const current = eligible.map((r) => r.id).sort();
      if (current.length !== ids.length || current.some((v, i) => v !== ids[i])) {
        throw conflict("DECLARATION_CHANGED", "Your collections for this date changed since you reviewed them. Review the declaration again.");
      }
      if (!ids.length && input.declaredPesewas === 0 && input.unsyncedCount === 0) throw conflict("NOTHING_TO_DECLARE", "There is no undeclared cash for this date.");

      const [batch] = await tx
        .insert(b)
        .values({
          collectorId: actor.id,
          reportingDate: input.reportingDate,
          declaredPesewas: input.declaredPesewas,
          declarationNotes: input.notes,
          unsyncedReported: input.unsyncedCount,
          clientSubmissionId: input.clientSubmissionId,
          requestFingerprint: print,
        })
        .returning();
      if (eligible.length) {
        await tx.insert(reconciliationBatchItem).values(
          eligible.map((r) => ({ batchId: batch.id, transactionId: r.id, cashReceiptId: r.cashReceiptId, amountPesewas: r.amountPesewas, statusAtDeclaration: r.status, collectionMethod: "cash" })),
        );
      }
      const totals = totalsOf(eligible);
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "reconciliation.declare",
        entityType: "reconciliation_batch",
        entityId: batch.id,
        metadata: { reference: batch.reference, reportingDate: input.reportingDate, declaredPesewas: input.declaredPesewas, recordedPesewas: totals.recordedPesewas, items: eligible.length, unsynced: input.unsyncedCount },
      });
      if (input.unsyncedCount > 0) {
        // Device-only records block a final reconciliation until synchronized and confirmed.
        const [exception] = await tx
          .insert(operationalException)
          .values({
            category: "failed_submission",
            severity: "medium",
            title: `Unsynchronized records at declaration ${batch.reference}`,
            description: `The Collector reported ${input.unsyncedCount} device-only record(s) when declaring cash for ${input.reportingDate}. Explanation: ${input.unsyncedExplanation}`,
            batchId: batch.id,
            reportedBy: actor.id,
            autoKey: `unsynced:${batch.id}`,
          })
          .returning({ id: operationalException.id, reference: operationalException.reference });
        await tx.insert(exceptionNote).values({ exceptionId: exception.id, authorId: actor.id, authorRole: actor.role, kind: "created", visibility: "collector", body: input.unsyncedExplanation });
        await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.create", entityType: "operational_exception", entityId: exception.id, metadata: { reference: exception.reference, category: "failed_submission", batch: batch.reference, automatic: true } });
      }
      const intents = [batchNotice(batch, "submitted")];
      await recordIntents(tx, intents);
      return { id: batch.id, duplicate: false, eventKeys: intents.map((i) => i.eventKey) };
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw conflict("DECLARATION_CONFLICT", "Another declaration for this date or these collections was submitted at the same time. Refresh and review again.");
    throw error;
  }
  const delivery = outcome.eventKeys.length ? await deliverIntents(outcome.eventKeys) : {};
  return { ...(await getBatch(outcome.id, actor)), duplicate: outcome.duplicate, delivery };
}

/* ------------------------------------------------------- review workflow -- */

const lockBatch = async (tx, id) => {
  const [row] = await tx.select().from(b).where(eq(b.id, id)).for("update").limit(1);
  if (!row) throw notFound("reconciliation batch");
  return row;
};

/** Active Bank Officer with 2FA who did not declare the batch. */
async function assertOfficer(tx, userId, batch, field = "reviewer") {
  const [me] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).for("share").limit(1);
  if (me?.role !== "bank_officer" || me.status !== "active" || me.twoFactorEnabled !== true) {
    if (field === "reviewerId") throw invalid({ reviewerId: "Choose an active Bank Officer with two-factor authentication." });
    throw new AppError(403, "REVIEWER_NOT_ELIGIBLE", "Only an active Bank Officer with two-factor authentication can reconcile cash declarations.");
  }
  if (batch.collectorId === userId) throw new AppError(403, "SELF_RECONCILIATION_FORBIDDEN", "A Collector's declaration must be reconciled by someone else.");
}

async function assertAssignedReviewer(tx, batch, actor) {
  await assertOfficer(tx, actor.id, batch);
  if (batch.assignedReviewerId !== actor.id) throw conflict("REVIEW_ASSIGNED_ELSEWHERE", "Claim this declaration (or ask an Administrator to assign it to you) before deciding.");
}

const transition = (batch, to) => {
  if (!canTransitionBatch(batch.status, to)) throw conflict("INVALID_TRANSITION", `This declaration is ${STATUS_TEXT[batch.status]}.`);
};

/** Refused review actions are audited (nothing was changed). */
async function guarded(context, action, id, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError && [403, 409].includes(error.status)) {
      await recordBankingEvent(db, { ...ctxOf(context), action, entityType: "reconciliation_batch", entityId: id, result: "denied", metadata: { reason: error.code } }).catch(() => {});
    }
    throw error;
  }
}

async function finish(id, actor, eventKeys = []) {
  const delivery = eventKeys.length ? await deliverIntents(eventKeys) : {};
  return { ...(await getBatch(id, actor)), delivery };
}

export async function claimBatch(id, context) {
  const { actor } = context;
  await findBatch(id, actor);
  await guarded(context, "reconciliation.claim", id, () =>
    db.transaction(async (tx) => {
      const batch = await lockBatch(tx, id);
      if (!OPEN_BATCH_STATUSES.includes(batch.status)) transition(batch, "under_review");
      await assertOfficer(tx, actor.id, batch);
      if (batch.assignedReviewerId === actor.id && batch.status !== "submitted") return;
      if (batch.assignedReviewerId && batch.assignedReviewerId !== actor.id) throw conflict("REVIEW_ASSIGNED_ELSEWHERE", "This declaration is assigned to another Bank Officer. Ask an Administrator to reassign it.");
      await tx
        .update(b)
        .set({ assignedReviewerId: actor.id, assignedReviewerAt: new Date(), assignedReviewerBy: actor.id, ...(batch.status === "submitted" ? { status: "under_review" } : {}) })
        .where(eq(b.id, id));
      await recordBankingEvent(tx, { ...ctxOf(context), action: "reconciliation.claim", entityType: "reconciliation_batch", entityId: id, metadata: { reference: batch.reference } });
    }),
  );
  return finish(id, actor);
}

/** Administrator assigns or reassigns an eligible Bank Officer (never the declaring Collector). */
export async function assignBatchReviewer(id, { reviewerId, reason }, context) {
  const { actor } = context;
  await findBatch(id, actor);
  const eventKeys = await db.transaction(async (tx) => {
    const batch = await lockBatch(tx, id);
    if (!OPEN_BATCH_STATUSES.includes(batch.status)) throw conflict("INVALID_TRANSITION", `This declaration is ${STATUS_TEXT[batch.status]}.`);
    await assertOfficer(tx, reviewerId, batch, "reviewerId");
    if (batch.assignedReviewerId === reviewerId) return [];
    await tx
      .update(b)
      .set({ assignedReviewerId: reviewerId, assignedReviewerAt: new Date(), assignedReviewerBy: actor.id, ...(batch.status === "submitted" ? { status: "under_review" } : {}) })
      .where(eq(b.id, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "reconciliation.assign",
      entityType: "reconciliation_batch",
      entityId: id,
      metadata: { reference: batch.reference, reviewerId, previousReviewerId: batch.assignedReviewerId, reason },
    });
    const intent = {
      eventKey: `reconciliation-assigned/staff/${id}/${reviewerId}/${Date.now()}`,
      transactionId: null,
      recipient: "staff",
      template: "reconciliationNotice",
      payload: { recipientId: reviewerId, data: { event: "assigned", reference: batch.reference, reportingDate: batch.reportingDate, declared: formatGhs(batch.declaredPesewas) } },
    };
    await recordIntents(tx, [intent]);
    return [intent.eventKey];
  });
  return finish(id, actor, eventKeys);
}

/** Exact match: every collection approved, declared = approved, counted cash = declared, nothing open. */
export async function matchBatch(id, { countedPesewas, notes }, context) {
  const { actor } = context;
  await findBatch(id, actor);
  const eventKeys = await guarded(context, "reconciliation.match", id, () =>
    db.transaction(async (tx) => {
      const batch = await lockBatch(tx, id);
      transition(batch, "matched");
      await assertAssignedReviewer(tx, batch, actor);
      const calc = calculate(batch, await membersOf(tx, id));
      const [{ open }] = await tx.select({ open: count() }).from(operationalException).where(and(eq(operationalException.batchId, id), sql`${operationalException.status} <> 'resolved'`));
      if (calc.figures.pendingPesewas) throw conflict("PENDING_TRANSACTIONS", "Some collections still await independent verification. Reconciliation never approves them.");
      if (calc.figures.rejectedPesewas || calc.figures.reversedPesewas) throw conflict("UNEXPLAINED_RECORDS", "Rejected or reversed collections need a documented explanation. Flag a discrepancy instead.");
      if (batch.declaredPesewas !== calc.figures.approvedPesewas) throw conflict("AMOUNTS_DIFFER", "The declared cash does not equal the approved collections. Flag a discrepancy instead.");
      if (countedPesewas !== batch.declaredPesewas) throw conflict("COUNT_DIFFERS", "The counted cash does not equal the declaration. Flag a discrepancy instead.");
      if (open) throw conflict("OPEN_EXCEPTIONS", "Resolve the exceptions linked to this declaration first.");
      await tx.update(b).set({ status: "matched", countedPesewas, reviewedBy: actor.id, reviewedAt: new Date(), reviewDecision: "matched", reviewNotes: notes || null }).where(eq(b.id, id));
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "reconciliation.match",
        entityType: "reconciliation_batch",
        entityId: id,
        metadata: { reference: batch.reference, declaredPesewas: batch.declaredPesewas, countedPesewas, approvedPesewas: calc.figures.approvedPesewas },
      });
      const intents = [batchNotice(batch, "matched")];
      await recordIntents(tx, intents);
      return intents.map((i) => i.eventKey);
    }),
  );
  return finish(id, actor, eventKeys);
}

/** Flags a discrepancy and opens one automatic exception for it (never two for the same batch). */
export async function flagBatch(id, { countedPesewas, reason }, context) {
  const { actor } = context;
  await findBatch(id, actor);
  const eventKeys = await guarded(context, "reconciliation.flag", id, () =>
    db.transaction(async (tx) => {
      const batch = await lockBatch(tx, id);
      transition(batch, "discrepancy");
      await assertAssignedReviewer(tx, batch, actor);
      const calc = calculate({ ...batch, countedPesewas }, await membersOf(tx, id));
      const difference = countedPesewas - calc.figures.expectedPesewas;
      const category = difference < 0 ? "cash_shortage" : difference > 0 ? "cash_excess" : "reconciliation_discrepancy";
      await tx.update(b).set({ status: "discrepancy", countedPesewas, reviewedBy: actor.id, reviewedAt: new Date(), reviewDecision: "discrepancy", reviewNotes: reason }).where(eq(b.id, id));
      const [exception] = await tx
        .insert(operationalException)
        .values({
          category,
          severity: discrepancySeverity(difference || calc.figures.pendingPesewas + calc.figures.rejectedPesewas + calc.figures.reversedPesewas),
          status: "investigating",
          title: `Reconciliation discrepancy on ${batch.reference}`,
          description: `${reason}\nDetected: ${calc.findings.map((f) => f.kind).join(", ") || "reviewer finding"}.`,
          discrepancyPesewas: difference,
          batchId: id,
          reportedBy: actor.id,
          assignedTo: actor.id,
          assignedAt: new Date(),
          autoKey: `batch:${id}`,
        })
        .onConflictDoNothing()
        .returning({ id: operationalException.id, reference: operationalException.reference });
      if (exception) {
        await tx.insert(exceptionNote).values({ exceptionId: exception.id, authorId: actor.id, authorRole: actor.role, kind: "created", body: reason });
        await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.create", entityType: "operational_exception", entityId: exception.id, metadata: { reference: exception.reference, category, batch: batch.reference, automatic: true, discrepancyPesewas: difference } });
      }
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "reconciliation.flag",
        entityType: "reconciliation_batch",
        entityId: id,
        metadata: { reference: batch.reference, countedPesewas, expectedPesewas: calc.figures.expectedPesewas, differencePesewas: difference, findings: calc.findings.map((f) => f.kind).join(","), exception: exception?.reference },
      });
      const intents = [batchNotice(batch, "discrepancy")];
      await recordIntents(tx, intents);
      return intents.map((i) => i.eventKey);
    }),
  );
  return finish(id, actor, eventKeys);
}

/**
 * Resolves a discrepancy only with a supported explanation: no pending or
 * awaiting-correction collections, every other linked exception resolved,
 * documented returns limited to rejected or reversed collections, and
 * counted + returned cash exactly equal to the collected (expected) cash.
 * Anything else stays open and is escalated.
 */
export async function resolveBatch(id, { countedPesewas, returnedPesewas, outcome, notes }, context) {
  const { actor } = context;
  await findBatch(id, actor);
  const eventKeys = await guarded(context, "reconciliation.resolve", id, () =>
    db.transaction(async (tx) => {
      const batch = await lockBatch(tx, id);
      transition(batch, "resolved");
      await assertAssignedReviewer(tx, batch, actor);
      const members = await membersOf(tx, id);
      const calc = calculate({ ...batch, countedPesewas, returnedPesewas }, members);
      if (calc.figures.pendingPesewas) throw conflict("PENDING_TRANSACTIONS", "Some collections still await independent verification. Complete that review first.");
      if (members.some((m) => m.awaitingCorrection)) throw conflict("CORRECTION_PENDING", "A requested correction has not been submitted and verified.");
      if (returnedPesewas > calc.figures.rejectedPesewas + calc.figures.reversedPesewas) throw invalid({ returnedPesewas: "Documented returns can only cover rejected or reversed collections." });
      if (calc.figures.unexplainedPesewas !== 0) {
        throw conflict("UNEXPLAINED_DIFFERENCE", `An unexplained difference of ${formatGhs(Math.abs(calc.figures.unexplainedPesewas))} remains. Escalate the discrepancy instead.`);
      }
      const exceptions = await tx.select().from(operationalException).where(and(eq(operationalException.batchId, id), sql`${operationalException.status} <> 'resolved'`)).for("update");
      const blocking = exceptions.filter((e) => e.autoKey !== `batch:${id}`);
      if (blocking.length) throw conflict("OPEN_EXCEPTIONS", `Resolve ${blocking.map((e) => e.reference).join(", ")} first.`);
      const now = new Date();
      await tx.update(b).set({ status: "resolved", countedPesewas, returnedPesewas, reviewedBy: actor.id, reviewedAt: now, reviewDecision: "resolved", reviewNotes: notes }).where(eq(b.id, id));
      for (const e of exceptions) {
        await tx.update(operationalException).set({ status: "resolved", resolvedBy: actor.id, resolvedAt: now, resolutionOutcome: outcome, resolutionNotes: notes }).where(eq(operationalException.id, e.id));
        await tx.insert(exceptionNote).values({ exceptionId: e.id, authorId: actor.id, authorRole: actor.role, kind: "resolution", body: notes });
        await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.resolve", entityType: "operational_exception", entityId: e.id, metadata: { reference: e.reference, outcome, batch: batch.reference } });
      }
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "reconciliation.resolve",
        entityType: "reconciliation_batch",
        entityId: id,
        metadata: { reference: batch.reference, outcome, countedPesewas, returnedPesewas, expectedPesewas: calc.figures.expectedPesewas },
      });
      const intents = [batchNotice(batch, "resolved")];
      await recordIntents(tx, intents);
      return intents.map((i) => i.eventKey);
    }),
  );
  return finish(id, actor, eventKeys);
}

export async function escalateBatch(id, { reason }, context) {
  const { actor } = context;
  await findBatch(id, actor);
  const eventKeys = await guarded(context, "reconciliation.escalate", id, () =>
    db.transaction(async (tx) => {
      const batch = await lockBatch(tx, id);
      transition(batch, "escalated");
      await assertAssignedReviewer(tx, batch, actor);
      const now = new Date();
      await tx.update(b).set({ status: "escalated", reviewDecision: "escalated", reviewedAt: now, reviewNotes: reason }).where(eq(b.id, id));
      const exceptions = await tx.select().from(operationalException).where(and(eq(operationalException.autoKey, `batch:${id}`), sql`${operationalException.status} <> 'resolved'`)).for("update");
      const keys = [];
      for (const e of exceptions) {
        if (e.status !== "escalated") await tx.update(operationalException).set({ status: "escalated", escalatedAt: now }).where(eq(operationalException.id, e.id));
        await tx.insert(exceptionNote).values({ exceptionId: e.id, authorId: actor.id, authorRole: actor.role, kind: "escalation", body: reason });
        await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.escalate", entityType: "operational_exception", entityId: e.id, metadata: { reference: e.reference, batch: batch.reference } });
        keys.push(...(await escalationIntents(tx, e)));
      }
      await recordBankingEvent(tx, { ...ctxOf(context), action: "reconciliation.escalate", entityType: "reconciliation_batch", entityId: id, metadata: { reference: batch.reference } });
      return keys;
    }),
  );
  return finish(id, actor, eventKeys);
}

/** Escalation notices to active Administrators (no internal notes in the message). */
export async function escalationIntents(tx, exception) {
  const admins = await tx.select({ id: user.id }).from(user).where(and(eq(user.role, "administrator"), eq(user.status, "active"))).limit(5);
  const stamp = Date.now();
  const intents = admins.map((a) => ({
    eventKey: `exception-escalated/staff/${exception.id}/${a.id}/${stamp}`,
    transactionId: null,
    recipient: "staff",
    template: "exceptionNotice",
    payload: { recipientId: a.id, data: { event: "escalated", reference: exception.reference, title: exception.title } },
  }));
  await recordIntents(tx, intents);
  return intents.map((i) => i.eventKey);
}

/* --------------------------------------------------------------- summary -- */

/** Server-side reconciliation and exception aggregates (operational, never ledger balances). */
export async function reconciliationSummary(actor) {
  const collector = actor.role === "collector";
  const own = collector ? sql`collector_id = ${actor.id}` : sql`true`;
  const { rows } = await db.execute(sql`
    select
      (select count(*) from reconciliation_batch where ${own}) as declarations,
      (select count(*) from reconciliation_batch where ${own} and status in ('submitted', 'under_review')) as pending_review,
      (select count(*) from reconciliation_batch where ${own} and status = 'matched') as matched,
      (select count(*) from reconciliation_batch where ${own} and status = 'discrepancy') as discrepancy,
      (select count(*) from reconciliation_batch where ${own} and status = 'escalated') as escalated,
      (select count(*) from reconciliation_batch where ${own} and status = 'resolved') as resolved,
      (select coalesce(sum(declared_pesewas), 0) from reconciliation_batch where ${own}) as declared_pesewas,
      (select coalesce(sum(-discrepancy_pesewas), 0) from operational_exception e where e.status <> 'resolved' and e.discrepancy_pesewas < 0
         and (${collector ? sql`e.batch_id in (select id from reconciliation_batch where ${own})` : sql`true`})) as shortage_pesewas,
      (select coalesce(sum(discrepancy_pesewas), 0) from operational_exception e where e.status <> 'resolved' and e.discrepancy_pesewas > 0
         and (${collector ? sql`e.batch_id in (select id from reconciliation_batch where ${own})` : sql`true`})) as excess_pesewas,
      (select count(*) from bank_transaction x where ${collector ? sql`x.collector_id = ${actor.id}` : sql`true`}
         and x.channel = 'field' and x.collection_method = 'cash' and x.type in ('field_collection', 'deposit', 'loan_repayment')
         and (x.collected_at at time zone ${REPORTING_TIME_ZONE})::date < ${accraToday()}
         and not exists (select 1 from bank_transaction c where c.corrects_transaction_id = x.id)
         and not exists (select 1 from reconciliation_batch_item i where i.transaction_id = x.id or i.cash_receipt_id = x.id or i.cash_receipt_id = x.corrects_transaction_id)) as undeclared_past
  `);
  const r = rows[0];
  const result = {
    generatedAt: new Date().toISOString(),
    timeZone: REPORTING_TIME_ZONE,
    declarations: n(r.declarations),
    pendingReview: n(r.pending_review),
    matched: n(r.matched),
    discrepancy: n(r.discrepancy),
    escalated: n(r.escalated),
    resolved: n(r.resolved),
    declaredPesewas: n(r.declared_pesewas),
    unexplainedShortagePesewas: n(r.shortage_pesewas),
    unexplainedExcessPesewas: n(r.excess_pesewas),
    undeclaredPastCollections: n(r.undeclared_past),
    notice: "Operational reconciliation figures. They are not ledger balances and never change one.",
  };
  if (collector) return result;
  const [ex] = await db
    .select({
      open: sql`count(*) filter (where status = 'open')`.mapWith(Number),
      investigating: sql`count(*) filter (where status = 'investigating')`.mapWith(Number),
      escalated: sql`count(*) filter (where status = 'escalated')`.mapWith(Number),
      resolved: sql`count(*) filter (where status = 'resolved')`.mapWith(Number),
      mine: sql`count(*) filter (where status <> 'resolved' and assigned_to = ${actor.id})`.mapWith(Number),
    })
    .from(operationalException);
  const [{ myBatches }] = await db.select({ myBatches: count() }).from(b).where(and(eq(b.assignedReviewerId, actor.id), inArray(b.status, OPEN_BATCH_STATUSES)));
  return { ...result, exceptions: ex, myOpenBatches: myBatches };
}
