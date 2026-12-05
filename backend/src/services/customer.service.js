import { and, asc, count, desc, eq, getTableColumns, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import {
  CUSTOMER_CATEGORIES,
  CUSTOMER_STATUSES,
  CUSTOMER_TRANSITIONS,
  GENDERS,
  ID_TYPES,
  maskTail,
  pgErrorCode,
} from "../libs/banking-rules.js";
import { user } from "../models/auth.schema.js";
import { bankAccount, customer, customerKyc, kycDocument } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { notifyCustomer } from "./banking-notification.service.js";
import { deleteDocument } from "./document-storage.service.js";
import { fieldRecordCount } from "./field-operations.service.js";
import { currentDocuments, hasAllDocuments } from "./kyc-document.service.js";
import { normalizeGhanaPhone } from "./sms.service.js";
import { provisionUser } from "./user-management.service.js";

/**
 * Bank customer records (Phase 9A). Every read is scoped to the actor:
 * Administrators and Bank Officers see all customers; Collectors only those
 * assigned to them (minimal fields). Out-of-scope records answer 404 so their
 * existence is not disclosed. Customers are never hard-deleted.
 */

const notFound = () => new AppError(404, "NOT_FOUND", "The requested customer was not found.");
const conflict = (code, message) => new AppError(409, code, message);
const escapeLike = (value) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/* ------------------------------------------------------------ validation -- */

const phone = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const normalized = normalizeGhanaPhone(value);
    if (!normalized) ctx.addIssue({ code: "custom", message: "must be a valid Ghanaian mobile number" });
    return normalized ?? value;
  });
const optionalText = (max) =>
  z
    .union([z.literal(""), z.null(), z.string().trim().max(max)])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null));
const dateOfBirth = z.iso
  .date()
  .refine((v) => v >= "1900-01-01" && v <= new Date().toISOString().slice(0, 10), "must be a past date")
  .nullable()
  .optional();

const detailsShape = {
  fullName: z.string().trim().min(2).max(120),
  phone,
  email: z.union([z.literal(""), z.null(), z.email().trim().toLowerCase().max(254)]).optional().transform((v) => (v === undefined ? undefined : v || null)),
  address: z.string().trim().min(3).max(200),
  area: z.string().trim().min(2).max(80),
  occupation: optionalText(80),
  dateOfBirth,
  gender: z.enum(GENDERS).nullable().optional(),
  category: z.enum(CUSTOMER_CATEGORIES),
};

export const createCustomerSchema = z
  .object({
    ...detailsShape,
    category: detailsShape.category.default("individual"),
    assignedCollectorId: z.string().min(1).max(64).nullable().optional(),
    requestKey: z.uuid().optional(),
  })
  .strict();

export const updateCustomerSchema = z
  .object(Object.fromEntries(Object.entries(detailsShape).map(([key, schema]) => [key, schema.optional()])))
  .strict()
  .refine((value) => Object.values(value).some((v) => v !== undefined), "Provide at least one field to update.");

const reason = z.string().trim().min(3, "must be at least 3 characters").max(200);
export const customerStatusSchema = z.object({ status: z.enum(CUSTOMER_STATUSES), reason }).strict();
export const deleteSchema = z.object({ reason }).strict();
export const collectorSchema = z.object({ collectorId: z.string().min(1).max(64).nullable(), reason: reason.optional() }).strict();

export const portalLinkSchema = z.union([
  z.object({ userId: z.string().min(1).max(64), confirm: z.literal(true) }).strict(),
  z
    .object({
      provision: z.object({ username: z.string().trim().regex(/^[a-zA-Z0-9_.]{3,30}$/, "3-30 letters, numbers, underscores or dots") }).strict(),
      confirm: z.literal(true),
    })
    .strict(),
]);

export const kycSubmitSchema = z
  .object({
    idType: z.enum(ID_TYPES),
    idReference: z.string().trim().regex(/^[A-Za-z0-9-]{4,30}$/, "4-30 letters, numbers or hyphens"),
    idDocumentRecorded: z.boolean(),
    addressConfirmed: z.boolean(),
    photoOnFile: z.boolean(),
    nextOfKinRecorded: z.boolean(),
  })
  .strict();

export const kycReviewSchema = z
  .object({ decision: z.enum(["verified", "rejected"]), notes: z.string().trim().min(3).max(500) })
  .strict();

