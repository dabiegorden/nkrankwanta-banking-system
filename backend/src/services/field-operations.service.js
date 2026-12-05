import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import {
  accraToday,
  ASSIGNMENT_PRIORITIES,
  ASSIGNMENT_PURPOSES,
  ASSIGNMENT_STATUSES,
  CLOCK_TOLERANCE_MS,
  ENABLED_ASSIGNMENT_PURPOSES,
  maskTail,
  MAX_COLLECTION_PESEWAS,
  MAX_FIELD_RECORD_AGE_DAYS,
  NONFINANCIAL_OUTCOMES,
  PURPOSE_COLLECTION_TYPES,
  SUBMISSION_ID,
} from "../libs/banking-rules.js";
import { user } from "../models/auth.schema.js";
import { bankAccount, bankTransaction, collectorProfile, customer, customerKyc, fieldAssignment, fieldVisit, loan } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { notifyStaff } from "./banking-notification.service.js";

/**
 * Phase 9B field operations: Collector operational profiles, field
 * assignments and nonfinancial field visits. Collections live in
 * collection.service.js. Administrators and Bank Officers see all records;
 * Collectors only their own. Out-of-scope records answer the generic 404.
 */

export const notFound = (what) => new AppError(404, "NOT_FOUND", `The requested ${what} was not found.`);
export const conflict = (code, message) => new AppError(409, code, message);
export const invalid = (fields) => new AppError(400, "VALIDATION_ERROR", "The request is invalid.", fields);
export const escapeLike = (value) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
export const ctxOf = ({ actor, requestId }) => ({ actor, correlationId: requestId });
export const isStaff = (actor) => actor.role === "administrator" || actor.role === "bank_officer";
export const userName = (column) => sql`(select name from "user" where "user".id = ${column})`.mapWith(String);

/** Stable fingerprint of a submission payload: the same key with another payload is a conflict. */
export const fingerprint = (payload) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

/** Serializes concurrent requests that carry the same idempotency key (released at commit). */
export const lockSubmission = (tx, key) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

/** Africa/Accra calendar date of a timestamp column, for reporting filters. */
export const accraDate = (column) => sql`(${column} at time zone 'Africa/Accra')::date`;

const addDays = (isoDate, days) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Field times are reported by the device: never in the future, never older than the branch cut-off. */
export function checkFieldTime(fields, key, iso, label) {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) fields[key] = `Enter the ${label}.`;
  else if (at > Date.now() + CLOCK_TOLERANCE_MS) fields[key] = `The ${label} cannot be in the future.`;
  else if (at < Date.now() - MAX_FIELD_RECORD_AGE_DAYS * 86_400_000) fields[key] = `Records older than ${MAX_FIELD_RECORD_AGE_DAYS} days must be entered at the branch.`;
}

/* ------------------------------------------------------------ validation -- */

const page = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional().transform((v) => v || undefined),
};
const reason = z.string().trim().min(3, "must be at least 3 characters").max(200);
const amount = z.number().int("must be whole pesewas").positive("must be greater than zero").max(MAX_COLLECTION_PESEWAS, "exceeds the field collection limit");
const optionalId = z.string().min(1).max(64).optional();
export const submissionId = z.string().regex(SUBMISSION_ID, "must be 8-64 letters, numbers or hyphens");
export const isoDateTime = z.iso.datetime({ offset: true });

export const collectorListSchema = z
  .object({ ...page, status: z.enum(["active", "inactive", "suspended", "archived"]).optional() })
  .strict();

export const collectorProfileSchema = z
  .object({
    operatingArea: z.union([z.literal(""), z.null(), z.string().trim().min(2).max(80)]).optional().transform((v) => (v === undefined ? undefined : v || null)),
    notes: z.union([z.literal(""), z.null(), z.string().trim().max(500)]).optional().transform((v) => (v === undefined ? undefined : v || null)),
  })
  .strict()
  .refine((v) => v.operatingArea !== undefined || v.notes !== undefined, "Provide at least one field to update.");

const assignmentFields = {
  accountId: z.uuid().nullable().optional(),
  expectedAmountPesewas: amount.nullable().optional(),
  scheduledFor: z.iso.date(),
  priority: z.enum(ASSIGNMENT_PRIORITIES),
  instructions: z.string().trim().max(500),
};

export const createAssignmentSchema = z
  .object({
    collectorId: z.string().min(1).max(64),
    customerId: z.uuid(),
    purpose: z.enum(ASSIGNMENT_PURPOSES),
    ...assignmentFields,
    priority: assignmentFields.priority.default("normal"),
    instructions: assignmentFields.instructions.default(""),
    requestKey: z.uuid().optional(),
  })
  .strict();

export const updateAssignmentSchema = z
  .object({ ...assignmentFields, scheduledFor: assignmentFields.scheduledFor.optional(), priority: assignmentFields.priority.optional(), instructions: assignmentFields.instructions.optional() })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Provide at least one field to update.");

