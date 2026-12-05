import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import {
  accraToday,
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  addIsoDays,
  COLLECTION_METHODS,
  CUSTOMER_CATEGORIES,
  CUSTOMER_STATUSES,
  EXCEPTION_CATEGORIES,
  EXCEPTION_SEVERITIES,
  EXCEPTION_STATUSES,
  LOAN_STATUSES,
  RECONCILIATION_STATUSES,
  REPORTING_TIME_ZONE,
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
} from "../libs/banking-rules.js";
import { pesewasDecimal, toCsv } from "../libs/csv.js";
import { recordBankingEvent } from "./banking-audit.service.js";
import { getSettings } from "./settings.service.js";

/**
 * Phase 9F centralised reports. Every figure is aggregated in PostgreSQL in
 * integer pesewas inside one read-only REPEATABLE READ transaction, so the
 * summary, chart and rows of a report (and its CSV) come from one snapshot.
 *
 * Accounting rules (consistent with ledger.service and loan.service):
 * - Posted financial movements come only from ledger journals, dated by
 *   posted_at; pending and rejected transactions never count as posted.
 * - An approved collection counts once ("approved" or later "reversed");
 *   a reversal is its own compensating journal, so both stay visible.
 * - A rejected original that has a correction is superseded: the physical
 *   collection is counted once, through the correction.
 * - Loan disbursements are not collections; repayments split into principal
 *   and interest only through approved allocations.
 * - Arrears are unpaid amounts of instalments due before the report date,
 *   never the whole outstanding balance.
 * - Periods are Africa/Accra business dates: start inclusive at local
 *   midnight, end exclusive at the following midnight.
 * Prototype operational reports, not certified financial statements.
 */

const OFFICE = ["administrator", "bank_officer"];
const OWN = ["administrator", "bank_officer", "collector"];
const MAX_RANGE_DAYS = 366;
export const EXPORT_LIMIT = 5000;
const PROTOTYPE_NOTICE = "Academic prototype report from operational records. Not a certified financial statement.";

/* ------------------------------------------------------------ helpers -- */

const n = (v) => Number(v ?? 0);
const card = (key, label, value, kind = "count", hint) => ({ key, label, value: n(value), kind, ...(hint ? { hint } : {}) });
const one = async (tx, query) => (await tx.execute(query)).rows[0];
const all = async (tx, query) => (await tx.execute(query)).rows;
const and = (...parts) => {
  const present = parts.filter(Boolean);
  return present.length ? sql.join(present, sql` and `) : sql`true`;
};
const eqIf = (column, value) => (value === undefined || value === "" ? null : sql`${column} = ${value}`);
const inPeriod = (column, p) => sql`${column} >= ${p.start} and ${column} < ${p.end}`;
const userNameOf = (column) => sql`(select name from "user" u where u.id = ${column})`;
const maskedAccount = (column) => sql`'••••' || right(${column}, 4)`;
/** Correction chain: rows that were later superseded by a correction are not separate physical collections. */
const notSuperseded = (alias) => sql`not exists (select 1 from bank_transaction sup where sup.corrects_transaction_id = ${sql.raw(alias)}.id)`;

function bucket(column, granularity, isDate = false) {
  const local = isDate ? column : sql`(${column} at time zone ${REPORTING_TIME_ZONE})`;
  if (granularity === "monthly") return sql`to_char(date_trunc('month', ${local}), 'YYYY-MM')`;
  if (granularity === "weekly") return sql`to_char(date_trunc('week', ${local}), 'YYYY-MM-DD')`;
  return sql`to_char(${local}, 'YYYY-MM-DD')`;
}

/** Merges per-bucket query rows ({ bucket, key: value }) into one ordered series. */
function series(granularity, keys, ...sets) {
  const points = new Map();
  for (const rows of sets) for (const row of rows) {
    const point = points.get(row.bucket) ?? { period: row.bucket, values: Object.fromEntries(keys.map((k) => [k.key, 0])) };
    for (const k of keys) if (row[k.key] !== undefined) point.values[k.key] += n(row[k.key]);
    points.set(row.bucket, point);
  }
  return { granularity, keys, points: [...points.values()].sort((a, b) => a.period.localeCompare(b.period)) };
}

const breakdown = (key, title, rows, kind = "count") => ({ key, title, kind, items: rows.map((r) => ({ label: r.label ?? "—", count: n(r.count), ...(r.amount !== undefined ? { amountPesewas: n(r.amount) } : {}) })) });

/* --------------------------------------------------------- validation -- */

const isoDate = z.iso.date();
export const reportQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    granularity: z.enum(["daily", "weekly", "monthly"]).default("daily"),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.enum(["newest", "oldest", "amount_desc"]).default("newest"),
    format: z.enum(["json", "csv"]).default("json"),
    type: z.string().regex(/^[a-z_]{1,40}$/).optional(),
    status: z.string().regex(/^[a-z_]{1,40}$/).optional(),
    method: z.enum(COLLECTION_METHODS).optional(),
    accountType: z.enum(ACCOUNT_TYPES).optional(),
    category: z.string().regex(/^[a-z_]{1,40}$/).optional(),
    severity: z.enum(EXCEPTION_SEVERITIES).optional(),
    collectorId: z.string().min(1).max(64).optional(),
    customerId: z.uuid().optional(),
  })
  .strict();

export const reportParamsSchema = z.object({ report: z.string().regex(/^[a-z_]{1,30}$/) }).strict();

/* ------------------------------------------------------------ reports -- */

const TX_COLLECTION_TYPES = sql`('field_collection', 'deposit', 'loan_repayment')`;

