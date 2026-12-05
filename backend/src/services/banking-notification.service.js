import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, ilike, inArray, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { user } from "../models/auth.schema.js";
import { bankingNotificationIntent as I, customer, DELIVERY_STATUSES, notificationDelivery as D, userNotification } from "../models/banking.schema.js";
import { recordBankingEvent } from "./banking-audit.service.js";
import { maskEmail, sendTemplatedEmail } from "./email.service.js";
import { emailTemplates } from "./email.templates.js";
import { getSettings } from "./settings.service.js";
import { maskPhone, normalizeGhanaPhone, sendSms } from "./sms.service.js";

/**
 * Banking notifications (Phase 9C intents, extended in Phase 9F).
 *
 * 1. `recordIntents(tx, intents)` runs inside the business transaction: one
 *    intent per event key (ON CONFLICT keeps the first), the recipients'
 *    in-app inbox rows, and one pending delivery record per channel. Nothing
 *    is sent before that transaction commits.
 * 2. `deliverIntents(keys)` (after commit) and the optional worker claim due
 *    delivery records with a lease (FOR UPDATE SKIP LOCKED) and call the
 *    existing Resend / Arkesel services. Outcomes are recorded honestly:
 *    "accepted" means the provider accepted the message, never that it was
 *    delivered. A failure never touches the financial records.
 *
 * Delivery is at-least-once best effort, never exactly-once. Emails reuse the
 * event key as Resend idempotency key (honoured for 24 hours); Arkesel has no
 * documented idempotency, so an SMS whose outcome is uncertain is marked
 * "unknown" for review instead of being sent again. Authentication codes and
 * password recovery never pass through this queue.
 */

const LEASE_MS = 2 * 60_000;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
const EMAIL_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60_000;
/** Minimum spacing between provider calls in the background worker (Resend allows a few requests per second). */
const PROVIDER_SPACING_MS = { email: 600, sms: 500 };

/* --------------------------------------------------- in-app content -- */

const CATEGORY_BY_TEMPLATE = {
  customerRegistered: "customer",
  kycDecision: "customer",
  accountOpened: "account",
  fieldAssignmentNotice: "field",
  collectionSubmitted: "transaction",
  transactionDecision: "transaction",
  collectionDecision: "transaction",
  loanNotice: "loan",
  loanStaffNotice: "loan",
  reconciliationNotice: "reconciliation",
  exceptionNotice: "exception",
  operationalReminder: "reminder",
};
const HIGH_PRIORITY = new Set(["rejected", "reversed", "correction", "escalated", "discrepancy", "clarification", "repayment_rejected", "overdue_installment", "returned"]);

const ENTITY_FROM_KEY = [
  [/^reconciliation-[a-z]+\/(?:collector|staff)\/([0-9a-f-]{36})/, "reconciliation"],
  [/^exception-(?:assigned|escalated|resolved)\/staff\/([0-9a-f-]{36})/, "exception"],
];