export const reassignSchema = z.object({ collectorId: z.string().min(1).max(64), reason }).strict();
export const cancelSchema = z.object({ reason }).strict();
export const reviewSchema = z
  .object({
    decision: z.enum(["complete", "return"]),
    notes: z.string().trim().min(10, "must be 10-500 characters").max(500, "must be 10-500 characters"),
  })
  .strict();

const dateRange = { from: z.iso.date().optional(), to: z.iso.date().optional() };

export const assignmentListSchema = z
  .object({
    ...page,
    status: z.enum([...ASSIGNMENT_STATUSES, "overdue", "open"]).optional(),
    collectorId: optionalId,
    customerId: z.uuid().optional(),
    purpose: z.enum(ASSIGNMENT_PURPOSES).optional(),
    priority: z.enum(ASSIGNMENT_PRIORITIES).optional(),
    ...dateRange,
    sort: z.enum(["scheduled", "newest", "priority"]).default("scheduled"),
  })
  .strict();

export const visitSchema = z
  .object({
    clientSubmissionId: submissionId,
    assignmentId: z.uuid().nullable().optional(),
    customerId: z.uuid(),
    purpose: z.enum(ASSIGNMENT_PURPOSES).optional(),
    outcome: z.enum(NONFINANCIAL_OUTCOMES),
    visitedAt: isoDateTime,
    notes: z.string().trim().max(500).default(""),
    followUpOn: z.iso.date().nullable().optional(),
    location: z.union([z.literal(""), z.null(), z.string().trim().min(3).max(120)]).optional().transform((v) => v || null),
    queuedAt: isoDateTime.nullable().optional(),
  })
  .strict();

export const visitListSchema = z
  .object({
    ...page,
    assignmentId: z.uuid().optional(),
    customerId: z.uuid().optional(),
    collectorId: optionalId,
    outcome: z.enum(["customer_visited", "collection_received", ...NONFINANCIAL_OUTCOMES.filter((o) => o !== "customer_visited")]).optional(),
    reviewed: z.enum(["yes", "no"]).optional(),
    ...dateRange,
  })
  .strict();

/* ------------------------------------------------------------ collectors -- */

const PENDING = sql`'pending_verification'`;
const collectorCounts = {
  assignedCustomers: sql`(select count(*)::int from customer c where c.assigned_collector_id = ${user.id} and c.status <> 'archived')`.mapWith(Number),
  openAssignments: sql`(select count(*)::int from field_assignment a where a.collector_id = ${user.id} and a.status in ('assigned', 'in_progress'))`.mapWith(Number),
  overdueAssignments: sql`(select count(*)::int from field_assignment a where a.collector_id = ${user.id} and a.status in ('assigned', 'in_progress') and a.scheduled_for < (now() at time zone 'Africa/Accra')::date)`.mapWith(Number),
  awaitingReview: sql`(select count(*)::int from field_assignment a where a.collector_id = ${user.id} and a.status = 'submitted')`.mapWith(Number),
  visitsRecorded: sql`(select count(*)::int from field_visit v where v.collector_id = ${user.id})`.mapWith(Number),
  collectionCount: sql`(select count(*)::int from bank_transaction t where t.collector_id = ${user.id})`.mapWith(Number),
  submittedPesewas: sql`(select coalesce(sum(t.amount_pesewas), 0)::bigint from bank_transaction t where t.collector_id = ${user.id})`.mapWith(Number),
  pendingCount: sql`(select count(*)::int from bank_transaction t where t.collector_id = ${user.id} and t.status = ${PENDING})`.mapWith(Number),
  pendingPesewas: sql`(select coalesce(sum(t.amount_pesewas), 0)::bigint from bank_transaction t where t.collector_id = ${user.id} and t.status = ${PENDING})`.mapWith(Number),
};

const collectorColumns = (actor) => ({
  id: user.id,
  name: user.name,
  username: user.displayUsername,
  ...(actor.role === "administrator" ? { email: user.email } : {}),
  status: user.status,
  profileId: collectorProfile.id,
  reference: collectorProfile.reference,
  operatingArea: collectorProfile.operatingArea,
  notes: collectorProfile.notes,
  profileUpdatedAt: collectorProfile.updatedAt,
  ...collectorCounts,
});

/**
 * Creates missing operational profiles for existing Collector users. The
 * NOT EXISTS filter keeps the reference sequence free of gaps on repeat calls.
 */
async function ensureProfiles(executor = db, userId) {
  await executor.execute(sql`
    insert into collector_profile (user_id)
    select u.id from "user" u
    where u.role = 'collector' ${userId ? sql`and u.id = ${userId}` : sql``}
      and not exists (select 1 from collector_profile p where p.user_id = u.id)
    order by u.created_at
    on conflict do nothing`);
}

const collectorBase = (actor) => db.select(collectorColumns(actor)).from(user).leftJoin(collectorProfile, eq(collectorProfile.userId, user.id));