export const customerListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum(CUSTOMER_STATUSES).optional(),
    area: z.string().trim().max(80).optional().transform((v) => v || undefined),
    collectorId: z.string().min(1).max(64).optional(),
    kycStatus: z.enum(["not_submitted", "submitted", "verified", "rejected"]).optional(),
    sort: z.enum(["newest", "oldest", "name", "reference"]).default("newest"),
  })
  .strict();

/* ------------------------------------------------------------ projection -- */

const collectorUser = sql`(select name from "user" where "user".id = ${customer.assignedCollectorId})`;
const accountCount = sql`(select count(*)::int from bank_account where bank_account.customer_id = ${customer.id})`;

const staffColumns = {
  id: customer.id,
  reference: customer.reference,
  fullName: customer.fullName,
  dateOfBirth: customer.dateOfBirth,
  gender: customer.gender,
  email: customer.email,
  phone: customer.phone,
  address: customer.address,
  area: customer.area,
  occupation: customer.occupation,
  category: customer.category,
  status: customer.status,
  kycStatus: customerKyc.status,
  assignedCollectorId: customer.assignedCollectorId,
  assignedCollectorName: collectorUser.mapWith(String),
  portalUserId: customer.portalUserId,
  portalLinkedAt: customer.portalLinkedAt,
  accountCount: accountCount.mapWith(Number),
  registeredBy: customer.registeredBy,
  createdAt: customer.createdAt,
  updatedAt: customer.updatedAt,
};

/** Collectors receive only what field work needs: no KYC, email, birth date or portal data. */
const collectorColumns = {
  id: customer.id,
  reference: customer.reference,
  fullName: customer.fullName,
  phone: customer.phone,
  address: customer.address,
  area: customer.area,
  status: customer.status,
  accountCount: accountCount.mapWith(Number),
};

const isCollector = (actor) => actor.role === "collector";

/** Record-level scope applied to every customer query. */
export function customerScope(actor) {
  if (actor.role === "administrator" || actor.role === "bank_officer") return undefined;
  if (isCollector(actor)) return eq(customer.assignedCollectorId, actor.id);
  return sql`false`;
}

const SORTS = {
  newest: [desc(customer.createdAt), desc(customer.id)],
  oldest: [asc(customer.createdAt), asc(customer.id)],
  name: [asc(sql`lower(${customer.fullName})`), asc(customer.id)],
  reference: [asc(customer.reference)],
};

export async function listCustomers(query, actor) {
  const filters = [customerScope(actor)];
  if (query.status) filters.push(eq(customer.status, query.status));
  if (query.area) filters.push(eq(customer.area, query.area));
  if (!isCollector(actor)) {
    if (query.collectorId) filters.push(eq(customer.assignedCollectorId, query.collectorId));
    if (query.kycStatus) filters.push(eq(customerKyc.status, query.kycStatus));
  }
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    const digits = query.search.replace(/\D/g, "");
    filters.push(
      or(
        ilike(customer.fullName, pattern),
        ilike(customer.reference, pattern),
        ...(isCollector(actor) ? [] : [ilike(customer.email, pattern)]),
        ...(digits.length >= 4 ? [ilike(customer.phone, `%${digits.slice(-9)}%`)] : []),
      ),
    );
  }
  const where = and(...filters.filter(Boolean));
  const columns = isCollector(actor) ? collectorColumns : staffColumns;
  const base = () => db.select(columns).from(customer).leftJoin(customerKyc, eq(customerKyc.customerId, customer.id));

  const [rows, [{ total }], statusCounts] = await Promise.all([
    base()
      .where(where)
      .orderBy(...SORTS[query.sort])
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(customer).leftJoin(customerKyc, eq(customerKyc.customerId, customer.id)).where(where),
    db
      .select({ status: customer.status, total: count() })
      .from(customer)
      .where(customerScope(actor))
      .groupBy(customer.status),
  ]);
  return {
    customers: rows,
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
  };
}

async function findScoped(id, actor, executor = db) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const columns = isCollector(actor) ? collectorColumns : staffColumns;
  const [row] = await executor
    .select(columns)
    .from(customer)
    .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
    .where(and(eq(customer.id, id), customerScope(actor)))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

