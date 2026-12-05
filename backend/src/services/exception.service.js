import { and, asc, count, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { canTransitionException, EXCEPTION_CATEGORIES, EXCEPTION_SEVERITIES, EXCEPTION_STATUSES, FINANCIAL_EXCEPTION_CATEGORIES, maskTail, pgErrorCode, RESOLUTION_OUTCOMES } from "../libs/banking-rules.js";
import { user } from "../models/auth.schema.js";
import { bankAccount, bankTransaction, exceptionNote, fieldAssignment, loan, operationalException, reconciliationBatch } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { deliverIntents, recordIntents } from "./banking-notification.service.js";
import { conflict, ctxOf, escapeLike, invalid, notFound, submissionId, userName } from "./field-operations.service.js";
import { escalationIntents } from "./reconciliation.service.js";

/**
 * Phase 9E operational exceptions. Administrators and Bank Officers report,
 * assign, annotate and escalate; only the assigned Bank Officer resolves,
 * and a financial exception resolves only when its underlying issue is
 * settled through the authorized workflow (pending transactions verified,
 * corrections completed, reconciliation discrepancies explained through the
 * batch). Notes are append-only history; nothing is overwritten. Collectors
 * see only the feedback addressed to them on their own declarations, and
 * customers never see exception records.
 */

const e = operationalException;
const STATUS_TEXT = { open: "open", investigating: "under investigation", escalated: "escalated", resolved: "resolved" };
const uuidOpt = z.uuid().optional();
const body = (min) => z.string().trim().min(min, `must be at least ${min} characters`).max(2000);

export const exceptionListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum([...EXCEPTION_STATUSES, "unresolved"]).optional(),
    category: z.enum(EXCEPTION_CATEGORIES).optional(),
    severity: z.enum(EXCEPTION_SEVERITIES).optional(),
    queue: z.enum(["all", "mine", "unassigned"]).default("all"),
    batchId: uuidOpt,
    sort: z.enum(["newest", "oldest", "severity"]).default("newest"),
  })
  .strict();
export const createExceptionSchema = z
  .object({
    requestKey: submissionId,
    category: z.enum(EXCEPTION_CATEGORIES),
    severity: z.enum(EXCEPTION_SEVERITIES).default("medium"),
    title: z.string().trim().min(5).max(120),
    description: body(10),
    discrepancyPesewas: z.number().int().min(-100_000_000).max(100_000_000).optional(),
    batchId: uuidOpt,
    transactionId: uuidOpt,
    loanId: uuidOpt,
    assignmentId: uuidOpt,
    accountId: uuidOpt,
  })
  .strict();
export const exceptionAssignSchema = z.object({ assigneeId: z.string().min(1).max(64), reason: z.string().trim().max(200).optional() }).strict();
export const exceptionNoteSchema = z.object({ body: body(3), requestClarification: z.boolean().default(false) }).strict();
export const exceptionResolveSchema = z.object({ outcome: z.enum(RESOLUTION_OUTCOMES), notes: body(20) }).strict();
export const exceptionEscalateSchema = z.object({ reason: body(10) }).strict();

/* ------------------------------------------------------------ projection -- */

const columns = {
  id: e.id,
  reference: e.reference,
  category: e.category,
  severity: e.severity,
  status: e.status,
  title: e.title,
  description: e.description,
  discrepancyPesewas: e.discrepancyPesewas,
  batchId: e.batchId,
  batchReference: sql`(select reference from reconciliation_batch r where r.id = operational_exception.batch_id)`.mapWith(String),
  batchCollectorName: sql`(select name from "user" u join reconciliation_batch r on r.collector_id = u.id where r.id = operational_exception.batch_id)`.mapWith(String),
  transactionId: e.transactionId,
  transactionReference: sql`(select reference from bank_transaction x where x.id = operational_exception.transaction_id)`.mapWith(String),
  transactionStatus: sql`(select status from bank_transaction x where x.id = operational_exception.transaction_id)`.mapWith(String),
  loanId: e.loanId,
  loanReference: sql`(select reference from loan l where l.id = operational_exception.loan_id)`.mapWith(String),
  assignmentId: e.assignmentId,
  assignmentReference: sql`(select reference from field_assignment a where a.id = operational_exception.assignment_id)`.mapWith(String),
  accountId: e.accountId,
  accountNumber: sql`(select account_number from bank_account ba where ba.id = operational_exception.account_id)`.mapWith(String),
  reportedBy: e.reportedBy,
  reportedByName: userName(e.reportedBy),
  assignedTo: e.assignedTo,
  assignedToName: userName(e.assignedTo),
  assignedAt: e.assignedAt,
  escalatedAt: e.escalatedAt,
  resolvedByName: userName(e.resolvedBy),
  resolvedAt: e.resolvedAt,
  resolutionOutcome: e.resolutionOutcome,
  resolutionNotes: e.resolutionNotes,
  automatic: sql`${e.autoKey} is not null`.mapWith(Boolean),
  resolvesThroughBatch: sql`coalesce(${e.autoKey} like 'batch:%', false)`.mapWith(Boolean),
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
};