export async function listCollectors(query, actor) {
  await ensureProfiles();
  const filters = [eq(user.role, "collector")];
  if (query.status) filters.push(eq(user.status, query.status));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(user.name, pattern), ilike(user.username, pattern), ilike(collectorProfile.reference, pattern), ilike(collectorProfile.operatingArea, pattern)));
  }
  const where = and(...filters);
  const [rows, [{ total }], statusCounts] = await Promise.all([
    collectorBase(actor).where(where).orderBy(asc(user.name), asc(user.id)).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(user).leftJoin(collectorProfile, eq(collectorProfile.userId, user.id)).where(where),
    db.select({ status: user.status, total: count() }).from(user).where(eq(user.role, "collector")).groupBy(user.status),
  ]);
  return { collectors: rows, total, page: query.page, pageSize: query.pageSize, counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])) };
}

export async function getCollector(id, actor) {
  await ensureProfiles(db, id);
  const [row] = await collectorBase(actor).where(and(eq(user.id, id), eq(user.role, "collector"))).limit(1);
  if (!row) throw notFound("collector");
  const events = actor.role === "administrator" && row.profileId ? await listEntityEvents("collector_profile", row.profileId) : undefined;
  return { collector: row, ...(events ? { events } : {}) };
}

/** Operational information only; sign-in eligibility stays with the user account status. */
export async function updateCollectorProfile(id, input, context) {
  const { profileId } = (await getCollector(id, context.actor)).collector;
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(collectorProfile).where(eq(collectorProfile.id, profileId)).for("update").limit(1);
    const values = Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && value !== current[key]));
    if (!Object.keys(values).length) return;
    await tx.update(collectorProfile).set({ ...values, updatedBy: context.actor.id }).where(eq(collectorProfile.id, profileId));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "collector_profile.update",
      entityType: "collector_profile",
      entityId: profileId,
      metadata: { collectorId: id, fields: Object.keys(values).join(","), ...(values.operatingArea !== undefined ? { operatingArea: values.operatingArea } : {}) },
    });
  });
  return getCollector(id, context.actor);
}

/* ----------------------------------------------------------- assignments -- */

export const effectiveStatus = sql`case when ${fieldAssignment.status} in ('assigned', 'in_progress') and ${fieldAssignment.scheduledFor} < (now() at time zone 'Africa/Accra')::date then 'overdue' else ${fieldAssignment.status} end`;

const assignmentColumns = {
  id: fieldAssignment.id,
  reference: fieldAssignment.reference,
  collectorId: fieldAssignment.collectorId,
  collectorName: userName(fieldAssignment.collectorId),
  customerId: fieldAssignment.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  customerArea: customer.area,
  customerStatus: customer.status,
  /** False when the customer has since been allocated to another Collector. */
  customerAllocated: sql`(${customer.assignedCollectorId} is not distinct from ${fieldAssignment.collectorId})`.mapWith(Boolean),
  accountId: fieldAssignment.accountId,
  accountNumber: bankAccount.accountNumber,
  accountStatus: bankAccount.status,
  purpose: fieldAssignment.purpose,
  expectedAmountPesewas: fieldAssignment.expectedAmountPesewas,
  scheduledFor: fieldAssignment.scheduledFor,
  priority: fieldAssignment.priority,
  instructions: fieldAssignment.instructions,
  status: fieldAssignment.status,
  effectiveStatus: effectiveStatus.mapWith(String),
  assignedBy: fieldAssignment.assignedBy,
  assignedByName: userName(fieldAssignment.assignedBy),
  startedAt: fieldAssignment.startedAt,
  submittedAt: fieldAssignment.submittedAt,
  reviewedBy: fieldAssignment.reviewedBy,
  reviewedByName: userName(fieldAssignment.reviewedBy),
  reviewedAt: fieldAssignment.reviewedAt,
  reviewDecision: fieldAssignment.reviewDecision,
  reviewNotes: fieldAssignment.reviewNotes,
  cancelledAt: fieldAssignment.cancelledAt,
  cancellationReason: fieldAssignment.cancellationReason,
  pendingCollections: sql`(select count(*)::int from bank_transaction t where t.assignment_id = ${fieldAssignment.id} and t.status = ${PENDING})`.mapWith(Number),
  createdAt: fieldAssignment.createdAt,
  updatedAt: fieldAssignment.updatedAt,
};

/** Account numbers are always masked in assignment views. */
const presentAssignment = ({ accountNumber, ...row }) => ({ ...row, accountNumberMasked: maskTail(accountNumber) });

export function assignmentScope(actor) {
  if (isStaff(actor)) return undefined;
  if (actor.role === "collector") return eq(fieldAssignment.collectorId, actor.id);
  return sql`false`;
}

const assignmentBase = () =>
  db
    .select(assignmentColumns)
    .from(fieldAssignment)
    .innerJoin(customer, eq(customer.id, fieldAssignment.customerId))
    .leftJoin(bankAccount, eq(bankAccount.id, fieldAssignment.accountId));

const PRIORITY_RANK = sql`case ${fieldAssignment.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`;
const ASSIGNMENT_SORTS = {
  scheduled: [asc(fieldAssignment.scheduledFor), asc(PRIORITY_RANK), asc(fieldAssignment.reference)],
  newest: [desc(fieldAssignment.createdAt), desc(fieldAssignment.id)],
  priority: [asc(PRIORITY_RANK), asc(fieldAssignment.scheduledFor), asc(fieldAssignment.reference)],
};

