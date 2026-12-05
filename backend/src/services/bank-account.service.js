import { and, asc, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { ACCOUNT_STATUSES, ACCOUNT_TRANSITIONS, ACCOUNT_TYPES, maskTail } from "../libs/banking-rules.js";
import { bankAccount, customer, customerKyc } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { notifyCustomer } from "./banking-notification.service.js";
import { customerScope } from "./customer.service.js";
import { fieldRecordCount } from "./field-operations.service.js";
import { balanceOf, pendingOf } from "./ledger.service.js";

/**
 * Bank (financial) accounts. Distinct from Better Auth's `account` table.
 * There is no balance column: balances are aggregated from approved ledger
 * postings (Phase 9C). Pending collections are reported separately and never
 * change the balance.
 * Ownership, number and currency are immutable (also enforced by a trigger).
 */

const notFound = () => new AppError(404, "NOT_FOUND", "The requested account was not found.");
const conflict = (code, message) => new AppError(409, code, message);
const escapeLike = (value) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
const TYPE_LABELS = { savings: "Savings", current: "Current", susu: "Susu / Collection" };
const STATUS_LABELS = { active: "Active", dormant: "Dormant", suspended: "Suspended", closed: "Closed" };

/** Balances come from the ledger. Amounts are integer pesewas. */
const LEDGER = Object.freeze({ openingBalancePesewas: 0, ledgerConnected: true });
const balanceColumns = { balancePesewas: balanceOf(), pendingPesewas: pendingOf() };

export const createAccountSchema = z
  .object({
    customerId: z.uuid(),
    type: z.enum(ACCOUNT_TYPES),
    nickname: z.string().trim().max(60).optional().transform((v) => v || null),
    requestKey: z.uuid().optional(),
  })
  .strict();

/** Only the nickname is editable; balance, owner, number and currency are rejected as unknown fields. */
export const updateAccountSchema = z.object({ nickname: z.union([z.literal(""), z.null(), z.string().trim().max(60)]).transform((v) => v || null) }).strict();

export const accountStatusSchema = z.object({ status: z.enum(ACCOUNT_STATUSES), reason: z.string().trim().min(3, "must be at least 3 characters").max(200) }).strict();

export const accountListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    type: z.enum(ACCOUNT_TYPES).optional(),
    status: z.enum(ACCOUNT_STATUSES).optional(),
    customerId: z.uuid().optional(),
    sort: z.enum(["newest", "oldest", "number", "customer"]).default("newest"),
  })
  .strict();

const staffColumns = {
  id: bankAccount.id,
  accountNumber: bankAccount.accountNumber,
  customerId: bankAccount.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  customerStatus: customer.status,
  type: bankAccount.type,
  nickname: bankAccount.nickname,
  currency: bankAccount.currency,
  status: bankAccount.status,
  openedOn: bankAccount.openedOn,
  createdBy: bankAccount.createdBy,
  createdByName: sql`(select name from "user" where "user".id = ${bankAccount.createdBy})`.mapWith(String),
  createdAt: bankAccount.createdAt,
  updatedAt: bankAccount.updatedAt,
  ...balanceColumns,
};

/** Collectors: identifiers needed for field work only; no balances or staff data. */
const collectorColumns = {
  id: bankAccount.id,
  accountNumber: bankAccount.accountNumber,
  customerId: bankAccount.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  type: bankAccount.type,
  status: bankAccount.status,
};

const isCollector = (actor) => actor.role === "collector";
const withLedger = (actor) => (row) => (isCollector(actor) ? row : { ...row, ...LEDGER });

const SORTS = {
  newest: [desc(bankAccount.createdAt), desc(bankAccount.id)],
  oldest: [asc(bankAccount.createdAt), asc(bankAccount.id)],
  number: [asc(bankAccount.accountNumber)],
  customer: [asc(sql`lower(${customer.fullName})`), asc(bankAccount.accountNumber)],
};

const scoped = (actor) => db.select(isCollector(actor) ? collectorColumns : staffColumns).from(bankAccount).innerJoin(customer, eq(customer.id, bankAccount.customerId));