const REPORTS = {
  overview: {
    roles: OFFICE,
    title: "Overview",
    basis: "Period figures use collection dates (operational) and ledger posting times (financial); positions are as of the end of the period.",
    filters: [],
    columns: [],
    async build(tx, { p, g }) {
      const r = await one(
        tx,
        sql`select
          (select count(*) from customer where created_at < ${p.end}) as customers,
          (select count(*) from bank_account where created_at < ${p.end}) as accounts,
          (select coalesce(sum(case when direction = 'credit' then amount_pesewas else -amount_pesewas end), 0) from ledger_posting where ledger_account = 'customer_deposits' and posted_at < ${p.end}) as deposits,
          (select coalesce(sum(t.amount_pesewas), 0) from bank_transaction t where t.channel = 'field' and t.type in ${TX_COLLECTION_TYPES} and ${inPeriod(sql`t.collected_at`, p)} and ${notSuperseded("t")}) as recorded,
          (select coalesce(sum(t.amount_pesewas), 0) from ledger_journal j join bank_transaction t on t.id = j.transaction_id where j.kind = 'collection' and ${inPeriod(sql`j.posted_at`, p)}) as posted_collections,
          (select coalesce(sum(t.amount_pesewas), 0) from ledger_journal j join bank_transaction t on t.id = j.transaction_id where j.kind = 'reversal' and ${inPeriod(sql`j.posted_at`, p)}) as posted_reversals,
          (select coalesce(sum(t.amount_pesewas), 0) from ledger_journal j join bank_transaction t on t.id = j.transaction_id where j.kind = 'loan_repayment' and ${inPeriod(sql`j.posted_at`, p)}) as posted_repayments,
          (select count(*) from bank_transaction where status = 'pending_verification') as pending_reviews,
          (select count(*) from reconciliation_batch where status in ('submitted', 'under_review')) as pending_batches,
          (select count(*) from operational_exception where status <> 'resolved') as open_exceptions`,
      );
      const loans = await loanPosition(tx, p, null);
      const recorded = await all(tx, sql`select ${bucket(sql`t.collected_at`, g)} as bucket, sum(t.amount_pesewas) as recorded from bank_transaction t where t.channel = 'field' and t.type in ${TX_COLLECTION_TYPES} and ${inPeriod(sql`t.collected_at`, p)} and ${notSuperseded("t")} group by 1`);
      const posted = await all(tx, sql`select ${bucket(sql`j.posted_at`, g)} as bucket, sum(t.amount_pesewas) as posted from ledger_journal j join bank_transaction t on t.id = j.transaction_id where j.kind in ('collection', 'loan_repayment') and ${inPeriod(sql`j.posted_at`, p)} group by 1`);
      return {
        summary: [
          card("customers", "Customers (end of period)", r.customers),
          card("accounts", "Bank accounts (end of period)", r.accounts),
          card("deposits", "Ledger deposit balance (end of period)", r.deposits, "money"),
          card("recorded", "Field collections recorded", r.recorded, "money", "Gross, by collection date"),
          card("postedCollections", "Deposit collections posted", r.posted_collections, "money", "Approved, by posting time"),
          card("postedReversals", "Reversals posted", r.posted_reversals, "money"),
          card("postedRepayments", "Loan repayments posted", r.posted_repayments, "money"),
          card("outstandingPrincipal", "Outstanding loan principal", loans.outstandingPrincipal, "money"),
          card("arrears", "Loan arrears", loans.arrears, "money", "Unpaid instalments due before the end date"),
          card("pendingReviews", "Transactions pending review (now)", r.pending_reviews),
          card("pendingBatches", "Declarations awaiting reconciliation (now)", r.pending_batches),
          card("openExceptions", "Open exceptions (now)", r.open_exceptions),
        ],
        series: series(g, [{ key: "recorded", label: "Recorded (gross)" }, { key: "posted", label: "Posted (approved)" }], recorded, posted),
      };
    },
  },

  transactions: {
    roles: OFFICE,
    title: "Transactions",
    basis: "Rows and status counts use the server submission time. Posted amounts use the ledger posting time and ignore the status filter.",
    filters: ["type", "status", "collectorId", "customerId", "accountType"],
    statuses: TRANSACTION_STATUSES,
    types: TRANSACTION_TYPES,
    sorts: { newest: sql`t.submitted_at desc, t.id desc`, oldest: sql`t.submitted_at asc, t.id asc`, amount_desc: sql`t.amount_pesewas desc, t.id` },
    columns: [
      { key: "reference", label: "Reference" },
      { key: "submittedAt", label: "Submitted", kind: "datetime" },
      { key: "type", label: "Type" },
      { key: "status", label: "Status" },
      { key: "amountPesewas", label: "Amount (GHS)", kind: "money" },
      { key: "customerReference", label: "Customer" },
      { key: "account", label: "Account" },
      { key: "collectorName", label: "Collector" },
      { key: "reviewedAt", label: "Decided", kind: "datetime" },
    ],
    rowSelect: sql`t.id, t.reference, t.submitted_at as "submittedAt", t.type, t.status, t.amount_pesewas as "amountPesewas", c.reference as "customerReference", ${maskedAccount(sql`a.account_number`)} as account, ${userNameOf(sql`t.collector_id`)} as "collectorName", t.reviewed_at as "reviewedAt"`,
    async build(tx, { p, f, g }) {
      const filters = [eqIf(sql`t.type`, f.type), eqIf(sql`t.collector_id`, f.collectorId), eqIf(sql`t.customer_id`, f.customerId), eqIf(sql`a.type`, f.accountType)];
      const base = sql`from bank_transaction t join bank_account a on a.id = t.account_id join customer c on c.id = t.customer_id`;
      const where = and(inPeriod(sql`t.submitted_at`, p), eqIf(sql`t.status`, f.status), ...filters);
      const s = await one(
        tx,
        sql`select count(*) as count, coalesce(sum(t.amount_pesewas), 0) as amount,
          count(*) filter (where t.status = 'pending_verification') as pending, coalesce(sum(t.amount_pesewas) filter (where t.status = 'pending_verification'), 0) as pending_amount,
          count(*) filter (where t.status = 'rejected') as rejected, coalesce(sum(t.amount_pesewas) filter (where t.status = 'rejected'), 0) as rejected_amount,
          count(*) filter (where t.status in ('approved', 'reversed')) as approved, coalesce(sum(t.amount_pesewas) filter (where t.status in ('approved', 'reversed')), 0) as approved_amount,
          count(*) filter (where t.type = 'reversal') as reversals
          ${base} where ${where}`,
      );
      const postedWhere = and(inPeriod(sql`j.posted_at`, p), ...filters);
      const posted = await all(tx, sql`select j.kind as label, count(*) as count, sum(t.amount_pesewas) as amount from ledger_journal j join bank_transaction t on t.id = j.transaction_id join bank_account a on a.id = t.account_id where ${postedWhere} group by j.kind order by j.kind`);
      const byKind = Object.fromEntries(posted.map((r) => [r.label, n(r.amount)]));
      return {
        summary: [
          card("submitted", "Transactions submitted", s.count),
          card("submittedAmount", "Submitted amount", s.amount, "money"),
          card("pending", "Pending verification", s.pending),
          card("pendingAmount", "Pending amount (not posted)", s.pending_amount, "money"),
          card("rejected", "Rejected", s.rejected),
          card("approvedAmount", "Approved amount (incl. later reversed)", s.approved_amount, "money"),
          card("reversals", "Reversal transactions", s.reversals),
          card("postedCollections", "Posted deposit collections", byKind.collection, "money", "Ledger posting time"),
          card("postedReversals", "Posted reversals", byKind.reversal, "money"),
          card("postedDisbursements", "Posted loan disbursements", byKind.loan_disbursement, "money"),
          card("postedRepayments", "Posted loan repayments", byKind.loan_repayment, "money"),
        ],
        breakdowns: [
          breakdown("type", "By transaction type", await all(tx, sql`select t.type as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by t.type order by count(*) desc`), "money"),
          breakdown("status", "By status", await all(tx, sql`select t.status as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by t.status order by count(*) desc`), "money"),
          breakdown("posted", "Posted journals by kind", posted, "money"),
        ],
        series: series(
          g,
          [{ key: "submitted", label: "Submitted" }, { key: "posted", label: "Posted" }],
          await all(tx, sql`select ${bucket(sql`t.submitted_at`, g)} as bucket, sum(t.amount_pesewas) as submitted ${base} where ${where} group by 1`),
          await all(tx, sql`select ${bucket(sql`j.posted_at`, g)} as bucket, sum(t.amount_pesewas) as posted from ledger_journal j join bank_transaction t on t.id = j.transaction_id join bank_account a on a.id = t.account_id where ${postedWhere} group by 1`),
        ),
        from: sql`${base} where ${where}`,
      };
    },
  },

  collections: {
    roles: OWN,
    title: "Collections",
    basis: "Field collections by Africa/Accra collection date. Superseded originals are counted once through their correction. Cash loan repayments count as physical cash; they never touch deposit balances.",
    filters: ["status", "method", "collectorId", "customerId"],
    statuses: TRANSACTION_STATUSES,
    sorts: { newest: sql`t.collected_at desc, t.id desc`, oldest: sql`t.collected_at asc, t.id asc`, amount_desc: sql`t.amount_pesewas desc, t.id` },
    columns: [
      { key: "reference", label: "Reference" },
      { key: "collectedAt", label: "Collected", kind: "datetime" },
      { key: "type", label: "Type" },
      { key: "method", label: "Method" },
      { key: "status", label: "Status" },
      { key: "amountPesewas", label: "Amount (GHS)", kind: "money" },
      { key: "customerReference", label: "Customer" },
      { key: "collectorName", label: "Collector" },
      { key: "correctsReference", label: "Corrects" },
    ],
    rowSelect: sql`t.id, t.reference, t.collected_at as "collectedAt", t.type, t.collection_method as method, t.status, t.amount_pesewas as "amountPesewas", c.reference as "customerReference", ${userNameOf(sql`t.collector_id`)} as "collectorName", (select o.reference from bank_transaction o where o.id = t.corrects_transaction_id) as "correctsReference"`,
    async build(tx, { p, f, g }) {
      const base = sql`from bank_transaction t join customer c on c.id = t.customer_id`;
      const scope = and(sql`t.channel = 'field'`, sql`t.type in ${TX_COLLECTION_TYPES}`, notSuperseded("t"), eqIf(sql`t.collection_method`, f.method), eqIf(sql`t.collector_id`, f.collectorId), eqIf(sql`t.customer_id`, f.customerId));
      const where = and(inPeriod(sql`t.collected_at`, p), scope, eqIf(sql`t.status`, f.status));
      const s = await one(
        tx,
        sql`select count(*) as count, coalesce(sum(t.amount_pesewas), 0) as amount,
          coalesce(sum(t.amount_pesewas) filter (where t.status in ('approved', 'reversed')), 0) as approved,
          coalesce(sum(t.amount_pesewas) filter (where t.status = 'reversed'), 0) as reversed,
          count(*) filter (where t.status = 'pending_verification') as pending, coalesce(sum(t.amount_pesewas) filter (where t.status = 'pending_verification'), 0) as pending_amount,
          count(*) filter (where t.status = 'rejected') as rejected, coalesce(sum(t.amount_pesewas) filter (where t.status = 'rejected'), 0) as rejected_amount,
          coalesce(sum(t.amount_pesewas) filter (where t.collection_method = 'cash'), 0) as cash,
          coalesce(sum(t.amount_pesewas) filter (where t.collection_method = 'cash' and t.type = 'loan_repayment'), 0) as cash_repayments
          ${base} where ${where}`,
      );
      const collectorScope = f.collectorId ? sql`collector_id = ${f.collectorId}` : sql`true`;
      const v = await one(
        tx,
        sql`select (select count(*) from field_visit where ${collectorScope} and ${inPeriod(sql`visited_at`, p)}) as visits,
          (select count(*) from field_assignment where ${collectorScope} and status <> 'cancelled' and scheduled_for between ${p.from}::date and ${p.to}::date) as scheduled,
          (select count(*) from field_assignment where ${collectorScope} and status = 'completed' and scheduled_for between ${p.from}::date and ${p.to}::date) as completed`,
      );
      return {
        summary: [
          card("recorded", "Collections recorded", s.count),
          card("recordedAmount", "Gross recorded amount", s.amount, "money"),
          card("approvedAmount", "Approved amount", s.approved, "money", "Includes amounts later reversed"),
          card("netPosted", "Net posted (approved − reversed)", n(s.approved) - n(s.reversed), "money"),
          card("pendingAmount", "Pending verification", s.pending_amount, "money", `${n(s.pending)} item(s)`),
          card("rejectedAmount", "Rejected (no correction)", s.rejected_amount, "money", `${n(s.rejected)} item(s)`),
          card("cash", "Physical cash collected", s.cash, "money"),
          card("cashRepayments", "Cash loan repayments", s.cash_repayments, "money"),
          card("visits", "Field visits recorded", v.visits),
          card("completion", "Assignments completed", v.completed, "count", `of ${n(v.scheduled)} scheduled`),
        ],
        breakdowns: [
          breakdown("method", "By collection method", await all(tx, sql`select t.collection_method as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by 1 order by 1`), "money"),
          breakdown("status", "By status", await all(tx, sql`select t.status as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by 1 order by 2 desc`), "money"),
          breakdown("type", "By type", await all(tx, sql`select t.type as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by 1 order by 2 desc`), "money"),
        ],
        series: series(
          g,
          [{ key: "recorded", label: "Recorded" }, { key: "approved", label: "Approved" }],
          await all(tx, sql`select ${bucket(sql`t.collected_at`, g)} as bucket, sum(t.amount_pesewas) as recorded, coalesce(sum(t.amount_pesewas) filter (where t.status in ('approved', 'reversed')), 0) as approved ${base} where ${where} group by 1`),
        ),
        from: sql`${base} where ${where}`,
      };
    },
  },

  customers: {
    roles: OFFICE,
    title: "Customers",
    basis: "Registrations by server creation time; totals as of the end of the period. Status and KYC counts show the current state.",
    filters: ["status", "category", "collectorId"],
    statuses: CUSTOMER_STATUSES,
    categories: CUSTOMER_CATEGORIES,
    sorts: { newest: sql`c.created_at desc, c.id desc`, oldest: sql`c.created_at asc, c.id asc`, amount_desc: sql`c.created_at desc, c.id desc` },
    columns: [
      { key: "reference", label: "Reference" },
      { key: "fullName", label: "Name" },
      { key: "status", label: "Status" },
      { key: "kycStatus", label: "KYC" },
      { key: "category", label: "Category" },
      { key: "area", label: "Area" },
      { key: "portalLinked", label: "Portal linked" },
      { key: "createdAt", label: "Registered", kind: "datetime" },
    ],
    rowSelect: sql`c.id, c.reference, c.full_name as "fullName", c.status, coalesce(k.status, 'not_submitted') as "kycStatus", c.category, c.area, case when c.portal_user_id is null then 'No' else 'Yes' end as "portalLinked", c.created_at as "createdAt"`,
    async build(tx, { p, f, g }) {
      const base = sql`from customer c left join customer_kyc k on k.customer_id = c.id`;
      const where = and(sql`c.created_at < ${p.end}`, eqIf(sql`c.status`, f.status), eqIf(sql`c.category`, f.category), eqIf(sql`c.assigned_collector_id`, f.collectorId));
      const s = await one(
        tx,
        sql`select count(*) as total, count(*) filter (where ${inPeriod(sql`c.created_at`, p)}) as registered,
          count(*) filter (where c.status = 'active') as active, count(*) filter (where c.status = 'inactive') as inactive,
          count(*) filter (where c.status = 'pending_kyc') as pending_kyc, count(*) filter (where c.status = 'archived') as archived,
          count(*) filter (where k.status = 'verified') as kyc_verified, count(*) filter (where k.status = 'submitted') as kyc_submitted,
          count(*) filter (where c.portal_linked_at < ${p.end}) as portal_linked
          ${base} where ${where}`,
      );
      return {
        summary: [
          card("total", "Registered customers (end of period)", s.total),
          card("registered", "Registered in period", s.registered),
          card("active", "Active", s.active),
          card("inactive", "Inactive", s.inactive),
          card("pendingKyc", "Pending KYC", s.pending_kyc),
          card("kycVerified", "KYC verified", s.kyc_verified),
          card("kycSubmitted", "KYC awaiting review", s.kyc_submitted),
          card("portalLinked", "Portal accounts linked", s.portal_linked),
        ],
        breakdowns: [
          breakdown("category", "By category", await all(tx, sql`select c.category as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc`)),
          breakdown("area", "By operating area (top 10)", await all(tx, sql`select c.area as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc limit 10`)),
          breakdown("kyc", "By KYC status", await all(tx, sql`select coalesce(k.status, 'not_submitted') as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc`)),
        ],
        series: series(g, [{ key: "registered", label: "Registrations" }], await all(tx, sql`select ${bucket(sql`c.created_at`, g)} as bucket, count(*) as registered ${base} where ${where} and ${inPeriod(sql`c.created_at`, p)} group by 1`)),
        from: sql`${base} where ${where}`,
      };
    },
  },

  accounts: {
    roles: OFFICE,
    title: "Bank accounts",
    basis: "Balances are ledger-derived (approved postings only) as of the end of the period; credits and debits are postings inside the period. Statuses are current.",
    filters: ["status", "accountType", "customerId"],
    statuses: ACCOUNT_STATUSES,
    sorts: { newest: sql`a.created_at desc, a.id desc`, oldest: sql`a.created_at asc, a.id asc`, amount_desc: sql`"balancePesewas" desc, a.id` },
    columns: [
      { key: "account", label: "Account" },
      { key: "type", label: "Type" },
      { key: "status", label: "Status" },
      { key: "customerReference", label: "Customer" },
      { key: "openedOn", label: "Opened", kind: "date" },
      { key: "creditsPesewas", label: "Credits in period (GHS)", kind: "money" },
      { key: "debitsPesewas", label: "Debits in period (GHS)", kind: "money" },
      { key: "balancePesewas", label: "Balance at end (GHS)", kind: "money" },
    ],
    async build(tx, { p, f, g }) {
      const base = sql`from bank_account a join customer c on c.id = a.customer_id
        left join lateral (
          select coalesce(sum(case when lp.direction = 'credit' then lp.amount_pesewas else -lp.amount_pesewas end) filter (where lp.posted_at < ${p.end}), 0) as balance,
                 coalesce(sum(lp.amount_pesewas) filter (where lp.direction = 'credit' and ${inPeriod(sql`lp.posted_at`, p)}), 0) as credits,
                 coalesce(sum(lp.amount_pesewas) filter (where lp.direction = 'debit' and ${inPeriod(sql`lp.posted_at`, p)}), 0) as debits
          from ledger_posting lp where lp.bank_account_id = a.id
        ) bal on true`;
      const where = and(sql`a.created_at < ${p.end}`, eqIf(sql`a.status`, f.status), eqIf(sql`a.type`, f.accountType), eqIf(sql`a.customer_id`, f.customerId));
      const s = await one(
        tx,
        sql`select count(*) as total, count(*) filter (where a.opened_on between ${p.from}::date and ${p.to}::date) as opened,
          coalesce(sum(bal.balance), 0) as balance, coalesce(sum(bal.credits), 0) as credits, coalesce(sum(bal.debits), 0) as debits
          ${base} where ${where}`,
      );
      const postingScope = and(inPeriod(sql`lp.posted_at`, p), sql`lp.ledger_account = 'customer_deposits'`, eqIf(sql`a.status`, f.status), eqIf(sql`a.type`, f.accountType), eqIf(sql`a.customer_id`, f.customerId));
      return {
        summary: [
          card("total", "Accounts (end of period)", s.total),
          card("opened", "Opened in period", s.opened),
          card("balance", "Ledger deposit balance (end of period)", s.balance, "money"),
          card("credits", "Deposit credits in period", s.credits, "money"),
          card("debits", "Compensating debits in period", s.debits, "money", "Reversals"),
        ],
        breakdowns: [
          breakdown("type", "By account type (balance at end)", await all(tx, sql`select a.type as label, count(*) as count, sum(bal.balance) as amount ${base} where ${where} group by 1 order by 1`), "money"),
          breakdown("status", "By current status", await all(tx, sql`select a.status as label, count(*) as count, sum(bal.balance) as amount ${base} where ${where} group by 1 order by 2 desc`), "money"),
        ],
        series: series(
          g,
          [{ key: "credits", label: "Credits" }, { key: "debits", label: "Debits" }],
          await all(
            tx,
            sql`select ${bucket(sql`lp.posted_at`, g)} as bucket, coalesce(sum(lp.amount_pesewas) filter (where lp.direction = 'credit'), 0) as credits, coalesce(sum(lp.amount_pesewas) filter (where lp.direction = 'debit'), 0) as debits
              from ledger_posting lp join bank_account a on a.id = lp.bank_account_id where ${postingScope} group by 1`,
          ),
        ),
        from: sql`${base} where ${where}`,
      };
    },
    rowSelect: sql`a.id, ${maskedAccount(sql`a.account_number`)} as account, a.type, a.status, c.reference as "customerReference", a.opened_on::text as "openedOn", bal.credits as "creditsPesewas", bal.debits as "debitsPesewas", bal.balance as "balancePesewas"`,
  },

  loans: {
    roles: OFFICE,
    title: "Loans",
    basis: "Decisions, disbursements, repayments and completions inside the period; outstanding balances and arrears as of the end date (arrears = unpaid instalments due before it). Simplified demonstration terms.",
    filters: ["status", "customerId"],
    statuses: LOAN_STATUSES,
    sorts: { newest: sql`l.created_at desc, l.id desc`, oldest: sql`l.created_at asc, l.id asc`, amount_desc: sql`coalesce(l.approved_principal_pesewas, l.requested_principal_pesewas) desc, l.id` },
    columns: [
      { key: "reference", label: "Loan" },
      { key: "customerReference", label: "Customer" },
      { key: "status", label: "Status (current)" },
      { key: "principalPesewas", label: "Principal (GHS)", kind: "money" },
      { key: "disbursedOn", label: "Disbursed", kind: "date" },
      { key: "outstandingPrincipalPesewas", label: "Outstanding principal (GHS)", kind: "money" },
      { key: "remainingInterestPesewas", label: "Remaining interest (GHS)", kind: "money" },
      { key: "arrearsPesewas", label: "Arrears (GHS)", kind: "money" },
    ],
    async build(tx, { p, f, g }) {
      const scope = and(sql`true`, eqIf(sql`l.status`, f.status), eqIf(sql`l.customer_id`, f.customerId));
      const s = await one(
        tx,
        sql`select
          count(*) filter (where ${inPeriod(sql`l.submitted_at`, p)}) as submitted,
          count(*) filter (where l.review_decision = 'approved' and ${inPeriod(sql`l.reviewed_at`, p)}) as approved,
          count(*) filter (where l.review_decision = 'rejected' and ${inPeriod(sql`l.reviewed_at`, p)}) as rejected,
          count(*) filter (where l.status in ('approved', 'pending_disbursement')) as awaiting,
          coalesce(sum(l.approved_principal_pesewas) filter (where ${inPeriod(sql`l.disbursed_at`, p)}), 0) as disbursed,
          count(*) filter (where ${inPeriod(sql`l.completed_at`, p)}) as completed
          from loan l where ${scope}`,
      );
      const repaid = await one(
        tx,
        sql`select count(distinct ra.transaction_id) as count, coalesce(sum(ra.principal_pesewas), 0) as principal, coalesce(sum(ra.interest_pesewas), 0) as interest
          from loan_repayment_allocation ra join loan l on l.id = ra.loan_id where ${inPeriod(sql`ra.allocated_at`, p)} and ${scope}`,
      );
      const position = await loanPosition(tx, p, scope);
      return {
        summary: [
          card("submitted", "Applications submitted", s.submitted),
          card("approved", "Applications approved", s.approved),
          card("rejected", "Applications rejected", s.rejected),
          card("awaiting", "Awaiting disbursement (now)", s.awaiting),
          card("disbursed", "Principal disbursed", s.disbursed, "money"),
          card("outstandingPrincipal", "Outstanding principal (end)", position.outstandingPrincipal, "money"),
          card("remainingInterest", "Remaining contractual interest (end)", position.remainingInterest, "money"),
          card("repayments", "Approved repayments", repaid.count),
          card("principalRecovered", "Principal recovered", repaid.principal, "money"),
          card("interestReceived", "Interest received", repaid.interest, "money", "Interest component of approved repayments only"),
          card("arrears", "Overdue instalment amounts (end)", position.arrears, "money", `${position.overdueInstallments} instalment(s)`),
          card("completed", "Loans fully repaid", s.completed),
        ],
        breakdowns: [breakdown("status", "By current status", await all(tx, sql`select l.status as label, count(*) as count, sum(coalesce(l.approved_principal_pesewas, l.requested_principal_pesewas)) as amount from loan l where ${scope} group by 1 order by 2 desc`), "money")],
        series: series(
          g,
          [{ key: "disbursed", label: "Disbursed" }, { key: "repaid", label: "Repaid (principal + interest)" }],
          await all(tx, sql`select ${bucket(sql`l.disbursed_at`, g)} as bucket, sum(l.approved_principal_pesewas) as disbursed from loan l where ${inPeriod(sql`l.disbursed_at`, p)} and ${scope} group by 1`),
          await all(tx, sql`select ${bucket(sql`ra.allocated_at`, g)} as bucket, sum(ra.principal_pesewas + ra.interest_pesewas) as repaid from loan_repayment_allocation ra join loan l on l.id = ra.loan_id where ${inPeriod(sql`ra.allocated_at`, p)} and ${scope} group by 1`),
        ),
        from: sql`from loan l join customer c on c.id = l.customer_id
          left join lateral (
            select coalesce(sum(s.principal_pesewas - coalesce(pd.p, 0)), 0) as open_p, coalesce(sum(s.interest_pesewas - coalesce(pd.i, 0)), 0) as open_i,
                   coalesce(sum(s.total_pesewas - coalesce(pd.p, 0) - coalesce(pd.i, 0)) filter (where s.due_date < ${p.to}::date), 0) as arrears
            from loan_installment s
            left join (select installment_id, sum(principal_pesewas) as p, sum(interest_pesewas) as i from loan_repayment_allocation where allocated_at < ${p.end} group by installment_id) pd on pd.installment_id = s.id
            where s.loan_id = l.id and l.disbursed_at < ${p.end}
          ) pos on true
          where l.created_at < ${p.end} and ${scope}`,
      };
    },
    rowSelect: sql`l.id, l.reference, c.reference as "customerReference", l.status, coalesce(l.approved_principal_pesewas, l.requested_principal_pesewas) as "principalPesewas", l.disbursed_on::text as "disbursedOn", pos.open_p as "outstandingPrincipalPesewas", pos.open_i as "remainingInterestPesewas", pos.arrears as "arrearsPesewas"`,
  },

  repayments: {
    roles: OFFICE,
    title: "Loan repayments",
    basis: "Repayments by server submission time. Principal and interest come only from approved allocations; pending repayments never reduce a loan.",
    filters: ["status", "method", "collectorId", "customerId"],
    statuses: TRANSACTION_STATUSES,
    sorts: { newest: sql`t.submitted_at desc, t.id desc`, oldest: sql`t.submitted_at asc, t.id asc`, amount_desc: sql`t.amount_pesewas desc, t.id` },
    columns: [
      { key: "reference", label: "Reference" },
      { key: "loanReference", label: "Loan" },
      { key: "submittedAt", label: "Submitted", kind: "datetime" },
      { key: "method", label: "Method" },
      { key: "status", label: "Status" },
      { key: "amountPesewas", label: "Amount (GHS)", kind: "money" },
      { key: "principalPesewas", label: "Principal (GHS)", kind: "money" },
      { key: "interestPesewas", label: "Interest (GHS)", kind: "money" },
      { key: "collectorName", label: "Collector" },
    ],
    async build(tx, { p, f, g }) {
      const base = sql`from bank_transaction t join loan l on l.id = t.loan_id
        left join (select transaction_id, sum(principal_pesewas) as p, sum(interest_pesewas) as i from loan_repayment_allocation group by transaction_id) ra on ra.transaction_id = t.id`;
      const where = and(sql`t.type = 'loan_repayment'`, inPeriod(sql`t.submitted_at`, p), notSuperseded("t"), eqIf(sql`t.status`, f.status), eqIf(sql`t.collection_method`, f.method), eqIf(sql`t.collector_id`, f.collectorId), eqIf(sql`t.customer_id`, f.customerId));
      const s = await one(
        tx,
        sql`select count(*) as count, coalesce(sum(t.amount_pesewas), 0) as amount,
          coalesce(sum(t.amount_pesewas) filter (where t.status = 'approved'), 0) as approved, count(*) filter (where t.status = 'approved') as approved_count,
          coalesce(sum(t.amount_pesewas) filter (where t.status = 'pending_verification'), 0) as pending, coalesce(sum(t.amount_pesewas) filter (where t.status = 'rejected'), 0) as rejected,
          coalesce(sum(ra.p), 0) as principal, coalesce(sum(ra.i), 0) as interest,
          coalesce(sum(t.amount_pesewas) filter (where t.collection_method = 'cash'), 0) as cash
          ${base} where ${where}`,
      );
      return {
        summary: [
          card("submitted", "Repayments submitted", s.count),
          card("submittedAmount", "Submitted amount", s.amount, "money"),
          card("approvedAmount", "Approved amount", s.approved, "money", `${n(s.approved_count)} repayment(s)`),
          card("principal", "Principal recovered", s.principal, "money"),
          card("interest", "Interest received", s.interest, "money"),
          card("pending", "Pending verification", s.pending, "money"),
          card("rejected", "Rejected", s.rejected, "money"),
          card("cash", "Collected in cash", s.cash, "money"),
        ],
        breakdowns: [breakdown("method", "By method", await all(tx, sql`select t.collection_method as label, count(*) as count, sum(t.amount_pesewas) as amount ${base} where ${where} group by 1 order by 1`), "money")],
        series: series(g, [{ key: "submitted", label: "Submitted" }, { key: "approved", label: "Approved" }], await all(tx, sql`select ${bucket(sql`t.submitted_at`, g)} as bucket, sum(t.amount_pesewas) as submitted, coalesce(sum(t.amount_pesewas) filter (where t.status = 'approved'), 0) as approved ${base} where ${where} group by 1`)),
        from: sql`${base} where ${where}`,
      };
    },
    rowSelect: sql`t.id, t.reference, l.reference as "loanReference", t.submitted_at as "submittedAt", t.collection_method as method, t.status, t.amount_pesewas as "amountPesewas", coalesce(ra.p, 0) as "principalPesewas", coalesce(ra.i, 0) as "interestPesewas", ${userNameOf(sql`t.collector_id`)} as "collectorName"`,
  },

  collectors: {
    roles: OFFICE,
    title: "Collector performance",
    basis: "Field work inside the period by Africa/Accra dates (collections by collection date, assignments by scheduled date). Counts are operational, not staff evaluations.",
    filters: ["collectorId"],
    sorts: { newest: sql`"recordedPesewas" desc, u.name`, oldest: sql`u.name asc`, amount_desc: sql`"recordedPesewas" desc, u.name` },
    columns: [
      { key: "name", label: "Collector" },
      { key: "status", label: "Account status" },
      { key: "scheduled", label: "Assignments scheduled", kind: "count" },
      { key: "completed", label: "Completed", kind: "count" },
      { key: "visits", label: "Visits", kind: "count" },
      { key: "collections", label: "Collections", kind: "count" },
      { key: "recordedPesewas", label: "Recorded (GHS)", kind: "money" },
      { key: "approvedPesewas", label: "Approved (GHS)", kind: "money" },
      { key: "pendingPesewas", label: "Pending (GHS)", kind: "money" },
      { key: "rejected", label: "Rejected", kind: "count" },
      { key: "declarations", label: "Declarations", kind: "count" },
    ],
    async build(tx, { p, f }) {
      const base = sql`from "user" u
        left join lateral (
          select count(*) filter (where status <> 'cancelled') as scheduled, count(*) filter (where status = 'completed') as completed
          from field_assignment fa where fa.collector_id = u.id and fa.scheduled_for between ${p.from}::date and ${p.to}::date
        ) asg on true
        left join lateral (select count(*) as visits from field_visit fv where fv.collector_id = u.id and ${inPeriod(sql`fv.visited_at`, p)}) vis on true
        left join lateral (
          select count(*) as collections, coalesce(sum(t.amount_pesewas), 0) as recorded,
                 coalesce(sum(t.amount_pesewas) filter (where t.status in ('approved', 'reversed')), 0) as approved,
                 coalesce(sum(t.amount_pesewas) filter (where t.status = 'pending_verification'), 0) as pending,
                 count(*) filter (where t.status = 'rejected') as rejected
          from bank_transaction t
          where t.collector_id = u.id and t.channel = 'field' and t.type in ${TX_COLLECTION_TYPES} and ${inPeriod(sql`t.collected_at`, p)} and ${notSuperseded("t")}
        ) col on true
        left join lateral (select count(*) as declarations from reconciliation_batch rb where rb.collector_id = u.id and rb.reporting_date between ${p.from}::date and ${p.to}::date) dec on true`;
      const where = and(sql`u.role = 'collector'`, eqIf(sql`u.id`, f.collectorId));
      const s = await one(tx, sql`select count(*) as collectors, coalesce(sum(col.recorded), 0) as recorded, coalesce(sum(col.approved), 0) as approved, coalesce(sum(vis.visits), 0) as visits, coalesce(sum(asg.completed), 0) as completed, coalesce(sum(asg.scheduled), 0) as scheduled ${base} where ${where}`);
      return {
        summary: [
          card("collectors", "Collectors", s.collectors),
          card("recorded", "Recorded collections", s.recorded, "money"),
          card("approved", "Approved collections", s.approved, "money"),
          card("visits", "Field visits", s.visits),
          card("completed", "Assignments completed", s.completed, "count", `of ${n(s.scheduled)} scheduled`),
        ],
        from: sql`${base} where ${where}`,
      };
    },
    rowSelect: sql`u.id, u.name, u.status, asg.scheduled, asg.completed, vis.visits, col.collections, col.recorded as "recordedPesewas", col.approved as "approvedPesewas", col.pending as "pendingPesewas", col.rejected, dec.declarations`,
  },

  reconciliation: {
    roles: OWN,
    title: "Cash reconciliation",
    basis: "Daily cash declarations by Africa/Accra collection date. Shortages and excesses come from discrepancy exceptions and are reported separately; reconciliation never changes a ledger balance.",
    filters: ["status", "collectorId"],
    statuses: RECONCILIATION_STATUSES,
    sorts: { newest: sql`rb.reporting_date desc, rb.submitted_at desc`, oldest: sql`rb.reporting_date asc, rb.submitted_at asc`, amount_desc: sql`rb.declared_pesewas desc, rb.id` },
    columns: [
      { key: "reference", label: "Declaration" },
      { key: "reportingDate", label: "Collection date", kind: "date" },
      { key: "collectorName", label: "Collector" },
      { key: "status", label: "Status" },
      { key: "declaredPesewas", label: "Declared (GHS)", kind: "money" },
      { key: "recordedPesewas", label: "Recorded at declaration (GHS)", kind: "money" },
      { key: "countedPesewas", label: "Counted (GHS)", kind: "money" },
      { key: "shortagePesewas", label: "Shortage (GHS)", kind: "money" },
      { key: "excessPesewas", label: "Excess (GHS)", kind: "money" },
      { key: "openExceptions", label: "Open exceptions", kind: "count" },
    ],
    async build(tx, { p, f }) {
      const base = sql`from reconciliation_batch rb
        left join lateral (select coalesce(sum(i.amount_pesewas), 0) as recorded from reconciliation_batch_item i where i.batch_id = rb.id) it on true
        left join lateral (
          select coalesce(sum(-e.discrepancy_pesewas) filter (where e.discrepancy_pesewas < 0), 0) as shortage,
                 coalesce(sum(e.discrepancy_pesewas) filter (where e.discrepancy_pesewas > 0), 0) as excess,
                 coalesce(sum(-e.discrepancy_pesewas) filter (where e.discrepancy_pesewas < 0 and e.status <> 'resolved'), 0) as open_shortage,
                 coalesce(sum(e.discrepancy_pesewas) filter (where e.discrepancy_pesewas > 0 and e.status <> 'resolved'), 0) as open_excess,
                 count(*) filter (where e.status <> 'resolved') as open_exceptions
          from operational_exception e where e.batch_id = rb.id
        ) ex on true`;
      const where = and(sql`rb.reporting_date between ${p.from}::date and ${p.to}::date`, eqIf(sql`rb.status`, f.status), eqIf(sql`rb.collector_id`, f.collectorId));
      const s = await one(
        tx,
        sql`select count(*) as count, count(*) filter (where rb.status in ('submitted', 'under_review')) as pending,
          count(*) filter (where rb.status = 'matched') as matched, count(*) filter (where rb.status = 'resolved') as resolved,
          count(*) filter (where rb.status = 'discrepancy') as discrepancy, count(*) filter (where rb.status = 'escalated') as escalated,
          coalesce(sum(rb.declared_pesewas), 0) as declared, coalesce(sum(ex.shortage), 0) as shortage, coalesce(sum(ex.excess), 0) as excess,
          coalesce(sum(ex.open_shortage), 0) as open_shortage, coalesce(sum(ex.open_excess), 0) as open_excess, coalesce(sum(ex.open_exceptions), 0) as open_exceptions
          ${base} where ${where}`,
      );
      return {
        summary: [
          card("declarations", "Declarations submitted", s.count),
          card("declared", "Cash declared", s.declared, "money"),
          card("pending", "Awaiting reconciliation", s.pending),
          card("matched", "Matched", s.matched),
          card("resolved", "Resolved", s.resolved),
          card("discrepancy", "Open discrepancies", n(s.discrepancy) + n(s.escalated), "count", `${n(s.escalated)} escalated`),
          card("shortage", "Cash shortages identified", s.shortage, "money"),
          card("excess", "Cash excesses identified", s.excess, "money"),
          card("openShortage", "Unexplained shortages (open)", s.open_shortage, "money"),
          card("openExcess", "Unexplained excesses (open)", s.open_excess, "money"),
          card("openExceptions", "Outstanding reconciliation exceptions", s.open_exceptions),
        ],
        breakdowns: [breakdown("status", "By status", await all(tx, sql`select rb.status as label, count(*) as count, sum(rb.declared_pesewas) as amount ${base} where ${where} group by 1 order by 2 desc`), "money")],
        from: sql`${base} where ${where}`,
      };
    },
    rowSelect: sql`rb.id, rb.reference, rb.reporting_date::text as "reportingDate", ${userNameOf(sql`rb.collector_id`)} as "collectorName", rb.status, rb.declared_pesewas as "declaredPesewas", it.recorded as "recordedPesewas", rb.counted_pesewas as "countedPesewas", ex.shortage as "shortagePesewas", ex.excess as "excessPesewas", ex.open_exceptions as "openExceptions"`,
  },

  exceptions: {
    roles: OFFICE,
    title: "Exceptions",
    basis: "Exceptions raised inside the period (server time); statuses are current. Investigation notes are never included.",
    filters: ["status", "category", "severity"],
    statuses: EXCEPTION_STATUSES,
    categories: EXCEPTION_CATEGORIES,
    sorts: { newest: sql`e.created_at desc, e.id desc`, oldest: sql`e.created_at asc, e.id asc`, amount_desc: sql`abs(coalesce(e.discrepancy_pesewas, 0)) desc, e.id` },
    columns: [
      { key: "reference", label: "Exception" },
      { key: "createdAt", label: "Raised", kind: "datetime" },
      { key: "category", label: "Category" },
      { key: "severity", label: "Severity" },
      { key: "status", label: "Status" },
      { key: "title", label: "Summary" },
      { key: "assigneeName", label: "Responsible officer" },
      { key: "resolvedAt", label: "Resolved", kind: "datetime" },
    ],
    async build(tx, { p, f }) {
      const base = sql`from operational_exception e`;
      const where = and(inPeriod(sql`e.created_at`, p), eqIf(sql`e.status`, f.status), eqIf(sql`e.category`, f.category), eqIf(sql`e.severity`, f.severity));
      const s = await one(
        tx,
        sql`select count(*) as count, count(*) filter (where e.status = 'open') as open, count(*) filter (where e.status = 'investigating') as investigating,
          count(*) filter (where e.status = 'escalated') as escalated, count(*) filter (where e.status = 'resolved') as resolved, count(*) filter (where e.escalated_at is not null) as ever_escalated
          ${base} where ${where}`,
      );
      return {
        summary: [
          card("raised", "Exceptions raised", s.count),
          card("open", "Open", s.open),
          card("investigating", "Under investigation", s.investigating),
          card("escalated", "Escalated (current)", s.escalated, "count", `${n(s.ever_escalated)} escalated at some point`),
          card("resolved", "Resolved", s.resolved),
        ],
        breakdowns: [
          breakdown("category", "By category", await all(tx, sql`select e.category as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc`)),
          breakdown("severity", "By severity", await all(tx, sql`select e.severity as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc`)),
          breakdown("assignee", "By responsible officer", await all(tx, sql`select coalesce(${userNameOf(sql`e.assigned_to`)}, 'Unassigned') as label, count(*) as count ${base} where ${where} group by 1 order by 2 desc limit 15`)),
        ],
        from: sql`${base} where ${where}`,
      };
    },
    rowSelect: sql`e.id, e.reference, e.created_at as "createdAt", e.category, e.severity, e.status, e.title, ${userNameOf(sql`e.assigned_to`)} as "assigneeName", e.resolved_at as "resolvedAt"`,
  },
};