/** The record an inbox item links to: explicit payload entity, the intent's transaction, or the event key. */
function entityOf(intent) {
  if (intent.payload?.entity) return intent.payload.entity;
  if (intent.transactionId) return { type: "transaction", id: intent.transactionId };
  for (const [pattern, type] of ENTITY_FROM_KEY) {
    const match = pattern.exec(intent.eventKey);
    if (match) return { type, id: match[1] };
  }
  return null;
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Title and short message for the in-app inbox, from the same template as the email (no internal reasons or notes). */
export function inAppContent(template, data = {}, entity = null) {
  const rendered = emailTemplates[template]?.({ name: "", ...data });
  const category = template === "bankingStatusChanged" ? (String(data.subject).startsWith("account") ? "account" : "customer") : (CATEGORY_BY_TEMPLATE[template] ?? "customer");
  return {
    category,
    priority: HIGH_PRIORITY.has(data.event) ? "high" : "normal",
    title: capitalize((rendered?.subject ?? "Notification").replace(/^[^:]+:\s*/, "")).slice(0, 160),
    message: (rendered?.intro ?? "Open the portal for details.").slice(0, 600),
    entityType: entity?.type ?? null,
    entityId: entity?.id ? String(entity.id) : null,
  };
}

/* ------------------------------------------------------- recording -- */

/**
 * Records intents, inbox rows and pending delivery records inside the
 * caller's transaction. Repeated event keys add nothing.
 */
export async function recordIntents(tx, intents) {
  if (!intents.length) return;
  const inserted = await tx.insert(I).values(intents).onConflictDoNothing({ target: I.eventKey }).returning();
  if (!inserted.length) return;
  const customerIds = [...new Set(inserted.filter((i) => i.recipient === "customer").map((i) => i.payload.recipientId))];
  const portal = customerIds.length ? await tx.select({ id: customer.id, userId: customer.portalUserId }).from(customer).where(inArray(customer.id, customerIds)) : [];
  const portalUser = new Map(portal.map((r) => [r.id, r.userId]));

  const inbox = [];
  const deliveries = [];
  for (const intent of inserted) {
    const recipientUserId = intent.recipient === "customer" ? portalUser.get(intent.payload.recipientId) : intent.payload.recipientId;
    if (recipientUserId) inbox.push({ eventKey: intent.eventKey, recipientUserId, ...inAppContent(intent.template, intent.payload.data, entityOf(intent)) });
    deliveries.push({ intentId: intent.id, eventKey: intent.eventKey, channel: "email", maxAttempts: config.workers.maxAttempts });
    if (intent.recipient === "customer" && intent.payload.sms) deliveries.push({ intentId: intent.id, eventKey: intent.eventKey, channel: "sms", maxAttempts: config.workers.maxAttempts });
  }
  if (inbox.length) await tx.insert(userNotification).values(inbox).onConflictDoNothing();
  await tx.insert(D).values(deliveries).onConflictDoNothing();
}

/**
 * Post-commit notice to a customer (non-financial events such as
 * registration or account opening): records the intent in its own small
 * transaction, then delivers it. Email goes to the linked portal user's
 * verified address, otherwise the customer's recorded address; SMS only to a
 * portal user's verified phone.
 */
export async function notifyCustomer(customerRow, { template, data, sms, key, entity }) {
  if (!customerRow) return { email: "no_recipient", sms: "not_sent" };
  const intent = { eventKey: key, transactionId: null, recipient: "customer", template, payload: { recipientId: customerRow.id, data, ...(sms ? { sms } : {}), ...(entity ? { entity } : {}) } };
  await db.transaction((tx) => recordIntents(tx, [intent]));
  return (await deliverIntents([key]))[key];
}

/** Post-commit notice to a staff member (email to a verified address only; staff phones are never messaged). */
export async function notifyStaff(userId, { template, data, key, entity }) {
  const intent = { eventKey: key, transactionId: null, recipient: "staff", template, payload: { recipientId: userId, data, ...(entity ? { entity } : {}) } };
  await db.transaction((tx) => recordIntents(tx, [intent]));
  return (await deliverIntents([key]))[key];
}

/* -------------------------------------------------------- delivery -- */

async function resolveRecipient(intent) {
  const { recipientId } = intent.payload;
  if (intent.recipient === "customer") {
    const [owner] = await db.select().from(customer).where(eq(customer.id, recipientId)).limit(1);
    if (!owner) return null;
    let portal = null;
    if (owner.portalUserId) {
      [portal] = await db
        .select({ email: user.email, emailVerified: user.emailVerified, phone: user.phoneNumber, phoneVerified: user.phoneNumberVerified })
        .from(user)
        .where(eq(user.id, owner.portalUserId))
        .limit(1);
    }
    return { name: owner.fullName, email: portal?.emailVerified ? portal.email : owner.email, phone: portal?.phoneVerified ? portal.phone : null };
  }
  const [staff] = await db.select({ name: user.name, email: user.email, emailVerified: user.emailVerified, status: user.status }).from(user).where(eq(user.id, recipientId)).limit(1);
  return staff?.emailVerified && staff.status === "active" ? { name: staff.name, email: staff.email, phone: null } : { name: staff?.name ?? "", email: null, phone: null };
}

const EMAIL_PERMANENT = new Set(["validation_error", "invalid_idempotency_key", "authentication_error", "authorization_error", "unprocessable_entity", "unknown_template", "missing_required_field", "invalid_from_address", "restricted_api_key", "invalid_api_key", "not_found"]);

/** Maps an email provider result to a delivery outcome. Retries reuse the event key (Resend idempotency). */
function classifyEmail(result, delivery) {
  if (result.status === "sent" || result.status === "captured") return { outcome: "accepted", providerMessageId: result.id ?? null };
  if (result.status === "duplicate") return { outcome: "accepted", category: "local_duplicate" };
  const reason = result.reason ?? "provider_error";
  if (reason === "invalid_idempotent_request") return { outcome: "failed", category: "idempotency_conflict" };
  if (EMAIL_PERMANENT.has(reason)) return { outcome: "failed", category: reason === "authentication_error" || reason === "invalid_api_key" ? "provider_credentials" : "rejected" };
  // Timeouts and network errors may have reached Resend: an idempotent retry is safe only inside its 24-hour key window.
  if ((reason === "timeout" || reason === "network_error") && Date.now() - delivery.createdAt.getTime() > EMAIL_IDEMPOTENCY_WINDOW_MS) return { outcome: "unknown", category: reason };
  return { outcome: "retry", category: reason === "rate_limit_exceeded" ? "rate_limited" : reason === "timeout" || reason === "network_error" ? reason : "provider_error" };
}

/** SMS outcomes. Arkesel has no idempotency key, so an uncertain send is never repeated automatically. */
function classifySms(result) {
  if (result.status === "sent" || result.status === "captured") return { outcome: "accepted" };
  if (result.status === "duplicate") return { outcome: "accepted", category: "local_duplicate" };
  if (result.status === "disabled") return { outcome: "skipped", category: "sms_disabled" };
  if (result.status === "invalid_recipient") return { outcome: "failed", category: "invalid_recipient" };
  const reason = result.reason ?? "provider_error";
  if (reason === "timeout" || reason === "network_error") return { outcome: "unknown", category: reason };
  if (reason === "connect_failed") return { outcome: "retry", category: reason };
  const status = Number(/^http_(\d+)$/.exec(reason)?.[1]);
  if (status === 429) return { outcome: "retry", category: "rate_limited", retryAfterSeconds: result.retryAfterSeconds };
  if (status === 401 || status === 403) return { outcome: "failed", category: "provider_credentials" };
  if (status >= 500) return { outcome: "retry", category: "provider_error" };
  return { outcome: "failed", category: "rejected" };
}

async function attempt(delivery, intent, settings) {
  const recipient = await resolveRecipient(intent);
  const { data, sms } = intent.payload;
  if (delivery.channel === "email") {
    if (!recipient?.email) return { outcome: "skipped", category: "no_recipient", legacy: "no_recipient" };
    if (!settings.delivery.bankingEmail) return { outcome: "skipped", category: "disabled_by_setting", legacy: "not_sent", recipientRef: maskEmail(recipient.email) };
    const result = await sendTemplatedEmail({ to: recipient.email, template: intent.template, data: { name: recipient.name, ...data }, idempotencyKey: intent.eventKey });
    return { ...classifyEmail(result, delivery), legacy: result.status, recipientRef: maskEmail(recipient.email) };
  }
  const phone = normalizeGhanaPhone(recipient?.phone ?? "");
  if (!phone) return { outcome: "skipped", category: "no_verified_phone", legacy: "not_sent" };
  if (!settings.delivery.bankingSms) return { outcome: "skipped", category: "disabled_by_setting", legacy: "not_sent", recipientRef: maskPhone(phone) };
  const result = await sendSms({ to: phone, message: sms, idempotencyKey: `sms/${intent.eventKey}` });
  return { ...classifySms(result), legacy: result.status, recipientRef: maskPhone(phone) };
}

/** Exponential backoff with jitter (50-100 % of the step), honouring a provider Retry-After. */
export function nextRetryDelayMs(attempts, retryAfterSeconds) {
  const step = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
  const jittered = Math.round(step * (0.5 + Math.random() * 0.5));
  return Math.max(jittered, (retryAfterSeconds ?? 0) * 1000);
}

/** Atomically claims due deliveries; concurrent workers skip rows another worker holds. */
async function claim({ eventKeys, ids, limit }) {
  const token = randomUUID();
  const scope = eventKeys ? inArray(D.eventKey, eventKeys) : ids ? inArray(D.id, ids) : undefined;
  const due = db
    .select({ id: D.id })
    .from(D)
    .where(and(inArray(D.status, ["pending", "retry_scheduled"]), lte(D.nextAttemptAt, sql`now()`), scope))
    .orderBy(D.nextAttemptAt)
    .limit(limit)
    .for("update", { skipLocked: true });
  const rows = await db
    .update(D)
    .set({ status: "processing", leaseToken: token, leaseExpiresAt: sql`now() + ${`${LEASE_MS} milliseconds`}::interval`, attempts: sql`${D.attempts} + 1`, lastAttemptAt: sql`now()` })
    .where(inArray(D.id, due))
    .returning();
  return { token, rows };
}

async function finish(delivery, token, result) {
  let { outcome, category } = result;
  let status = outcome === "retry" ? "retry_scheduled" : outcome;
  if (outcome === "retry" && delivery.attempts >= delivery.maxAttempts) {
    status = "failed";
    category = "attempts_exhausted";
  }
  const nextAttemptAt = status === "retry_scheduled" ? new Date(Date.now() + nextRetryDelayMs(delivery.attempts, result.retryAfterSeconds)) : delivery.nextAttemptAt;
  const entry = { at: new Date().toISOString(), outcome, category: result.category ?? null };
  const [row] = await db
    .update(D)
    .set({
      status,
      leaseToken: null,
      leaseExpiresAt: null,
      nextAttemptAt,
      failureCategory: status === "accepted" ? null : (category ?? null),
      providerMessageId: result.providerMessageId ?? delivery.providerMessageId,
      recipientRef: result.recipientRef ?? delivery.recipientRef,
      attemptLog: sql`${D.attemptLog} || ${JSON.stringify([entry])}::jsonb`,
    })
    // Only the lease holder may record the outcome: a worker whose lease expired cannot overwrite a newer attempt.
    .where(and(eq(D.id, delivery.id), eq(D.leaseToken, token)))
    .returning();
  return row;
}

/** Keeps the Phase 9C intent summary in step with its delivery records. */
async function refreshIntent(intentId, legacy) {
  const rows = await db.select({ channel: D.channel, status: D.status }).from(D).where(eq(D.intentId, intentId));
  const open = rows.some((r) => r.status === "pending" || r.status === "processing");
  const bad = rows.some((r) => ["retry_scheduled", "failed", "unknown"].includes(r.status));
  await db
    .update(I)
    .set({
      status: open && !bad ? "processing" : bad ? "failed" : "delivered",
      ...(legacy.email ? { emailStatus: legacy.email } : {}),
      ...(legacy.sms ? { smsStatus: legacy.sms } : {}),
      attempts: sql`${I.attempts} + 1`,
    })
    .where(eq(I.id, intentId));
}

/**
 * Claims and sends due deliveries (optionally only the given event keys or
 * ids). Returns per-intent results in the Phase 9C shape `{ email, sms }`.
 */
export async function processDeliveries({ eventKeys, ids, limit = 25, spacing = false } = {}) {
  const { token, rows } = await claim({ eventKeys, ids, limit });
  if (!rows.length) return {};
  const settings = await getSettings();
  const intents = await db.select().from(I).where(inArray(I.id, [...new Set(rows.map((r) => r.intentId))]));
  const intentById = new Map(intents.map((i) => [i.id, i]));
  const legacyByIntent = new Map();
  for (const delivery of rows) {
    const intent = intentById.get(delivery.intentId);
    let result;
    try {
      result = await attempt(delivery, intent, settings);
    } catch {
      result = { outcome: delivery.channel === "sms" ? "unknown" : "retry", category: "internal_error", legacy: "failed" };
    }
    await finish(delivery, token, result);
    const legacy = legacyByIntent.get(intent.id) ?? {};
    legacy[delivery.channel] = result.outcome === "retry" || result.outcome === "unknown" ? "failed" : result.legacy;
    legacyByIntent.set(intent.id, legacy);
    if (spacing) await new Promise((resolve) => setTimeout(resolve, PROVIDER_SPACING_MS[delivery.channel]));
  }
  const results = {};
  for (const [intentId, legacy] of legacyByIntent) {
    await refreshIntent(intentId, legacy);
    results[intentById.get(intentId).eventKey] = { email: legacy.email ?? "not_sent", sms: legacy.sms ?? "not_sent" };
  }
  return results;
}

/** Post-commit delivery of freshly recorded intents (Phase 9C call sites). */
export async function deliverIntents(eventKeys) {
  if (!eventKeys.length) return {};
  const results = await processDeliveries({ eventKeys, limit: eventKeys.length * 2 });
  return Object.fromEntries(eventKeys.map((key) => [key, results[key] ?? { email: "duplicate", sms: "not_sent" }]));
}

/**
 * Expired leases: the previous attempt's outcome is unknown. Emails may be
 * retried (idempotency key); SMS is marked unknown and never resent blindly.
 */
export async function recoverExpiredLeases() {
  const expired = and(eq(D.status, "processing"), lt(D.leaseExpiresAt, sql`now()`));
  const note = (category) => sql`${D.attemptLog} || ${JSON.stringify([{ at: new Date().toISOString(), outcome: "lease_expired", category }])}::jsonb`;
  const email = await db
    .update(D)
    .set({ status: "retry_scheduled", leaseToken: null, leaseExpiresAt: null, nextAttemptAt: sql`now()`, failureCategory: "lease_expired", attemptLog: note("lease_expired") })
    .where(and(expired, eq(D.channel, "email")))
    .returning({ id: D.id });
  const sms = await db
    .update(D)
    .set({ status: "unknown", leaseToken: null, leaseExpiresAt: null, failureCategory: "lease_expired", attemptLog: note("lease_expired") })
    .where(and(expired, eq(D.channel, "sms")))
    .returning({ id: D.id });
  return { email: email.length, sms: sms.length };
}

/* ---------------------------------------------------- worker loop -- */

let workerTimer = null;
let workerRunning = false;

/** One bounded worker pass: recover leases, then send up to `limit` due deliveries with provider spacing. */
export async function runDeliveryPass(limit = 25) {
  if (workerRunning) return { skipped: true };
  workerRunning = true;
  try {
    const recovered = await recoverExpiredLeases();
    const results = await processDeliveries({ limit, spacing: true });
    return { recovered, processed: Object.keys(results).length };
  } finally {
    workerRunning = false;
  }
}

/** Starts the opt-in retry worker (NOTIFICATION_WORKER_ENABLED=true; never under tests). */
export function startDeliveryWorker() {
  if (!config.workers.notificationsEnabled || workerTimer) return false;
  workerTimer = setInterval(() => {
    runDeliveryPass().catch((error) => console.error(`[notifications] worker pass failed: ${error?.code ?? error?.name ?? "error"}`));
  }, config.workers.notificationIntervalMs);
  return true;
}

export function stopDeliveryWorker() {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
}

/* ---------------------------------------------- administrator view -- */

const RETRYABLE_FAILURES = new Set(["attempts_exhausted", "provider_error", "rate_limited", "timeout", "network_error", "connect_failed", "lease_expired", "internal_error"]);

/** Whether an Administrator may queue another attempt for this record. */
export function isManuallyRetryable(row) {
  if (row.attempts >= 20) return false;
  if (row.status === "retry_scheduled") return true;
  if (row.status === "failed") return RETRYABLE_FAILURES.has(row.failureCategory);
  // An unknown email outcome is safe to retry only while its idempotency key is honoured.
  if (row.status === "unknown") return row.channel === "email" && Date.now() - row.createdAt.getTime() < EMAIL_IDEMPOTENCY_WINDOW_MS;
  return false;
}

const deliveryColumns = {
  id: D.id,
  eventKey: D.eventKey,
  channel: D.channel,
  recipientRef: D.recipientRef,
  recipientType: I.recipient,
  template: I.template,
  status: D.status,
  attempts: D.attempts,
  maxAttempts: D.maxAttempts,
  nextAttemptAt: D.nextAttemptAt,
  lastAttemptAt: D.lastAttemptAt,
  failureCategory: D.failureCategory,
  attemptLog: D.attemptLog,
  createdAt: D.createdAt,
};


export async function listDeliveries({ page, pageSize, status, channel, from, to, search }) {
  const filters = [
    status ? eq(D.status, status) : undefined,
    channel ? eq(D.channel, channel) : undefined,
    from ? gte(D.createdAt, sql`(${from}::date)::timestamp at time zone 'Africa/Accra'`) : undefined,
    to ? lt(D.createdAt, sql`((${to}::date) + 1)::timestamp at time zone 'Africa/Accra'`) : undefined,
    search ? or(ilike(D.eventKey, `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`), ilike(I.template, `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)) : undefined,
  ].filter(Boolean);
  const where = filters.length ? and(...filters) : undefined;
  const [rows, [{ total }], counts] = await Promise.all([
    db.select(deliveryColumns).from(D).innerJoin(I, eq(I.id, D.intentId)).where(where).orderBy(desc(D.createdAt), desc(D.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: sql`count(*)::int`.mapWith(Number) }).from(D).innerJoin(I, eq(I.id, D.intentId)).where(where),
    db.select({ status: D.status, count: sql`count(*)::int`.mapWith(Number) }).from(D).groupBy(D.status),
  ]);
  return {
    deliveries: rows.map((r) => ({ ...r, retryable: isManuallyRetryable(r) })),
    total,
    page,
    pageSize,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.count])),
  };
}

/** Administrator retry of one eligible delivery: one more attempt, audited. Never touches financial records. */
export async function retryDelivery(id, context) {
  const { actor } = context;
  const queued = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(D).where(eq(D.id, id)).for("update");
    if (!row) throw new AppError(404, "NOT_FOUND", "The requested delivery was not found.");
    const allowed = isManuallyRetryable(row);
    await recordBankingEvent(tx, {
      actor,
      correlationId: context.requestId,
      action: "notification.delivery_retry",
      entityType: "notification_delivery",
      entityId: id,
      result: allowed ? "success" : "denied",
      metadata: { channel: row.channel, status: row.status, failureCategory: row.failureCategory, attempts: row.attempts },
    });
    if (!allowed) return false;
    await tx
      .update(D)
      .set({ status: "pending", nextAttemptAt: sql`now()`, maxAttempts: sql`least(20, greatest(${D.maxAttempts}, ${D.attempts} + 1))` })
      .where(eq(D.id, id));
    return true;
  });
  // The denial is committed (audited) before the refusal is returned.
  if (!queued) throw new AppError(409, "NOT_RETRYABLE", "This delivery is not eligible for another attempt (permanent failure, uncertain SMS outcome or already accepted).");
  await processDeliveries({ ids: [id], limit: 1 });
  const [row] = await db.select(deliveryColumns).from(D).innerJoin(I, eq(I.id, D.intentId)).where(eq(D.id, id));
  return { delivery: { ...row, retryable: isManuallyRetryable(row) } };
}

export const deliveryListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    status: z.enum(DELIVERY_STATUSES).optional(),
    channel: z.enum(["email", "sms"]).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    search: z.string().trim().max(80).optional().transform((v) => v || undefined),
  })
  .strict();