export async function listAssignments(query, actor) {
  const filters = [assignmentScope(actor)];
  if (query.status === "open") filters.push(inArray(fieldAssignment.status, ["assigned", "in_progress"]));
  else if (query.status) filters.push(sql`${effectiveStatus} = ${query.status}`);
  if (query.collectorId && isStaff(actor)) filters.push(eq(fieldAssignment.collectorId, query.collectorId));
  if (query.customerId) filters.push(eq(fieldAssignment.customerId, query.customerId));
  if (query.purpose) filters.push(eq(fieldAssignment.purpose, query.purpose));
  if (query.priority) filters.push(eq(fieldAssignment.priority, query.priority));
  if (query.from) filters.push(gte(fieldAssignment.scheduledFor, query.from));
  if (query.to) filters.push(lte(fieldAssignment.scheduledFor, query.to));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(fieldAssignment.reference, pattern), ilike(customer.fullName, pattern), ilike(customer.reference, pattern), ilike(customer.area, pattern)));
  }
  const where = and(...filters.filter(Boolean));
  const [rows, [{ total }], statusCounts] = await Promise.all([
    assignmentBase().where(where).orderBy(...ASSIGNMENT_SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(fieldAssignment).innerJoin(customer, eq(customer.id, fieldAssignment.customerId)).where(where),
    db.select({ status: effectiveStatus.mapWith(String), total: count() }).from(fieldAssignment).where(assignmentScope(actor)).groupBy(effectiveStatus),
  ]);
  return {
    assignments: rows.map(presentAssignment),
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
  };
}

async function findAssignment(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound("field assignment");
  const [row] = await assignmentBase().where(and(eq(fieldAssignment.id, id), assignmentScope(actor))).limit(1);
  if (!row) throw notFound("field assignment");
  return presentAssignment(row);
}

export async function getAssignment(id, actor) {
  const assignment = await findAssignment(id, actor);
  const [visits, collections, events] = await Promise.all([
    visitBase().where(eq(fieldVisit.assignmentId, id)).orderBy(desc(fieldVisit.recordedAt)),
    db
      .select({ id: bankTransaction.id, reference: bankTransaction.reference, amountPesewas: bankTransaction.amountPesewas, type: bankTransaction.type, status: bankTransaction.status, submittedAt: bankTransaction.submittedAt })
      .from(bankTransaction)
      .where(eq(bankTransaction.assignmentId, id))
      .orderBy(desc(bankTransaction.submittedAt)),
    isStaff(actor) ? listEntityEvents("field_assignment", id, 25) : Promise.resolve(undefined),
  ]);
  return { assignment, visits, collections, ...(events ? { events } : {}) };
}

async function lockCollector(tx, collectorId, field = "collectorId") {
  const [row] = await tx.select({ id: user.id, role: user.role, status: user.status }).from(user).where(eq(user.id, collectorId)).for("share").limit(1);
  if (!row || row.role !== "collector" || row.status !== "active") throw invalid({ [field]: "must be an active Collector" });
  await ensureProfiles(tx, collectorId);
  return row;
}

/** Customer, account and schedule rules shared by creation and editing. */
async function checkAssignmentTarget(tx, { customerId, collectorId, purpose, accountId, expectedAmountPesewas, scheduledFor }) {
  const [owner] = await tx
    .select({ id: customer.id, status: customer.status, kycStatus: customerKyc.status, assignedCollectorId: customer.assignedCollectorId })
    .from(customer)
    .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
    .where(eq(customer.id, customerId))
    .for("share", { of: customer })
    .limit(1);
  if (!owner) throw invalid({ customerId: "must be an existing customer" });
  if (owner.assignedCollectorId !== collectorId) {
    throw conflict("CUSTOMER_NOT_ALLOCATED", "This customer is not allocated to the selected Collector. Allocate the customer first (Customers → Collector).");
  }
  if (owner.status === "archived" || owner.status === "inactive") throw conflict("CUSTOMER_NOT_ELIGIBLE", `Field visits cannot be scheduled for ${owner.status} customers.`);
  const financial = PURPOSE_COLLECTION_TYPES[purpose].length > 0;
  if (financial && (owner.status !== "active" || owner.kycStatus !== "verified")) {
    throw conflict("CUSTOMER_NOT_ELIGIBLE", "Collection visits need an active customer with verified KYC.");
  }
  if (financial && !accountId) throw invalid({ accountId: "Select the account the collection is for." });
  if (!financial && expectedAmountPesewas) throw invalid({ expectedAmountPesewas: "Only collection visits have an expected amount." });
  if (accountId) {
    const [account] = await tx.select({ customerId: bankAccount.customerId, status: bankAccount.status }).from(bankAccount).where(eq(bankAccount.id, accountId)).for("share").limit(1);
    if (!account || account.customerId !== customerId) throw invalid({ accountId: "Select one of this customer's accounts." });
    if (financial && account.status !== "active") throw conflict("ACCOUNT_NOT_ELIGIBLE", `This account is ${account.status}; collection visits need an active account.`);
  }
  if (purpose === "loan_repayment") {
    const [active] = await tx.select({ id: loan.id }).from(loan).where(and(eq(loan.customerId, customerId), eq(loan.accountId, accountId), eq(loan.status, "active"))).limit(1);
    if (!active) throw conflict("LOAN_NOT_ELIGIBLE", "Loan repayment visits need an active loan whose designated account is the selected account.");
  }
  if (scheduledFor !== undefined) {
    const today = accraToday();
    if (scheduledFor < today) throw invalid({ scheduledFor: "must be today or later" });
    if (scheduledFor > addDays(today, 90)) throw invalid({ scheduledFor: "must be within the next 90 days" });
  }
}