export async function listAccounts(query, actor) {
  const filters = [customerScope(actor)];
  if (query.type) filters.push(eq(bankAccount.type, query.type));
  if (query.status) filters.push(eq(bankAccount.status, query.status));
  if (query.customerId) filters.push(eq(bankAccount.customerId, query.customerId));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(bankAccount.accountNumber, pattern), ilike(customer.fullName, pattern), ilike(customer.reference, pattern)));
  }
  const where = and(...filters.filter(Boolean));
  const [rows, [{ total }], statusCounts] = await Promise.all([
    scoped(actor).where(where).orderBy(...SORTS[query.sort]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(bankAccount).innerJoin(customer, eq(customer.id, bankAccount.customerId)).where(where),
    db
      .select({ status: bankAccount.status, total: count() })
      .from(bankAccount)
      .innerJoin(customer, eq(customer.id, bankAccount.customerId))
      .where(customerScope(actor))
      .groupBy(bankAccount.status),
  ]);
  return {
    accounts: rows.map(withLedger(actor)),
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
  };
}

export async function listAccountsForCustomer(customerId, actor) {
  const rows = await scoped(actor)
    .where(and(eq(bankAccount.customerId, customerId), customerScope(actor)))
    .orderBy(asc(bankAccount.createdAt));
  return rows.map(withLedger(actor));
}

async function findScoped(id, actor) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const [row] = await scoped(actor).where(and(eq(bankAccount.id, id), customerScope(actor))).limit(1);
  if (!row) throw notFound();
  return withLedger(actor)(row);
}

export async function getAccount(id, actor) {
  const account = await findScoped(id, actor);
  const events = actor.role === "administrator" ? await listEntityEvents("bank_account", id) : undefined;
  return { account, ...(events ? { events } : {}) };
}

/** Ledger-derived summary (Collectors receive no balances). */
export async function getAccountSummary(id, actor) {
  const account = await findScoped(id, actor);
  return {
    account,
    ...(isCollector(actor) ? {} : { balance: { ...LEDGER, balancePesewas: account.balancePesewas, pendingPesewas: account.pendingPesewas } }),
    transactions: { connected: true },
  };
}

const ctxOf = ({ actor, requestId }) => ({ actor, correlationId: requestId });

/** Opens an account at a zero balance for an active, KYC-verified customer. */
export async function openAccount(input, context) {
  const { actor } = context;
  const { requestKey, ...values } = input;
  const outcome = await db.transaction(async (tx) => {
    // Lock the customer so a concurrent suspension cannot interleave.
    const [owner] = await tx
      .select({ id: customer.id, status: customer.status, kycStatus: customerKyc.status })
      .from(customer)
      .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
      .where(eq(customer.id, values.customerId))
      .for("update", { of: customer })
      .limit(1);
    if (!owner) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { customerId: "must be an existing customer" });
    if (owner.status !== "active" || owner.kycStatus !== "verified") {
      throw conflict("CUSTOMER_NOT_ELIGIBLE", "Accounts can only be opened for active customers with verified KYC.");
    }
    const [created] = await tx
      .insert(bankAccount)
      .values({ ...values, createdBy: actor.id, requestKey: requestKey ?? null })
      .onConflictDoNothing({ target: bankAccount.requestKey })
      .returning({ id: bankAccount.id, accountNumber: bankAccount.accountNumber });
    if (!created) {
      const [existing] = await tx.select({ id: bankAccount.id, createdBy: bankAccount.createdBy }).from(bankAccount).where(eq(bankAccount.requestKey, requestKey)).limit(1);
      if (!existing || existing.createdBy !== actor.id) throw conflict("DUPLICATE_REQUEST", "This request was already used.");
      return { id: existing.id, duplicate: true };
    }
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "account.open",
      entityType: "bank_account",
      entityId: created.id,
      metadata: { customerId: values.customerId, type: values.type, openingBalancePesewas: 0 },
    });
    return { id: created.id, duplicate: false };
  });

  const account = await findScoped(outcome.id, actor);
  if (outcome.duplicate) return { account, duplicate: true, notifications: { email: "duplicate", sms: "not_sent" } };
  const [owner] = await db.select().from(customer).where(eq(customer.id, account.customerId)).limit(1);
  const notifications = await notifyCustomer(owner, {
    template: "accountOpened",
    data: { accountType: TYPE_LABELS[account.type], maskedNumber: maskTail(account.accountNumber) },
    sms: `NKB: A ${TYPE_LABELS[account.type]} account ending ${account.accountNumber.slice(-4)} was opened for you. Not expected? Contact the bank.`,
    key: `account-opened/${account.id}`,
    entity: { type: "account", id: account.id },
  });
  return { account, duplicate: false, notifications };
}