const kycView = (row) =>
  row && {
    status: row.status,
    idType: row.idType,
    idReferenceMasked: maskTail(row.idReference, 3),
    checklist: {
      idDocumentRecorded: row.idDocumentRecorded,
      addressConfirmed: row.addressConfirmed,
      photoOnFile: row.photoOnFile,
      nextOfKinRecorded: row.nextOfKinRecorded,
    },
    submittedBy: row.submittedBy,
    submittedByName: row.submittedByName ?? null,
    submittedAt: row.submittedAt,
    reviewedBy: row.reviewedBy,
    reviewedByName: row.reviewedByName ?? null,
    reviewedAt: row.reviewedAt,
    reviewNotes: row.reviewNotes,
  };

async function loadKyc(customerId, executor = db) {
  const [row] = await executor
    .select({
      ...getTableColumns(customerKyc),
      submittedByName: sql`(select name from "user" where "user".id = ${customerKyc.submittedBy})`.mapWith(String),
      reviewedByName: sql`(select name from "user" where "user".id = ${customerKyc.reviewedBy})`.mapWith(String),
    })
    .from(customerKyc)
    .where(eq(customerKyc.customerId, customerId))
    .limit(1);
  return row;
}

const portalSummary = async (portalUserId) => {
  if (!portalUserId) return null;
  const [row] = await db
    .select({ id: user.id, name: user.name, username: user.displayUsername, status: user.status, emailVerified: user.emailVerified, twoFactorEnabled: user.twoFactorEnabled })
    .from(user)
    .where(eq(user.id, portalUserId))
    .limit(1);
  return row ? { ...row, onboardingComplete: row.emailVerified === true && row.twoFactorEnabled === true } : null;
};

export async function getCustomerDetails(id, actor) {
  const row = await findScoped(id, actor);
  const { listAccountsForCustomer } = await import("./bank-account.service.js");
  const accounts = await listAccountsForCustomer(row.id, actor);
  if (isCollector(actor)) return { customer: row, accounts };
  const [kyc, documents, portalUser, events] = await Promise.all([
    loadKyc(row.id),
    currentDocuments(row.id),
    portalSummary(row.portalUserId),
    actor.role === "administrator" ? listEntityEvents("customer", row.id) : Promise.resolve(undefined),
  ]);
  return { customer: row, kyc: kycView(kyc), documents, accounts, portalUser, ...(events ? { events } : {}) };
}

export async function getCustomerKyc(id, actor) {
  const row = await findScoped(id, actor);
  return { kyc: kycView(await loadKyc(row.id)) };
}

/* ------------------------------------------------------------- mutations -- */

async function assertEligibleCollector(executor, collectorId) {
  const [row] = await executor
    .select({ role: user.role, status: user.status })
    .from(user)
    .where(eq(user.id, collectorId))
    .for("share")
    .limit(1);
  if (!row || row.role !== "collector" || row.status !== "active") {
    throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { collectorId: "must be an active Collector" });
  }
}

const ctxOf = ({ actor, requestId }) => ({ actor, correlationId: requestId });

export async function registerCustomer(input, context) {
  const { actor } = context;
  const { requestKey, ...values } = input;

  const outcome = await db.transaction(async (tx) => {
    if (values.assignedCollectorId) await assertEligibleCollector(tx, values.assignedCollectorId);
    const [created] = await tx
      .insert(customer)
      .values({ ...values, registeredBy: actor.id, requestKey: requestKey ?? null })
      .onConflictDoNothing({ target: customer.requestKey })
      .returning({ id: customer.id, reference: customer.reference });
    if (!created) {
      // Repeated submission of the same form: return the first result.
      const [existing] = await tx.select({ id: customer.id, registeredBy: customer.registeredBy }).from(customer).where(eq(customer.requestKey, requestKey)).limit(1);
      if (!existing || existing.registeredBy !== actor.id) throw conflict("DUPLICATE_REQUEST", "This request was already used.");
      return { id: existing.id, duplicate: true };
    }
    await tx.insert(customerKyc).values({ customerId: created.id });
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "customer.register",
      entityType: "customer",
      entityId: created.id,
      metadata: { reference: created.reference, assignedCollectorId: values.assignedCollectorId ?? null },
    });
    return { id: created.id, duplicate: false };
  });

  const row = await findScoped(outcome.id, actor);
  if (outcome.duplicate) return { customer: row, duplicate: true, notifications: { email: "duplicate", sms: "not_sent" } };
  const notifications = await notifyCustomer(row, {
    template: "customerRegistered",
    data: { reference: row.reference },
    key: `customer-registered/${row.id}`,
    entity: { type: "customer", id: row.id },
  });
  return { customer: row, duplicate: false, notifications };
}