const PURPOSE_LABELS = { deposit_collection: "Deposit collection", loan_repayment: "Loan repayment", kyc_follow_up: "KYC follow-up", account_follow_up: "Account follow-up" };

/** Post-commit notice to a Collector; delivery failures never undo the change. */
async function noticeCollector(collectorId, assignment, event, reason, key) {
  return notifyStaff(collectorId, {
    template: "fieldAssignmentNotice",
    data: {
      event,
      reference: assignment.reference,
      customerReference: assignment.customerReference,
      purpose: PURPOSE_LABELS[assignment.purpose],
      scheduledFor: assignment.scheduledFor,
      reason,
    },
    key,
    entity: { type: "assignment", id: assignment.id },
  });
}

export async function createAssignment(input, context) {
  const { actor } = context;
  const { requestKey, ...values } = input;
  if (!ENABLED_ASSIGNMENT_PURPOSES.includes(values.purpose)) throw invalid({ purpose: "This visit purpose is not available." });
  const outcome = await db.transaction(async (tx) => {
    await lockCollector(tx, values.collectorId);
    await checkAssignmentTarget(tx, values);
    const [created] = await tx
      .insert(fieldAssignment)
      .values({ ...values, accountId: values.accountId ?? null, expectedAmountPesewas: values.expectedAmountPesewas ?? null, assignedBy: actor.id, requestKey: requestKey ?? null })
      .onConflictDoNothing({ target: fieldAssignment.requestKey })
      .returning({ id: fieldAssignment.id, reference: fieldAssignment.reference });
    if (!created) {
      const [existing] = await tx.select({ id: fieldAssignment.id, assignedBy: fieldAssignment.assignedBy }).from(fieldAssignment).where(eq(fieldAssignment.requestKey, requestKey)).limit(1);
      if (!existing || existing.assignedBy !== actor.id) throw conflict("DUPLICATE_REQUEST", "This request was already used.");
      return { id: existing.id, duplicate: true };
    }
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "assignment.create",
      entityType: "field_assignment",
      entityId: created.id,
      metadata: { reference: created.reference, collectorId: values.collectorId, customerId: values.customerId, purpose: values.purpose, scheduledFor: values.scheduledFor, priority: values.priority },
    });
    return { id: created.id, duplicate: false };
  });
  const assignment = await findAssignment(outcome.id, actor);
  if (outcome.duplicate) return { assignment, duplicate: true, notifications: { email: "duplicate", sms: "not_sent" } };
  const notifications = await noticeCollector(assignment.collectorId, assignment, "created", null, `assignment-created/${assignment.id}`);
  return { assignment, duplicate: false, notifications };
}

/** Locks an assignment row for a state change, after checking the actor may see it. */
async function lockAssignment(tx, id) {
  const [row] = await tx.select().from(fieldAssignment).where(eq(fieldAssignment.id, id)).for("update").limit(1);
  if (!row) throw notFound("field assignment");
  return row;
}

const STATUS_TEXT = { assigned: "assigned", in_progress: "in progress", submitted: "submitted", completed: "completed", cancelled: "cancelled" };

export async function updateAssignment(id, input, context) {
  await findAssignment(id, context.actor);
  await db.transaction(async (tx) => {
    const current = await lockAssignment(tx, id);
    if (current.status !== "assigned") throw conflict("ASSIGNMENT_NOT_EDITABLE", `This visit is ${STATUS_TEXT[current.status]}; only visits that have not been started can be edited.`);
    const next = { ...current, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
    await checkAssignmentTarget(tx, { ...next, scheduledFor: input.scheduledFor });
    const values = Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && value !== current[key]));
    if (!Object.keys(values).length) return;
    await tx.update(fieldAssignment).set(values).where(eq(fieldAssignment.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "assignment.update", entityType: "field_assignment", entityId: id, metadata: { fields: Object.keys(values).join(",") } });
  });
  return { assignment: await findAssignment(id, context.actor) };
}

const OPEN = ["assigned", "in_progress"];

