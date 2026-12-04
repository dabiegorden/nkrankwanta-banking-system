import { and, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { maskTail, REPORTING_TIME_ZONE } from "../libs/banking-rules.js";
import { bankAccount, bankTransaction, customer, financialReceipt, ledgerJournal, ledgerPosting } from "../models/banking.schema.js";
import { escapeLike, isStaff, notFound, userName } from "./field-operations.service.js";

/**
 * Phase 9C ledger reads: balances, statements and final receipts. Every
 * figure is aggregated in PostgreSQL from approved postings (integer
 * pesewas); pending and rejected transactions never post, so they never
 * count. Simplified academic ledger, not a certified general ledger.
 */

export const PROTOTYPE_NOTICE = "ACADEMIC PROTOTYPE RECORD — NOT AN OFFICIAL OR CERTIFIED BANK DOCUMENT";
export const TYPE_LABELS = Object.freeze({ field_collection: "Field collection", deposit: "Deposit", reversal: "Reversal", loan_disbursement: "Loan disbursement", loan_repayment: "Loan repayment" });
const METHOD_LABELS = { cash: "Cash", mobile_money: "Mobile money" };

const signed = sql`case when p.direction = 'credit' then p.amount_pesewas else -p.amount_pesewas end`;

/** Ledger balance of the account column (customer deposits: credits minus debits). */
// Correlated subqueries name the outer table explicitly: Drizzle renders a
// column of a single-table select unqualified ("id"), which inside the
// subquery would resolve to the inner table's own id.
const outerAccountId = sql`${bankAccount}.${sql.identifier("id")}`;

export const balanceOf = () =>
  sql`(select coalesce(sum(${signed}), 0)::bigint from ledger_posting p where p.bank_account_id = ${outerAccountId})`.mapWith(Number);

/**
 * Value of deposit credits still pending verification on the account: never
 * part of the balance. Loan repayments settle the loan, not the account, and
 * are excluded; a pending disbursement is a pending credit to the account.
 */
export const pendingOf = () =>
  sql`(select coalesce(sum(t.amount_pesewas), 0)::bigint from bank_transaction t where t.account_id = ${outerAccountId} and t.status = 'pending_verification' and t.direction = 'credit' and t.type <> 'loan_repayment')`.mapWith(Number);

export async function accountBalance(executor, accountId) {
  const { rows } = await executor.execute(sql`select coalesce(sum(${signed}), 0)::bigint as balance from ledger_posting p where p.bank_account_id = ${accountId}`);
  return Number(rows[0].balance);
}

/* ------------------------------------------------------------ statements -- */

const addDays = (isoDate, days) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const statementSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .strict()
  .refine((v) => v.from <= v.to, { path: ["to"], message: "must be on or after the start date" })
  .refine((v) => v.to <= addDays(v.from, 366), { path: ["to"], message: "statements cover at most one year" });

/** Africa/Accra midnight at the start of a business date. */
const dayStart = (isoDate) => sql`(${isoDate}::date::timestamp at time zone ${REPORTING_TIME_ZONE})`;

/**
 * Account statement for an inclusive Africa/Accra date range, using the
 * ledger posting time. Opening balance includes every earlier posting;
 * entries are ordered deterministically (posting time, journal, posting id)
 * and opening + credits - debits = closing always holds.
 */
export async function buildStatement(account, { from, to }) {
  const start = dayStart(from);
  const end = dayStart(addDays(to, 1));
  const [{ rows: totals }, { rows: entries }] = await Promise.all([
    db.execute(sql`
      select
        coalesce(sum(${signed}) filter (where p.posted_at < ${start}), 0)::bigint as opening,
        coalesce(sum(p.amount_pesewas) filter (where p.posted_at >= ${start} and p.posted_at < ${end} and p.direction = 'credit'), 0)::bigint as credits,
        coalesce(sum(p.amount_pesewas) filter (where p.posted_at >= ${start} and p.posted_at < ${end} and p.direction = 'debit'), 0)::bigint as debits,
        count(*) filter (where p.posted_at >= ${start} and p.posted_at < ${end})::int as entries
      from ledger_posting p where p.bank_account_id = ${account.id}`),
    db.execute(sql`
      select p.id, p.posted_at, p.direction, p.amount_pesewas, j.reference as journal_reference,
             t.id as transaction_id, t.reference, t.type, t.collected_at, t.collection_method, o.reference as reverses_reference,
             (select l.reference from loan l where l.id = t.loan_id) as loan_reference
      from ledger_posting p
      join ledger_journal j on j.id = p.journal_id
      join bank_transaction t on t.id = p.transaction_id
      left join bank_transaction o on o.id = t.reverses_transaction_id
      where p.bank_account_id = ${account.id} and p.posted_at >= ${start} and p.posted_at < ${end}
      order by p.posted_at, j.reference, p.id
      limit 2000`),
  ]);
  const t = totals[0];
  const opening = Number(t.opening);
  const credits = Number(t.credits);
  const debits = Number(t.debits);
  let running = opening;
  const lines = entries.map((e) => {
    const amount = Number(e.amount_pesewas);
    running += e.direction === "credit" ? amount : -amount;
    return {
      id: e.id,
      postedAt: new Date(e.posted_at).toISOString(),
      transactionId: e.transaction_id,
      reference: e.reference,
      journalReference: e.journal_reference,
      type: e.type,
      description:
        e.type === "reversal"
          ? `Reversal of ${e.reverses_reference}`
          : `${TYPE_LABELS[e.type] ?? e.type}${e.loan_reference ? ` · ${e.loan_reference}` : ""}${e.collection_method ? ` · ${METHOD_LABELS[e.collection_method]}` : ""}`,
      collectedAt: e.collected_at ? new Date(e.collected_at).toISOString() : null,
      creditPesewas: e.direction === "credit" ? amount : 0,
      debitPesewas: e.direction === "debit" ? amount : 0,
      balancePesewas: running,
    };
  });
  return {
    statement: {
      account: { id: account.id, accountNumberMasked: maskTail(account.accountNumber), type: account.type, nickname: account.nickname, status: account.status },
      customerName: account.customerName,
      from,
      to,
      timeZone: REPORTING_TIME_ZONE,
      generatedAt: new Date().toISOString(),
      openingBalancePesewas: opening,
      creditsPesewas: credits,
      debitsPesewas: debits,
      closingBalancePesewas: opening + credits - debits,
      entryCount: t.entries,
      truncated: t.entries > lines.length,
      lines,
      notice: PROTOTYPE_NOTICE,
    },
  };
}

/** Loads the account for a statement within the reader's scope (generic 404 otherwise). */
export async function statementAccount(id, scope) {
  if (!z.uuid().safeParse(id).success) throw notFound("account");
  const [row] = await db
    .select({ id: bankAccount.id, accountNumber: bankAccount.accountNumber, type: bankAccount.type, nickname: bankAccount.nickname, status: bankAccount.status, customerName: customer.fullName })
    .from(bankAccount)
    .innerJoin(customer, eq(customer.id, bankAccount.customerId))
    .where(and(eq(bankAccount.id, id), scope))
    .limit(1);
  if (!row) throw notFound("account");
  return row;
}

/* -------------------------------------------------------------- receipts -- */

const reversal = sql`(select r.reference || '|' || to_char(r.reviewed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from bank_transaction r where r.reverses_transaction_id = ${financialReceipt.transactionId} and r.status = 'approved' limit 1)`;

const receiptColumns = {
  id: financialReceipt.id,
  reference: financialReceipt.reference,
  transactionId: financialReceipt.transactionId,
  transactionReference: bankTransaction.reference,
  customerName: customer.fullName,
  customerReference: customer.reference,
  accountNumber: bankAccount.accountNumber,
  type: bankTransaction.type,
  method: bankTransaction.collectionMethod,
  amountPesewas: financialReceipt.amountPesewas,
  currency: financialReceipt.currency,
  collectedAt: bankTransaction.collectedAt,
  submittedAt: bankTransaction.submittedAt,
  approvedAt: financialReceipt.approvedAt,
  issuedAt: financialReceipt.issuedAt,
  status: bankTransaction.status,
  collectorId: bankTransaction.collectorId,
  collectorName: userName(bankTransaction.collectorId),
  verifiedByName: userName(financialReceipt.approvedBy),
  journalReference: sql`(select reference from ledger_journal j where j.id = ${financialReceipt.journalId})`.mapWith(String),
  reversal: reversal.mapWith(String),
  /* Loan repayments: the loan and the approved principal / interest split. */
  loanReference: sql`(select l.reference from loan l where l.id = ${bankTransaction.loanId})`.mapWith(String),
  principalPesewas: sql`(select sum(a.principal_pesewas)::bigint from loan_repayment_allocation a where a.transaction_id = ${financialReceipt.transactionId})`.mapWith(Number),
  interestPesewas: sql`(select sum(a.interest_pesewas)::bigint from loan_repayment_allocation a where a.transaction_id = ${financialReceipt.transactionId})`.mapWith(Number),
};

/** Receipt view. Customers see that a Bank Officer verified it, not the officer's identity. */
const presentReceipt = (staff) => ({ accountNumber, reversal: rev, verifiedByName, collectorId, ...row }) => {
  const [reversalReference, reversedAt] = rev ? rev.split("|") : [null, null];
  return {
    ...row,
    kind: "financial_receipt",
    accountNumberMasked: maskTail(accountNumber),
    typeLabel: TYPE_LABELS[row.type] ?? row.type,
    methodLabel: METHOD_LABELS[row.method] ?? "—",
    verifiedBy: staff ? verifiedByName : "Independently verified by a Bank Officer",
    reversed: row.status === "reversed",
    reversalReference,
    reversedAt: reversedAt ? new Date(reversedAt).toISOString() : null,
    timeZone: REPORTING_TIME_ZONE,
    notice: PROTOTYPE_NOTICE,
  };
};

const receiptBase = () =>
  db
    .select(receiptColumns)
    .from(financialReceipt)
    .innerJoin(bankTransaction, eq(bankTransaction.id, financialReceipt.transactionId))
    .innerJoin(customer, eq(customer.id, financialReceipt.customerId))
    .innerJoin(bankAccount, eq(bankAccount.id, financialReceipt.accountId));

export const receiptListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
  })
  .strict();