export async function updateCustomer(id, input, context) {
  await findScoped(id, context.actor);
  const changed = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(customer).where(eq(customer.id, id)).for("update").limit(1);
    if (current.status === "archived") throw conflict("CUSTOMER_ARCHIVED", "Archived customers cannot be changed.");
    const values = Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && value !== current[key]));
    if (!Object.keys(values).length) return [];
    await tx.update(customer).set(values).where(eq(customer.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "customer.update", entityType: "customer", entityId: id, metadata: { fields: Object.keys(values).join(",") } });
    return Object.keys(values);
  });
  return { customer: await findScoped(id, context.actor), changedFields: changed };
}

const STATUS_LABELS = { pending_kyc: "KYC pending", active: "Active", inactive: "Inactive", archived: "Archived" };

export async function changeCustomerStatus(id, { status, reason: why }, context) {
  await findScoped(id, context.actor);
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(customer).where(eq(customer.id, id)).for("update").limit(1);
    if (current.status === status) throw conflict("STATUS_UNCHANGED", `This customer is already ${STATUS_LABELS[status].toLowerCase()}.`);
    if (!CUSTOMER_TRANSITIONS[current.status].includes(status)) {
      throw conflict("INVALID_STATUS_TRANSITION", `A ${STATUS_LABELS[current.status].toLowerCase()} customer cannot be changed to ${STATUS_LABELS[status].toLowerCase()}.`);
    }
    if (status === "active") {
      const [kyc] = await tx.select({ status: customerKyc.status }).from(customerKyc).where(eq(customerKyc.customerId, id)).limit(1);
      if (kyc?.status !== "verified") throw conflict("KYC_NOT_VERIFIED", "KYC must be verified by an independent reviewer before the customer can be activated.");
    }
    if (status === "archived") {
      const [{ open }] = await tx.select({ open: count() }).from(bankAccount).where(and(eq(bankAccount.customerId, id), ne(bankAccount.status, "closed")));
      if (open > 0) throw conflict("OPEN_ACCOUNTS", "Close the customer's bank accounts before archiving the record.");
    }
    await tx.update(customer).set({ status }).where(eq(customer.id, id));
    const eventId = await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "customer.status_change",
      entityType: "customer",
      entityId: id,
      metadata: { from: current.status, to: status, reason: why },
    });
    return { eventId, row: current };
  });
  const notifications = ["active", "archived"].includes(status)
    ? await notifyCustomer(result.row, {
        template: "bankingStatusChanged",
        data: { subject: "customer record", statusLabel: STATUS_LABELS[status] },
        key: `customer-status/${result.eventId}`,
        entity: { type: "customer", id },
      })
    : { email: "not_sent", sms: "not_sent" };
  return { customer: await findScoped(id, context.actor), notifications };
}

export async function assignCollector(id, { collectorId, reason: why }, context) {
  await findScoped(id, context.actor);
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(customer).where(eq(customer.id, id)).for("update").limit(1);
    if (current.status === "archived") throw conflict("CUSTOMER_ARCHIVED", "Archived customers cannot be changed.");
    if (current.assignedCollectorId === collectorId) throw conflict("COLLECTOR_UNCHANGED", "This collector is already assigned.");
    if (collectorId) await assertEligibleCollector(tx, collectorId);
    await tx.update(customer).set({ assignedCollectorId: collectorId }).where(eq(customer.id, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "customer.collector_assign",
      entityType: "customer",
      entityId: id,
      metadata: { from: current.assignedCollectorId, to: collectorId, reason: why },
    });
  });
  return { customer: await findScoped(id, context.actor) };
}

/**
 * Permanently deletes a customer record created in error. Refused when the
 * customer has any bank account (archive instead). The KYC record and its
 * images go with it; the audit trail is kept. The customer's portal sign-in
 * account, if linked, is not deleted and simply becomes unlinked.
 */