/** Loan position as of the end of the period (disbursed loans; allocations before the end). */
async function loanPosition(tx, p, scope) {
  const r = await one(
    tx,
    sql`with pd as (
        select installment_id, sum(principal_pesewas) as p, sum(interest_pesewas) as i from loan_repayment_allocation where allocated_at < ${p.end} group by installment_id
      ), inst as (
        select s.due_date, s.principal_pesewas - coalesce(pd.p, 0) as open_p, s.interest_pesewas - coalesce(pd.i, 0) as open_i
        from loan_installment s join loan l on l.id = s.loan_id left join pd on pd.installment_id = s.id
        where l.disbursed_at < ${p.end} and ${scope ?? sql`true`}
      )
      select coalesce(sum(open_p), 0) as outstanding_principal, coalesce(sum(open_i), 0) as remaining_interest,
        coalesce(sum(open_p + open_i) filter (where due_date < ${p.to}::date), 0) as arrears,
        count(*) filter (where due_date < ${p.to}::date and open_p + open_i > 0) as overdue
      from inst`,
  );
  return { outstandingPrincipal: n(r.outstanding_principal), remainingInterest: n(r.remaining_interest), arrears: n(r.arrears), overdueInstallments: n(r.overdue) };
}

/* ------------------------------------------------------------- access -- */