export async function updateAccount(id, { nickname }, context) {
  const before = await findScoped(id, context.actor);
  if (before.status === "closed") throw conflict("ACCOUNT_CLOSED", "Closed accounts cannot be changed.");
  if (before.nickname !== nickname) {
    await db.transaction(async (tx) => {
      await tx.update(bankAccount).set({ nickname }).where(eq(bankAccount.id, id));
      await recordBankingEvent(tx, { ...ctxOf(context), action: "account.update", entityType: "bank_account", entityId: id, metadata: { fields: "nickname" } });
    });
  }
  return { account: await findScoped(id, context.actor) };
}

export async function changeAccountStatus(id, { status, reason }, context) {
  await findScoped(id, context.actor);
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(bankAccount).where(eq(bankAccount.id, id)).for("update").limit(1);
    if (current.status === status) throw conflict("STATUS_UNCHANGED", `This account is already ${status}.`);
    if (!ACCOUNT_TRANSITIONS[current.status].includes(status)) {
      throw conflict("INVALID_STATUS_TRANSITION", `A ${current.status} account cannot be changed to ${status}.`);
    }
    const [owner] = await tx.select().from(customer).where(eq(customer.id, current.customerId)).for("share").limit(1);
    if (status === "active" && owner.status !== "active") {
      throw conflict("CUSTOMER_NOT_ELIGIBLE", "Accounts can only be activated for active customers.");
    }
    await tx.update(bankAccount).set({ status }).where(eq(bankAccount.id, id));
    const eventId = await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "account.status_change",
      entityType: "bank_account",
      entityId: id,
      metadata: { from: current.status, to: status, reason },
    });
    return { eventId, owner, accountNumber: current.accountNumber };
  });
  const notifications = await notifyCustomer(result.owner, {
    template: "bankingStatusChanged",
    data: { subject: `account ${maskTail(result.accountNumber)}`, statusLabel: STATUS_LABELS[status] },
    key: `account-status/${result.eventId}`,
    entity: { type: "account", id },
  });
  return { account: await findScoped(id, context.actor), notifications };
}

export const deleteAccountSchema = z.object({ reason: z.string().trim().min(3, "must be at least 3 characters").max(200) }).strict();

/**
 * Permanently deletes an account opened in error. Only accounts that have
 * never had a transaction may be deleted; the audit trail is kept.
 * Accounts with any transaction (Phase 9B onwards) or field visit are refused.
 */
export async function deleteAccount(id, { reason }, context) {
  await findScoped(id, context.actor);
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(bankAccount).where(eq(bankAccount.id, id)).for("update").limit(1);
    if (!current) throw notFound();
    const { transactions, assignments } = await fieldRecordCount(tx, { accountId: id });
    if (transactions > 0) throw conflict("ACCOUNT_HAS_TRANSACTIONS", "This account has transactions, so it cannot be deleted. Close it instead.");
    if (assignments > 0) throw conflict("ACCOUNT_HAS_FIELD_RECORDS", "Field visits reference this account, so it cannot be deleted. Close it instead.");
    await tx.delete(bankAccount).where(eq(bankAccount.id, id));
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: "account.delete",
      entityType: "bank_account",
      entityId: id,
      metadata: { accountNumber: current.accountNumber, customerId: current.customerId, type: current.type, status: current.status, reason },
    });
  });
  return { deleted: true };
}

/* --------------------------------------------------------- self-service -- */

const customerColumns = {
  id: bankAccount.id,
  accountNumber: bankAccount.accountNumber,
  type: bankAccount.type,
  nickname: bankAccount.nickname,
  currency: bankAccount.currency,
  status: bankAccount.status,
  openedOn: bankAccount.openedOn,
  ...balanceColumns,
};

/** Accounts owned by the signed-in Customer's linked record (never a client-supplied id). */
export async function listOwnAccounts(customerId) {
  const rows = await db.select(customerColumns).from(bankAccount).where(eq(bankAccount.customerId, customerId)).orderBy(asc(bankAccount.createdAt));
  return rows.map((row) => ({ ...row, ...LEDGER }));
}

export async function getOwnAccount(customerId, id) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const [row] = await db.select(customerColumns).from(bankAccount).where(and(eq(bankAccount.id, id), eq(bankAccount.customerId, customerId))).limit(1);
  if (!row) throw notFound();
  return { account: { ...row, ...LEDGER }, transactions: { connected: true } };
}