/** Staff see every receipt, Collectors those for their own collections, Customers their own. */
export const receiptScope = (actor, customerId) =>
  customerId ? eq(financialReceipt.customerId, customerId) : isStaff(actor) ? undefined : actor.role === "collector" ? eq(bankTransaction.collectorId, actor.id) : sql`false`;

export async function listReceipts(query, actor, customerId) {
  const filters = [receiptScope(actor, customerId)];
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(financialReceipt.reference, pattern), ilike(bankTransaction.reference, pattern), ...(customerId ? [] : [ilike(customer.fullName, pattern)])));
  }
  const where = and(...filters.filter(Boolean));
  const [rows, [{ total }]] = await Promise.all([
    receiptBase().where(where).orderBy(desc(financialReceipt.issuedAt), desc(financialReceipt.id)).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db
      .select({ total: count() })
      .from(financialReceipt)
      .innerJoin(bankTransaction, eq(bankTransaction.id, financialReceipt.transactionId))
      .innerJoin(customer, eq(customer.id, financialReceipt.customerId))
      .where(where),
  ]);
  return { receipts: rows.map(presentReceipt(!customerId)), total, page: query.page, pageSize: query.pageSize };
}

/** One receipt by receipt id or by its transaction id, within the reader's scope. */
export async function getReceipt(id, actor, customerId) {
  if (!z.uuid().safeParse(id).success) throw notFound("receipt");
  const [row] = await receiptBase()
    .where(and(or(eq(financialReceipt.id, id), eq(financialReceipt.transactionId, id)), receiptScope(actor, customerId)))
    .limit(1);
  if (!row) throw notFound("receipt");
  return { receipt: presentReceipt(!customerId)(row) };
}

/** Journal and postings of one transaction (staff detail view). */
export async function journalOf(transactionId) {
  const [journal] = await db.select().from(ledgerJournal).where(eq(ledgerJournal.transactionId, transactionId)).limit(1);
  if (!journal) return null;
  const postings = await db
    .select({ id: ledgerPosting.id, ledgerAccount: ledgerPosting.ledgerAccount, direction: ledgerPosting.direction, amountPesewas: ledgerPosting.amountPesewas, postedAt: ledgerPosting.postedAt })
    .from(ledgerPosting)
    .where(eq(ledgerPosting.journalId, journal.id))
    .orderBy(ledgerPosting.direction);
  return { reference: journal.reference, kind: journal.kind, postedAt: journal.postedAt, correlationId: journal.correlationId, postings };
}