const present = ({ accountNumber, ...row }) => ({ ...row, accountNumberMasked: maskTail(accountNumber), financial: FINANCIAL_EXCEPTION_CATEGORIES.includes(row.category) });

const SEVERITY_RANK = sql`case ${e.severity} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;
const SORTS = { newest: [desc(e.createdAt), desc(e.id)], oldest: [asc(e.createdAt), asc(e.id)], severity: [SEVERITY_RANK, desc(e.createdAt)] };

export async function listExceptions(query, actor) {
  const filters = [];
  if (query.status === "unresolved") filters.push(sql`${e.status} <> 'resolved'`);
  else if (query.status) filters.push(eq(e.status, query.status));
  if (query.category) filters.push(eq(e.category, query.category));
  if (query.severity) filters.push(eq(e.severity, query.severity));
  if (query.batchId) filters.push(eq(e.batchId, query.batchId));
  if (query.queue === "mine") filters.push(eq(e.assignedTo, actor.id));
  if (query.queue === "unassigned") filters.push(isNull(e.assignedTo));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(e.reference, pattern), ilike(e.title, pattern)));
  }
  const where = filters.length ? and(...filters) : undefined;
  const [rows, [{ total }], statusCounts] = await Promise.all([
    db.select(columns).from(e).where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(e).where(where),
    db.select({ status: e.status, total: count() }).from(e).groupBy(e.status),
  ]);
  return { exceptions: rows.map(present), total, page: query.page, pageSize: query.pageSize, counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])) };
}

async function findException(id) {
  if (!z.uuid().safeParse(id).success) throw notFound("exception");
  const [row] = await db.select(columns).from(e).where(eq(e.id, id)).limit(1);
  if (!row) throw notFound("exception");
  return present(row);
}

const notesOf = (id, where) =>
  db
    .select({ id: exceptionNote.id, kind: exceptionNote.kind, visibility: exceptionNote.visibility, body: exceptionNote.body, authorName: userName(exceptionNote.authorId), authorRole: exceptionNote.authorRole, createdAt: exceptionNote.createdAt })
    .from(exceptionNote)
    .where(and(eq(exceptionNote.exceptionId, id), where))
    .orderBy(asc(exceptionNote.createdAt));

export async function getException(id) {
  const exception = await findException(id);
  const [notes, events] = await Promise.all([notesOf(id), listEntityEvents("operational_exception", id, 30)]);
  return { exception, notes, events };
}

/* ---------------------------------------------------------------- create -- */

async function assertLinks(tx, input) {
  const checks = [
    [input.batchId, reconciliationBatch],
    [input.transactionId, bankTransaction],
    [input.loanId, loan],
    [input.assignmentId, fieldAssignment],
    [input.accountId, bankAccount],
  ];
  const fields = {};
  const names = ["batchId", "transactionId", "loanId", "assignmentId", "accountId"];
  for (const [i, [value, table]] of checks.entries()) {
    if (!value) continue;
    const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.id, value)).limit(1);
    if (!row) fields[names[i]] = "The related record was not found.";
  }
  if (Object.keys(fields).length) throw invalid(fields);
}

export async function createException(input, context) {
  const { actor } = context;
  const { requestKey, ...fields } = input;
  let id;
  try {
    id = await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: e.id }).from(e).where(and(eq(e.reportedBy, actor.id), eq(e.requestKey, requestKey))).limit(1);
      if (existing) return existing.id;
      await assertLinks(tx, fields);
      const [created] = await tx.insert(e).values({ ...fields, reportedBy: actor.id, requestKey }).returning({ id: e.id, reference: e.reference });
      await tx.insert(exceptionNote).values({ exceptionId: created.id, authorId: actor.id, authorRole: actor.role, kind: "created", body: fields.description });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.create", entityType: "operational_exception", entityId: created.id, metadata: { reference: created.reference, category: fields.category, severity: fields.severity } });
      return created.id;
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw conflict("DUPLICATE_REQUEST", "This report was already submitted.");
    throw error;
  }
  return getException(id);
}

/* -------------------------------------------------------------- workflow -- */

const lock = async (tx, id) => {
  const [row] = await tx.select().from(e).where(eq(e.id, id)).for("update").limit(1);
  if (!row) throw notFound("exception");
  return row;
};

const notResolved = (row) => {
  if (row.status === "resolved") throw conflict("ALREADY_RESOLVED", "This exception is already resolved.");
};

async function eligibleOfficer(tx, userId) {
  const [officer] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).for("share").limit(1);
  return officer?.role === "bank_officer" && officer.status === "active" && officer.twoFactorEnabled === true;
}

/** People whose own records the exception concerns: the batch Collector and the transaction maker. */
async function involvedUsers(tx, row) {
  const ids = [];
  if (row.batchId) ids.push((await tx.select({ id: reconciliationBatch.collectorId }).from(reconciliationBatch).where(eq(reconciliationBatch.id, row.batchId)).limit(1))[0]?.id);
  if (row.transactionId) ids.push((await tx.select({ id: bankTransaction.initiatedBy }).from(bankTransaction).where(eq(bankTransaction.id, row.transactionId)).limit(1))[0]?.id);
  return ids.filter(Boolean);
}

async function guarded(context, action, id, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError && [403, 409].includes(error.status)) {
      await recordBankingEvent(db, { ...ctxOf(context), action, entityType: "operational_exception", entityId: id, result: "denied", metadata: { reason: error.code } }).catch(() => {});
    }
    throw error;
  }
}

async function finish(id, eventKeys) {
  const delivery = eventKeys.length ? await deliverIntents(eventKeys) : {};
  return { ...(await getException(id)), delivery };
}

/**
 * Administrators assign any eligible Bank Officer; a Bank Officer may take
 * an unassigned exception for themselves. Never someone whose own records
 * the exception concerns.
 */
export async function assignException(id, { assigneeId, reason }, context) {
  const { actor } = context;
  await findException(id);
  const eventKeys = await guarded(context, "exception.assign", id, () =>
    db.transaction(async (tx) => {
      const row = await lock(tx, id);
      notResolved(row);
      if (actor.role === "bank_officer" && (assigneeId !== actor.id || (row.assignedTo && row.assignedTo !== actor.id))) {
        throw new AppError(403, "FORBIDDEN", "Bank Officers can only take unassigned exceptions for themselves.");
      }
      if (!(await eligibleOfficer(tx, assigneeId))) throw invalid({ assigneeId: "Choose an active Bank Officer with two-factor authentication." });
      if ((await involvedUsers(tx, row)).includes(assigneeId)) throw conflict("INVESTIGATOR_INVOLVED", "Someone whose own records are concerned cannot investigate this exception.");
      if (row.assignedTo === assigneeId) return [];
      const now = new Date();
      await tx.update(e).set({ assignedTo: assigneeId, assignedAt: now, ...(row.status === "open" ? { status: "investigating" } : {}) }).where(eq(e.id, id));
      const [assignee] = await tx.select({ name: user.name }).from(user).where(eq(user.id, assigneeId)).limit(1);
      await tx.insert(exceptionNote).values({ exceptionId: id, authorId: actor.id, authorRole: actor.role, kind: "assignment", body: `Assigned to ${assignee.name}${reason ? `: ${reason}` : "."}` });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.assign", entityType: "operational_exception", entityId: id, metadata: { reference: row.reference, assigneeId, previousAssigneeId: row.assignedTo, reason } });
      if (assigneeId === actor.id) return [];
      const intent = {
        eventKey: `exception-assigned/staff/${id}/${assigneeId}/${now.getTime()}`,
        transactionId: null,
        recipient: "staff",
        template: "exceptionNotice",
        payload: { recipientId: assigneeId, data: { event: "assigned", reference: row.reference, title: row.title } },
      };
      await recordIntents(tx, [intent]);
      return [intent.eventKey];
    }),
  );
  return finish(id, eventKeys);
}

/**
 * Investigation notes. Staff notes are internal unless a Bank Officer asks
 * the declaring Collector for clarification; a Collector may only answer on
 * exceptions about their own declarations.
 */
export async function addExceptionNote(id, { body: text, requestClarification }, context) {
  const { actor } = context;
  const collector = actor.role === "collector";
  if (!z.uuid().safeParse(id).success) throw notFound("exception");
  const eventKeys = await guarded(context, "exception.note", id, () =>
    db.transaction(async (tx) => {
      const row = await lock(tx, id);
      const [batch] = row.batchId ? await tx.select({ collectorId: reconciliationBatch.collectorId, reference: reconciliationBatch.reference }).from(reconciliationBatch).where(eq(reconciliationBatch.id, row.batchId)).limit(1) : [];
      if (collector && batch?.collectorId !== actor.id) throw notFound("exception");
      notResolved(row);
      if (requestClarification && (collector || actor.role !== "bank_officer" || !batch)) {
        throw invalid({ requestClarification: "Only a Bank Officer can ask the declaring Collector for clarification on a reconciliation exception." });
      }
      const kind = collector ? "clarification_response" : requestClarification ? "clarification_request" : "note";
      const [note] = await tx
        .insert(exceptionNote)
        .values({ exceptionId: id, authorId: actor.id, authorRole: actor.role, kind, visibility: collector || requestClarification ? "collector" : "internal", body: text })
        .returning({ id: exceptionNote.id });
      await tx.update(e).set({ updatedAt: new Date() }).where(eq(e.id, id));
      await recordBankingEvent(tx, { ...ctxOf(context), action: `exception.${kind}`, entityType: "operational_exception", entityId: id, metadata: { reference: row.reference } });
      const intents = [];
      if (requestClarification) {
        intents.push({
          eventKey: `exception-clarification/collector/${note.id}`,
          transactionId: null,
          recipient: "collector",
          template: "reconciliationNotice",
          payload: { recipientId: batch.collectorId, data: { event: "clarification", reference: batch.reference }, entity: { type: "reconciliation", id: row.batchId } },
        });
      } else if (collector && row.assignedTo) {
        intents.push({
          eventKey: `exception-response/staff/${note.id}`,
          transactionId: null,
          recipient: "staff",
          template: "exceptionNotice",
          payload: { recipientId: row.assignedTo, data: { event: "response", reference: row.reference, title: row.title }, entity: { type: "exception", id } },
        });
      }
      await recordIntents(tx, intents);
      return intents.map((i) => i.eventKey);
    }),
  );
  if (collector) {
    await deliverIntents(eventKeys);
    return { ok: true };
  }
  return finish(id, eventKeys);
}

/**
 * Resolution by the assigned Bank Officer with a documented outcome. The
 * underlying issue must already be settled: a pending transaction is
 * verified first, a requested correction is submitted and verified, and a
 * batch discrepancy resolves only through the batch's own (arithmetically
 * checked) resolution. Financial exceptions cannot be closed as "not an issue".
 */
export async function resolveException(id, { outcome, notes }, context) {
  const { actor } = context;
  await findException(id);
  const eventKeys = await guarded(context, "exception.resolve", id, () =>
    db.transaction(async (tx) => {
      const row = await lock(tx, id);
      notResolved(row);
      if (!canTransitionException(row.status, "resolved")) throw conflict("INVALID_TRANSITION", `This exception is ${STATUS_TEXT[row.status]}.`);
      if (!(await eligibleOfficer(tx, actor.id))) throw new AppError(403, "INVESTIGATOR_NOT_ELIGIBLE", "Only an active Bank Officer with two-factor authentication can resolve exceptions.");
      if (row.assignedTo !== actor.id) throw conflict("NOT_ASSIGNED", "Take or be assigned this exception before resolving it.");
      if ((await involvedUsers(tx, row)).includes(actor.id)) throw new AppError(403, "INVESTIGATOR_INVOLVED", "You cannot resolve an exception about your own records.");
      if (row.autoKey?.startsWith("batch:")) throw conflict("RESOLVE_THROUGH_BATCH", "This discrepancy is resolved through its reconciliation batch, where the cash count is checked.");
      if (FINANCIAL_EXCEPTION_CATEGORIES.includes(row.category) && outcome === "not_an_issue") {
        throw invalid({ outcome: "A financial exception needs a supported explanation, or it must be escalated." });
      }
      if (row.transactionId) {
        const [txn] = await tx
          .select({ status: bankTransaction.status, correctionRequested: bankTransaction.correctionRequested, corrected: sql`exists (select 1 from bank_transaction c where c.corrects_transaction_id = ${bankTransaction.id} and c.status = 'approved')`.mapWith(Boolean) })
          .from(bankTransaction)
          .where(eq(bankTransaction.id, row.transactionId))
          .limit(1);
        if (txn.status === "pending_verification") throw conflict("TRANSACTION_PENDING", "The related transaction still awaits independent verification.");
        if (txn.correctionRequested && !txn.corrected) throw conflict("CORRECTION_PENDING", "The requested correction has not been submitted and approved.");
      }
      if (row.autoKey?.startsWith("unsynced:") && row.batchId) {
        // Device-only records must have reached the bank (or be explained) before closure.
        if (outcome === "not_an_issue") throw invalid({ outcome: "Record how the unsynchronized records were handled." });
      }
      const now = new Date();
      await tx.update(e).set({ status: "resolved", resolvedBy: actor.id, resolvedAt: now, resolutionOutcome: outcome, resolutionNotes: notes }).where(eq(e.id, id));
      await tx.insert(exceptionNote).values({ exceptionId: id, authorId: actor.id, authorRole: actor.role, kind: "resolution", body: notes });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.resolve", entityType: "operational_exception", entityId: id, metadata: { reference: row.reference, outcome } });
      if (row.reportedBy === actor.id) return [];
      const intent = {
        eventKey: `exception-resolved/staff/${id}`,
        transactionId: null,
        recipient: "staff",
        template: "exceptionNotice",
        payload: { recipientId: row.reportedBy, data: { event: "resolved", reference: row.reference, title: row.title } },
      };
      await recordIntents(tx, [intent]);
      return [intent.eventKey];
    }),
  );
  return finish(id, eventKeys);
}

export async function escalateException(id, { reason }, context) {
  const { actor } = context;
  await findException(id);
  const eventKeys = await guarded(context, "exception.escalate", id, () =>
    db.transaction(async (tx) => {
      const row = await lock(tx, id);
      notResolved(row);
      if (!canTransitionException(row.status, "escalated")) throw conflict("INVALID_TRANSITION", `This exception is ${STATUS_TEXT[row.status]}.`);
      if (row.autoKey?.startsWith("batch:")) throw conflict("ESCALATE_THROUGH_BATCH", "Escalate this discrepancy from its reconciliation batch.");
      await tx.update(e).set({ status: "escalated", escalatedAt: new Date() }).where(eq(e.id, id));
      await tx.insert(exceptionNote).values({ exceptionId: id, authorId: actor.id, authorRole: actor.role, kind: "escalation", body: reason });
      await recordBankingEvent(tx, { ...ctxOf(context), action: "exception.escalate", entityType: "operational_exception", entityId: id, metadata: { reference: row.reference } });
      return escalationIntents(tx, row);
    }),
  );
  return finish(id, eventKeys);
}

/**
 * Follow-up exception when a reversal is approved for a collection that was
 * already part of a completed reconciliation: the earlier result is kept
 * unchanged and the new event is investigated separately. Called inside the
 * reversal approval transaction; the automatic key prevents duplicates.
 */
export async function reversalFollowUp(tx, original, reversal, actor, correlationId) {
  const { rows } = await tx.execute(sql`
    select r.id, r.reference from reconciliation_batch_item i join reconciliation_batch r on r.id = i.batch_id
    where (i.transaction_id = ${original.id} or i.cash_receipt_id = ${original.id}) and r.status in ('matched', 'resolved') limit 1`);
  if (!rows.length) return null;
  const [batch] = rows;
  const [created] = await tx
    .insert(e)
    .values({
      category: "reversal_discrepancy",
      severity: "high",
      title: `Reversal after reconciliation ${batch.reference}`,
      description: `Collection ${original.reference} was reversed by ${reversal.reference} after declaration ${batch.reference} was reconciled. Confirm what happened to the physical cash; the earlier reconciliation is kept unchanged.`,
      discrepancyPesewas: -original.amountPesewas,
      batchId: batch.id,
      transactionId: reversal.id,
      accountId: original.accountId,
      reportedBy: actor.id,
      autoKey: `reversal:${original.id}`,
    })
    .onConflictDoNothing()
    .returning({ id: e.id, reference: e.reference });
  if (!created) return null;
  await tx.insert(exceptionNote).values({ exceptionId: created.id, authorId: actor.id, authorRole: actor.role, kind: "created", body: `Automatic follow-up: reversal ${reversal.reference} approved after reconciliation.` });
  await recordBankingEvent(tx, { actor, correlationId, action: "exception.create", entityType: "operational_exception", entityId: created.id, metadata: { reference: created.reference, category: "reversal_discrepancy", automatic: true, batch: batch.reference } });
  return created;
}