export async function deleteCustomer(id, { reason: why }, context) {
  await findScoped(id, context.actor);
  const storageKeys = await db.transaction(async (tx) => {
    // Lock first: account opening locks the same row, so the check below cannot race.
    const [current] = await tx.select().from(customer).where(eq(customer.id, id)).for("update").limit(1);
    if (!current) throw notFound();
    const [{ total }] = await tx.select({ total: count() }).from(bankAccount).where(eq(bankAccount.customerId, id));
    if (total > 0) throw conflict("CUSTOMER_HAS_ACCOUNTS", "This customer has bank accounts, so the record cannot be deleted. Archive it instead.");
    const { assignments } = await fieldRecordCount(tx, { customerId: id });
    if (assignments > 0) throw conflict("CUSTOMER_HAS_FIELD_RECORDS", "Field visits exist for this customer, so the record cannot be deleted. Archive it instead.");
    const documents = await tx.delete(kycDocument).where(eq(kycDocument.customerId, id)).returning({ key: kycDocument.storageKey });
    await tx.delete(customerKyc).where(eq(customerKyc.customerId, id));
    await tx.delete(customer).where(eq(customer.id, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "customer.delete",
      entityType: "customer",
      entityId: id,
      metadata: { reference: current.reference, reason: why, portalLinked: Boolean(current.portalUserId), documentsRemoved: documents.length },
    });
    return documents.map((d) => d.key);
  });
  // Private images are removed only after the database change has committed.
  await Promise.all(storageKeys.map(deleteDocument));
  return { deleted: true };
}

/** Unlinked, non-archived Customer-role portal users an Administrator may link. */
export async function listPortalCandidates({ search }) {
  const filters = [eq(user.role, "customer"), ne(user.status, "archived"), isNull(customer.id)];
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    filters.push(or(ilike(user.name, pattern), ilike(user.email, pattern), ilike(user.username, pattern)));
  }
  const rows = await db
    .select({ id: user.id, name: user.name, email: user.email, username: user.displayUsername, status: user.status, emailVerified: user.emailVerified, twoFactorEnabled: user.twoFactorEnabled })
    .from(user)
    .leftJoin(customer, eq(customer.portalUserId, user.id))
    .where(and(...filters))
    .orderBy(asc(user.name))
    .limit(20);
  return { users: rows.map((r) => ({ ...r, onboardingComplete: r.emailVerified === true && r.twoFactorEnabled === true })) };
}

/**
 * Links exactly one Customer-role portal user to one customer record, chosen
 * explicitly by an Administrator. Never matched automatically by name, email
 * or phone. Links are permanent in this phase (a trigger blocks reassignment).
 * With `provision`, a new portal account is created first through the
 * existing password-free onboarding workflow (email verification + 2FA).
 */
export async function linkPortalUser(id, input, context) {
  const { actor } = context;
  const target = await findScoped(id, actor);
  if (target.portalUserId) throw conflict("CUSTOMER_ALREADY_LINKED", "This customer already has portal access.");
  if (target.status === "archived") throw conflict("CUSTOMER_ARCHIVED", "Archived customers cannot be linked.");

  let userId = input.userId;
  let onboardingEmail;
  if (input.provision) {
    if (!target.email) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { email: "Record the customer's email address before provisioning portal access." });
    const provisioned = await provisionUser(
      { name: target.fullName, email: target.email, username: input.provision.username, role: "customer", phoneNumber: target.phone },
      { actor, headers: context.headers },
    );
    userId = provisioned.user.id;
    onboardingEmail = provisioned.onboardingEmail;
  }

  try {
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(customer).where(eq(customer.id, id)).for("update").limit(1);
      if (current.portalUserId) throw conflict("CUSTOMER_ALREADY_LINKED", "This customer already has portal access.");
      const [portal] = await tx.select({ role: user.role, status: user.status }).from(user).where(eq(user.id, userId)).for("update").limit(1);
      if (!portal || portal.role !== "customer" || portal.status === "archived") {
        throw conflict("INELIGIBLE_PORTAL_USER", "Only an existing, non-archived Customer portal account can be linked.");
      }
      const [other] = await tx.select({ id: customer.id }).from(customer).where(eq(customer.portalUserId, userId)).limit(1);
      if (other) throw conflict("PORTAL_USER_ALREADY_LINKED", "That portal account is already linked to another customer.");
      await tx.update(customer).set({ portalUserId: userId, portalLinkedAt: new Date(), portalLinkedBy: actor.id }).where(eq(customer.id, id));
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "customer.portal_link",
        entityType: "customer",
        entityId: id,
        metadata: { portalUserId: userId, provisioned: Boolean(input.provision) },
      });
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw conflict("PORTAL_USER_ALREADY_LINKED", "That portal account is already linked to another customer.");
    throw error;
  }
  return { customer: await findScoped(id, actor), portalUser: await portalSummary(userId), ...(onboardingEmail ? { onboardingEmail } : {}) };
}