export async function reassignAssignment(id, { collectorId, reason: why }, context) {
  await findAssignment(id, context.actor);
  const result = await db.transaction(async (tx) => {
    const current = await lockAssignment(tx, id);
    if (!OPEN.includes(current.status)) throw conflict("INVALID_ASSIGNMENT_TRANSITION", `This visit is ${STATUS_TEXT[current.status]} and cannot be reassigned.`);
    if (current.collectorId === collectorId) throw conflict("COLLECTOR_UNCHANGED", "This visit is already assigned to that Collector.");
    await lockCollector(tx, collectorId);
    const [owner] = await tx.select({ assignedCollectorId: customer.assignedCollectorId }).from(customer).where(eq(customer.id, current.customerId)).for("share").limit(1);
    if (owner.assignedCollectorId !== collectorId) {
      throw conflict("CUSTOMER_NOT_ALLOCATED", "Allocate the customer to the new Collector first (Customers → Collector), then reassign the visit.");
    }
    await tx.update(fieldAssignment).set({ collectorId, status: "assigned", startedAt: null }).where(eq(fieldAssignment.id, id));
    const eventId = await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "assignment.reassign",
      entityType: "field_assignment",
      entityId: id,
      metadata: { from: current.collectorId, to: collectorId, previousStatus: current.status, reason: why },
    });
    return { eventId, previous: current.collectorId };
  });
  const assignment = await findAssignment(id, context.actor);
  const [toNew, toOld] = await Promise.all([
    noticeCollector(collectorId, assignment, "created", null, `assignment-reassigned-to/${result.eventId}`),
    noticeCollector(result.previous, assignment, "reassigned", why, `assignment-reassigned-from/${result.eventId}`),
  ]);
  return { assignment, notifications: { newCollector: toNew, previousCollector: toOld } };
}

export async function cancelAssignment(id, { reason: why }, context) {
  await findAssignment(id, context.actor);
  const eventId = await db.transaction(async (tx) => {
    const current = await lockAssignment(tx, id);
    if (!OPEN.includes(current.status)) throw conflict("INVALID_ASSIGNMENT_TRANSITION", `This visit is ${STATUS_TEXT[current.status]} and cannot be cancelled.`);
    await tx.update(fieldAssignment).set({ status: "cancelled", cancelledBy: context.actor.id, cancelledAt: new Date(), cancellationReason: why }).where(eq(fieldAssignment.id, id));
    return recordBankingEvent(tx, { ...ctxOf(context), action: "assignment.cancel", entityType: "field_assignment", entityId: id, metadata: { previousStatus: current.status, reason: why } });
  });
  const assignment = await findAssignment(id, context.actor);
  const notifications = await noticeCollector(assignment.collectorId, assignment, "cancelled", why, `assignment-cancelled/${eventId}`);
  return { assignment, notifications };
}

/** Checks shared by starting, visiting and collecting against an assignment the Collector owns. */
export async function assertWorkable(tx, assignment, actor) {
  if (!OPEN.includes(assignment.status)) throw conflict("INVALID_ASSIGNMENT_TRANSITION", `This visit is ${STATUS_TEXT[assignment.status]} and cannot be worked on.`);
  if (assignment.scheduledFor > accraToday()) throw conflict("ASSIGNMENT_NOT_DUE", `This visit is scheduled for ${assignment.scheduledFor}. It can be started on that day.`);
  const [owner] = await tx.select({ assignedCollectorId: customer.assignedCollectorId }).from(customer).where(eq(customer.id, assignment.customerId)).for("share").limit(1);
  if (owner?.assignedCollectorId !== actor.id) {
    throw conflict("CUSTOMER_NOT_ALLOCATED", "This customer is no longer allocated to you. Contact your administrator to reassign the visit.");
  }
}

export async function startAssignment(id, context) {
  const { actor } = context;
  await findAssignment(id, actor);
  await db.transaction(async (tx) => {
    const current = await lockAssignment(tx, id);
    if (current.status !== "assigned") throw conflict("INVALID_ASSIGNMENT_TRANSITION", `This visit is already ${STATUS_TEXT[current.status]}.`);
    await assertWorkable(tx, current, actor);
    await tx.update(fieldAssignment).set({ status: "in_progress", startedAt: new Date() }).where(eq(fieldAssignment.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "assignment.start", entityType: "field_assignment", entityId: id, metadata: { reference: current.reference } });
  });
  return { assignment: await findAssignment(id, actor) };
}

/**
 * Bank Officer review of a submitted visit (ported from the Phase 7 rules):
 * nonfinancial visits may be completed; any visit may be returned for
 * follow-up (back to in progress). A visit with a pending collection is
 * decided by that collection's verification (Phase 9C), never completed here.
 */