export const REPORT_IDS = Object.freeze(Object.keys(REPORTS));

/** Reports the role may run (the frontend lists only these; the server checks again on every request). */
export const reportCatalogue = (actor) =>
  Object.entries(REPORTS)
    .filter(([, r]) => r.roles.includes(actor.role))
    .map(([id, r]) => ({ id, title: r.title, basis: r.basis, filters: r.filters, statuses: r.statuses ?? [], categories: r.categories ?? [], types: r.types ?? [] }));

function resolve(reportId, query, actor) {
  const report = REPORTS[reportId];
  if (!report) throw new AppError(404, "NOT_FOUND", "The requested report was not found.");
  if (!report.roles.includes(actor.role)) throw new AppError(403, "FORBIDDEN", "You do not have permission to run this report.");
  const fields = {};
  for (const key of ["type", "status", "method", "accountType", "category", "severity", "collectorId", "customerId"]) {
    if (query[key] === undefined) continue;
    if (!report.filters.includes(key)) fields[key] = "is not a filter of this report";
  }
  if (query.status && report.statuses && !report.statuses.includes(query.status)) fields.status = "is not a valid status for this report";
  if (query.type && report.types && !report.types.includes(query.type)) fields.type = "is not a valid type";
  if (query.category && report.categories && !report.categories.includes(query.category)) fields.category = "is not a valid category";
  if (Object.keys(fields).length) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", fields);
  // Collectors see only their own field work, whatever they ask for.
  const filters = actor.role === "collector" ? { ...query, collectorId: actor.id, customerId: undefined } : query;
  return { report, filters };
}