/** A Bank Officer records KYC with the uploaded documents. Submission never verifies: an Administrator reviews it. */
export async function submitKyc(id, input, context) {
  await findScoped(id, context.actor);
  await db.transaction(async (tx) => {
    const [kyc] = await tx.select().from(customerKyc).where(eq(customerKyc.customerId, id)).for("update").limit(1);
    const [current] = await tx.select({ status: customer.status }).from(customer).where(eq(customer.id, id)).limit(1);
    if (current.status === "archived") throw conflict("CUSTOMER_ARCHIVED", "Archived customers cannot be changed.");
    if (kyc.status === "verified") throw conflict("KYC_ALREADY_VERIFIED", "Verified KYC records cannot be changed in this phase.");
    if (!hasAllDocuments(await currentDocuments(id, tx))) {
      throw conflict("KYC_DOCUMENTS_REQUIRED", "Upload the Ghana Card (front and back) and a passport photograph before submitting.");
    }
    await tx
      .update(customerKyc)
      .set({ ...input, status: "submitted", submittedBy: context.actor.id, submittedAt: new Date(), reviewedBy: null, reviewedAt: null, reviewNotes: null })
      .where(eq(customerKyc.customerId, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "kyc.submit",
      entityType: "customer",
      entityId: id,
      metadata: { idType: input.idType, previousStatus: kyc.status, checklistComplete: [input.idDocumentRecorded, input.addressConfirmed, input.photoOnFile, input.nextOfKinRecorded].every(Boolean) },
    });
  });
  return { kyc: kycView(await loadKyc(id)) };
}

/** Administrator KYC decision: the reviewer can never be the user who submitted it. The customer is emailed the outcome. */
export async function reviewKyc(id, { decision, notes }, context) {
  await findScoped(id, context.actor);
  const outcome = await db.transaction(async (tx) => {
    const [kyc] = await tx.select().from(customerKyc).where(eq(customerKyc.customerId, id)).for("update").limit(1);
    if (kyc.status !== "submitted") throw conflict("KYC_NOT_SUBMITTED", "Only submitted KYC records can be reviewed.");
    if (kyc.submittedBy === context.actor.id) {
      await recordBankingEvent(tx, { ...ctxOf(context), action: "kyc.review", entityType: "customer", entityId: id, result: "denied", metadata: { reason: "SELF_REVIEW" } });
      return "self";
    }
    const complete = kyc.idType && kyc.idReference && kyc.idDocumentRecorded && kyc.addressConfirmed && kyc.photoOnFile && kyc.nextOfKinRecorded;
    if (decision === "verified" && (!complete || !hasAllDocuments(await currentDocuments(id, tx)))) {
      throw conflict("KYC_INCOMPLETE", "Every checklist item and document must be recorded before KYC can be verified.");
    }
    await tx.update(customerKyc).set({ status: decision, reviewedBy: context.actor.id, reviewedAt: new Date(), reviewNotes: notes }).where(eq(customerKyc.customerId, id));
    const eventId = await recordBankingEvent(tx, { ...ctxOf(context), action: "kyc.review", entityType: "customer", entityId: id, metadata: { decision, notes } });
    return eventId;
  });
  if (outcome === "self") throw new AppError(403, "SELF_REVIEW_FORBIDDEN", "KYC must be reviewed by someone other than the staff member who recorded it.");
  const [owner] = await db.select().from(customer).where(eq(customer.id, id)).limit(1);
  const notifications = await notifyCustomer(owner, {
    template: "kycDecision",
    data: { verified: decision === "verified" },
    key: `kyc-decision/${outcome}`,
    entity: { type: "customer", id },
  });
  return { kyc: kycView(await loadKyc(id)), notifications };
}

/* --------------------------------------------------------- self-service -- */

/** The signed-in Customer's own record, derived only from the session user. */
export async function findLinkedCustomer(userId) {
  const [row] = await db
    .select({ id: customer.id, reference: customer.reference, fullName: customer.fullName, email: customer.email, phone: customer.phone, address: customer.address, area: customer.area, occupation: customer.occupation, category: customer.category, status: customer.status, kycStatus: customerKyc.status, registeredAt: customer.createdAt })
    .from(customer)
    .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
    .where(eq(customer.portalUserId, userId))
    .limit(1);
  return row ?? null;
}