export async function reviewAssignment(id, { decision, notes }, context) {
  await findAssignment(id, context.actor);
  const eventId = await db.transaction(async (tx) => {
    const current = await lockAssignment(tx, id);
    if (current.status !== "submitted") throw conflict("INVALID_ASSIGNMENT_TRANSITION", `This visit is ${STATUS_TEXT[current.status]}; only submitted visits are reviewed.`);
    if (current.collectorId === context.actor.id) throw new AppError(403, "SELF_REVIEW_FORBIDDEN", "A visit must be reviewed by someone other than its Collector.");
    const [pending] = await tx
      .select({ reference: bankTransaction.reference })
      .from(bankTransaction)
      .where(and(eq(bankTransaction.assignmentId, id), eq(bankTransaction.status, "pending_verification")))
      .limit(1);
    if (pending) throw conflict("COLLECTION_PENDING_VERIFICATION", `Collection ${pending.reference} awaits independent verification. Its decision closes the visit.`);
    if (decision === "complete" && PURPOSE_COLLECTION_TYPES[current.purpose].length > 0) {
      throw conflict("FINANCIAL_VISIT_NOT_COMPLETABLE", "Collection visits are closed by verifying their collection. Return this visit for follow-up, or ask an Administrator to cancel it.");
    }
    const reviewed = { reviewedBy: context.actor.id, reviewedAt: new Date(), reviewDecision: decision === "complete" ? "completed" : "returned", reviewNotes: notes };
    await tx
      .update(fieldAssignment)
      .set({ ...reviewed, status: decision === "complete" ? "completed" : "in_progress" })
      .where(eq(fieldAssignment.id, id));
    const [latest] = await tx.select({ id: fieldVisit.id }).from(fieldVisit).where(eq(fieldVisit.assignmentId, id)).orderBy(desc(fieldVisit.recordedAt)).limit(1);
    if (latest) await tx.update(fieldVisit).set(reviewed).where(eq(fieldVisit.id, latest.id));
    return recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "assignment.review",
      entityType: "field_assignment",
      entityId: id,
      metadata: { decision: reviewed.reviewDecision, notes, visitId: latest?.id ?? null },
    });
  });
  const assignment = await findAssignment(id, context.actor);
  const notifications =
    decision === "return" ? await noticeCollector(assignment.collectorId, assignment, "returned", notes, `assignment-returned/${eventId}`) : { email: "not_sent", sms: "not_sent" };
  return { assignment, notifications };
}

/* ---------------------------------------------------------------- visits -- */

const visitColumns = {
  id: fieldVisit.id,
  reference: fieldVisit.reference,
  assignmentId: fieldVisit.assignmentId,
  assignmentReference: sql`(select reference from field_assignment a where a.id = ${fieldVisit.assignmentId})`.mapWith(String),
  collectorId: fieldVisit.collectorId,
  collectorName: userName(fieldVisit.collectorId),
  customerId: fieldVisit.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  purpose: fieldVisit.purpose,
  outcome: fieldVisit.outcome,
  visitedAt: fieldVisit.visitedAt,
  recordedAt: fieldVisit.recordedAt,
  notes: fieldVisit.notes,
  followUpOn: fieldVisit.followUpOn,
  locationDescription: fieldVisit.locationDescription,
  reviewedByName: userName(fieldVisit.reviewedBy),
  reviewedAt: fieldVisit.reviewedAt,
  reviewDecision: fieldVisit.reviewDecision,
  reviewNotes: fieldVisit.reviewNotes,
  transactionReference: sql`(select reference from bank_transaction t where t.visit_id = ${fieldVisit.id} limit 1)`.mapWith(String),
  clientSubmissionId: fieldVisit.clientSubmissionId,
};

const visitBase = () => db.select(visitColumns).from(fieldVisit).innerJoin(customer, eq(customer.id, fieldVisit.customerId));

const visitScope = (actor) => (isStaff(actor) ? undefined : actor.role === "collector" ? eq(fieldVisit.collectorId, actor.id) : sql`false`);

export async function listVisits(query, actor) {
  const filters = [visitScope(actor)];
  if (query.assignmentId) filters.push(eq(fieldVisit.assignmentId, query.assignmentId));
  if (query.customerId) filters.push(eq(fieldVisit.customerId, query.customerId));
  if (query.collectorId && isStaff(actor)) filters.push(eq(fieldVisit.collectorId, query.collectorId));
  if (query.outcome) filters.push(eq(fieldVisit.outcome, query.outcome));
  if (query.reviewed) filters.push(query.reviewed === "yes" ? sql`${fieldVisit.reviewedAt} is not null` : sql`${fieldVisit.reviewedAt} is null`);
  if (query.from) filters.push(sql`${accraDate(fieldVisit.recordedAt)} >= ${query.from}`);
  if (query.to) filters.push(sql`${accraDate(fieldVisit.recordedAt)} <= ${query.to}`);
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(fieldVisit.reference, pattern), ilike(customer.fullName, pattern), ilike(customer.reference, pattern)));
  }
  const where = and(...filters.filter(Boolean));
  const [rows, [{ total }], outcomeCounts] = await Promise.all([
    visitBase().where(where).orderBy(desc(fieldVisit.recordedAt), desc(fieldVisit.id)).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(fieldVisit).innerJoin(customer, eq(customer.id, fieldVisit.customerId)).where(where),
    db.select({ outcome: fieldVisit.outcome, total: count() }).from(fieldVisit).where(visitScope(actor)).groupBy(fieldVisit.outcome),
  ]);
  return { visits: rows, total, page: query.page, pageSize: query.pageSize, counts: Object.fromEntries(outcomeCounts.map((r) => [r.outcome, r.total])) };
}

export async function getVisit(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound("field visit");
  const [row] = await visitBase().where(and(eq(fieldVisit.id, id), visitScope(actor))).limit(1);
  if (!row) throw notFound("field visit");
  return { visit: row };
}

/**
 * Records a nonfinancial visit. Idempotent per Collector and client
 * submission identifier: a retry (or offline synchronization) with the same
 * payload returns the original visit; a different payload is refused.
 */