async function period(query) {
  const today = accraToday();
  const to = query.to ?? today;
  const from = query.from ?? addIsoDays(to, -((await getSettings()).reports.defaultPeriodDays - 1));
  const fields = {};
  if (from > to) fields.from = "must not be after the end date";
  if (to > today) fields.to = "must not be in the future";
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_RANGE_DAYS) fields.from = `the period may span at most ${MAX_RANGE_DAYS} days`;
  if (Object.keys(fields).length) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", fields);
  return {
    from,
    to,
    start: sql`((${from}::date)::timestamp at time zone ${REPORTING_TIME_ZONE})`,
    end: sql`(((${to}::date) + 1)::timestamp at time zone ${REPORTING_TIME_ZONE})`,
  };
}

const iso = (value) => (value instanceof Date ? value.toISOString() : value ? new Date(value).toISOString() : null);

function normalizeRow(columns, row) {
  const out = { id: row.id };
  for (const c of columns) {
    const v = row[c.key];
    out[c.key] = c.kind === "money" || c.kind === "count" ? (v === null || v === undefined ? null : n(v)) : c.kind === "datetime" ? iso(v) : (v ?? null);
  }
  return out;
}

/**
 * Runs one report for the signed-in user. JSON returns one page of rows;
 * CSV returns every matching row up to EXPORT_LIMIT (larger exports are
 * refused with a request to narrow the filters, never silently truncated).
 */
export async function runReport(reportId, query, context) {
  const { actor } = context;
  const { report, filters } = resolve(reportId, query, actor);
  const p = await period(query);
  const csv = query.format === "csv";
  const generatedAt = new Date().toISOString();
  const result = await db.transaction(
    async (tx) => {
      const built = await report.build(tx, { p, f: filters, g: query.granularity });
      let rows = [];
      let total = 0;
      if (built.from && report.rowSelect) {
        total = n((await one(tx, sql`select count(*) as total ${built.from}`)).total);
        if (csv && total > EXPORT_LIMIT) throw new AppError(422, "EXPORT_TOO_LARGE", `This export has ${total} rows; the limit is ${EXPORT_LIMIT}. Narrow the date range or filters.`);
        const order = report.sorts[query.sort] ?? report.sorts.newest;
        const limit = csv ? EXPORT_LIMIT : query.pageSize;
        const offset = csv ? 0 : (query.page - 1) * query.pageSize;
        rows = (await all(tx, sql`select ${report.rowSelect} ${built.from} order by ${order} limit ${limit} offset ${offset}`)).map((r) => normalizeRow(report.columns, r));
      }
      return { ...built, rows, total };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const payload = {
    report: reportId,
    title: report.title,
    basis: report.basis,
    notice: PROTOTYPE_NOTICE,
    period: { from: p.from, to: p.to, timeZone: REPORTING_TIME_ZONE, endExclusive: addIsoDays(p.to, 1) },
    generatedAt,
    filters: Object.fromEntries(Object.entries(filters).filter(([k, v]) => v !== undefined && report.filters.includes(k))),
    summary: result.summary,
    breakdowns: result.breakdowns ?? [],
    series: result.series ?? null,
    columns: report.columns,
    rows: result.rows,
    total: result.total,
    page: csv ? 1 : query.page,
    pageSize: csv ? result.rows.length : query.pageSize,
  };
  if (!csv) return { payload };

  await recordBankingEvent(null, {
    actor,
    correlationId: context.requestId,
    action: "report.export",
    entityType: "report",
    entityId: reportId,
    metadata: { from: p.from, to: p.to, rows: result.rows.length, filters: JSON.stringify(payload.filters).slice(0, 300) },
  });
  const cell = (c, v) => (v === null || v === undefined ? "" : c.kind === "money" ? pesewasDecimal(v) : v);
  const lines = [
    [`Nkrankwanta Community Bank - ${report.title} report`],
    [`Period (Africa/Accra)`, p.from, p.to],
    [`Generated`, generatedAt],
    [`Rows`, result.rows.length],
    [PROTOTYPE_NOTICE],
    [],
    ...payload.summary.map((s) => [s.label, s.kind === "money" ? pesewasDecimal(s.value) : s.value]),
    [],
    report.columns.map((c) => c.label),
    ...result.rows.map((r) => report.columns.map((c) => cell(c, r[c.key]))),
  ];
  return { csv: toCsv(lines), fileName: `nkb-${reportId}-${p.from}-to-${p.to}.csv` };
}