export async function recordVisit(input, context) {
  const { actor } = context;
  const { clientSubmissionId, queuedAt } = input;
  const payload = {
    assignmentId: input.assignmentId ?? null,
    customerId: input.customerId,
    purpose: input.purpose ?? null,
    outcome: input.outcome,
    visitedAt: new Date(input.visitedAt).toISOString(),
    notes: input.notes,
    followUpOn: input.followUpOn ?? null,
    location: input.location,
  };
  const fp = fingerprint(payload);
  const outcome = await db.transaction(async (tx) => {
    await lockSubmission(tx, `visit:${actor.id}:${clientSubmissionId}`);
    const [existing] = await tx
      .select({ id: fieldVisit.id, fp: fieldVisit.requestFingerprint })
      .from(fieldVisit)
      .where(and(eq(fieldVisit.collectorId, actor.id), eq(fieldVisit.clientSubmissionId, clientSubmissionId)))
      .limit(1);
    if (existing) {
      if (existing.fp !== fp) throw conflict("IDEMPOTENCY_CONFLICT", "This submission identifier was already used for a different visit. Start a new visit record.");
      return { id: existing.id, duplicate: true };
    }
    const fields = {};
    checkFieldTime(fields, "visitedAt", payload.visitedAt, "visit time");
    if (Object.keys(fields).length) throw invalid(fields);
    const [owner] = await tx
      .select({ status: customer.status, assignedCollectorId: customer.assignedCollectorId })
      .from(customer)
      .where(eq(customer.id, payload.customerId))
      .for("share")
      .limit(1);
    if (!owner || owner.assignedCollectorId !== actor.id) throw notFound("customer");
    if (owner.status === "archived") throw conflict("CUSTOMER_NOT_ELIGIBLE", "Visits cannot be recorded for archived customers.");

    let assignment = null;
    if (payload.assignmentId) {
      [assignment] = await tx.select().from(fieldAssignment).where(and(eq(fieldAssignment.id, payload.assignmentId), eq(fieldAssignment.collectorId, actor.id))).for("update").limit(1);
      if (!assignment) throw notFound("field assignment");
      if (assignment.customerId !== payload.customerId) fields.assignmentId = "This assignment is for a different customer.";
      else await assertWorkable(tx, assignment, actor);
    }
    const purpose = assignment?.purpose ?? payload.purpose;
    if (!purpose) fields.purpose = "Select the visit purpose.";
    else if (payload.outcome === "customer_visited" && PURPOSE_COLLECTION_TYPES[purpose].length) {
      fields.outcome = "Collection visits end with a submitted collection or “No collection received”.";
    }
    if (payload.outcome !== "customer_visited" && payload.notes.length < 5) fields.notes = "Describe what happened (at least 5 characters).";
    if (payload.followUpOn && payload.followUpOn < accraToday()) fields.followUpOn = "must be today or later";
    if (Object.keys(fields).length) throw invalid(fields);

    const [visit] = await tx
      .insert(fieldVisit)
      .values({
        assignmentId: payload.assignmentId,
        collectorId: actor.id,
        customerId: payload.customerId,
        purpose,
        outcome: payload.outcome,
        visitedAt: new Date(payload.visitedAt),
        notes: payload.notes,
        followUpOn: payload.followUpOn,
        locationDescription: payload.location,
        clientSubmissionId,
        requestFingerprint: fp,
      })
      .returning({ id: fieldVisit.id, reference: fieldVisit.reference });
    if (assignment) {
      await tx
        .update(fieldAssignment)
        .set({ status: "submitted", submittedAt: new Date(), startedAt: assignment.startedAt ?? new Date() })
        .where(eq(fieldAssignment.id, assignment.id));
    }
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "visit.submit",
      entityType: "field_visit",
      entityId: visit.id,
      metadata: { reference: visit.reference, assignmentId: payload.assignmentId, customerId: payload.customerId, outcome: payload.outcome, offline: Boolean(queuedAt), queuedAt: queuedAt ?? null },
    });
    return { id: visit.id, duplicate: false };
  });
  return { ...(await getVisit(outcome.id, actor)), duplicate: outcome.duplicate };
}

/** Records that block deleting a customer or account made in error (Phase 9A delete rules). */
export async function fieldRecordCount(executor, { customerId, accountId }) {
  if (accountId) {
    const [[{ txns }], [{ jobs }]] = await Promise.all([
      executor.select({ txns: count() }).from(bankTransaction).where(eq(bankTransaction.accountId, accountId)),
      executor.select({ jobs: count() }).from(fieldAssignment).where(eq(fieldAssignment.accountId, accountId)),
    ]);
    return { transactions: txns, assignments: jobs };
  }
  const [[{ jobs }], [{ visits }]] = await Promise.all([
    executor.select({ jobs: count() }).from(fieldAssignment).where(eq(fieldAssignment.customerId, customerId)),
    executor.select({ visits: count() }).from(fieldVisit).where(eq(fieldVisit.customerId, customerId)),
  ]);
  return { transactions: 0, assignments: jobs + visits };
}

