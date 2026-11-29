/**
 * Report definitions. Every report is built from the same records and
 * selectors as the dashboards, so totals agree across the portal.
 * Money values stay in integer pesewas until display or CSV export.
 */
import {
  ASSIGNMENT_PURPOSE,
  ASSIGNMENT_STATUS,
  CUSTOMER_STATUS,
  ENTITY_TYPE,
  EXCEPTION_SEVERITY,
  LOAN_STATUS,
  RECONCILIATION_STATUS,
  TRANSACTION_STATUS,
  TRANSACTION_TYPE,
  USER_STATUS,
  optionsOf,
} from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, DISBURSED_STATUSES, startOfDay } from "@/lib/banking-rules"
import {
  accountBalance,
  assignmentStatus,
  batchTotals,
  collectorName,
  collectorStats,
  COLLECTION_TYPES,
  customerKycProgress,
  customerName,
  getIndex,
  loanPosition,
  userName,
} from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { ROLE_CONFIG } from "@/lib/roles"
import type { BankingDataset } from "@/src/types/banking.types"

export type ReportId = "customers" | "collectors" | "collections" | "transactions" | "loans" | "assignments" | "reconciliation" | "audit"

export type ReportFilterKind = "date" | "collector" | "officer" | "customer" | "status" | "granularity"

export interface ReportFilters {
  /** Inclusive local-day bounds as epoch ms; NaN when not set. */
  from: number
  to: number
  collectorId: string
  officerId: string
  customerId: string
  status: string
  granularity: "daily" | "monthly"
}

export type CellValue = string | number

export interface ReportColumn {
  key: string
  label: string
  /** Pesewas: shown as GHS, exported as a decimal. */
  money?: boolean
  numeric?: boolean
}

export interface ReportResult {
  summary: { label: string; value: string }[]
  columns: ReportColumn[]
  rows: Record<string, CellValue>[]
  chart: { title: string; xKey: string; valueKey: string; valueLabel: string; money: boolean; data: Record<string, CellValue>[] } | null
}

export interface ReportDefinition {
  id: ReportId
  title: string
  description: string
  filters: ReportFilterKind[]
  statusOptions?: { value: string; label: string }[]
  /** Which date the date filter applies to. */
  dateBasis?: string
  build: (data: BankingDataset, filters: ReportFilters, now: number) => ReportResult
}

function inRange(ts: number, f: ReportFilters) {
  return (Number.isNaN(f.from) || ts >= f.from) && (Number.isNaN(f.to) || ts < f.to + DAY_MS)
}

const count = (n: number) => n.toLocaleString("en-GH")

function tally<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const map: Record<string, number> = {}
  for (const item of items) map[key(item)] = (map[key(item)] ?? 0) + 1
  return map
}

export const REPORTS: ReportDefinition[] = [
  {
    id: "customers",
    title: "Customers & user activity",
    description: "Customer register with KYC progress and approved balances, plus portal user activity.",
    filters: ["date", "collector", "status"],
    statusOptions: optionsOf(CUSTOMER_STATUS),
    dateBasis: "Registration date",
    build(data, f) {
      const customers = data.customers.filter(
        (c) => inRange(c.registeredAt, f) && (!f.collectorId || c.assignedCollectorId === f.collectorId) && (!f.status || c.status === f.status)
      )
      const { accountsByCustomer } = getIndex(data)
      const rows = customers.map((c) => ({
        ref: c.id,
        name: c.fullName,
        area: c.area,
        collector: collectorName(data, c.assignedCollectorId),
        status: CUSTOMER_STATUS[c.status].label,
        kyc: `${customerKycProgress(c).done}/4`,
        accounts: accountsByCustomer.get(c.id)?.length ?? 0,
        balance: (accountsByCustomer.get(c.id) ?? []).reduce((n, a) => n + accountBalance(data, a.id), 0),
        registered: formatDate(c.registeredAt),
      }))
      const activeUsers = data.users.filter((u) => u.lastActiveAt !== null && inRange(u.lastActiveAt, f)).length
      const byArea = tally(customers, (c) => c.area)
      return {
        summary: [
          { label: "Customers", value: count(rows.length) },
          { label: "Active", value: count(customers.filter((c) => c.status === "active").length) },
          { label: "KYC pending", value: count(customers.filter((c) => c.status === "pending_kyc").length) },
          { label: "Approved balances", value: formatGhs(rows.reduce((n, r) => n + r.balance, 0)) },
          { label: "Users active in period", value: count(activeUsers) },
          { label: "Suspended users", value: count(data.users.filter((u) => u.status === "suspended").length) },
        ],
        columns: [
          { key: "ref", label: "Reference" },
          { key: "name", label: "Customer" },
          { key: "area", label: "Area" },
          { key: "collector", label: "Collector" },
          { key: "status", label: "Status" },
          { key: "kyc", label: "KYC" },
          { key: "accounts", label: "Accounts", numeric: true },
          { key: "balance", label: "Approved balance", money: true },
          { key: "registered", label: "Registered" },
        ],
        rows,
        chart: { title: "Customers by area", xKey: "label", valueKey: "value", valueLabel: "Customers", money: false, data: Object.entries(byArea).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "collectors",
    title: "Collector performance",
    description: "Entries, approved and pending value, rejections and visit completion per collector.",
    filters: ["date", "collector"],
    dateBasis: "Transaction date",
    build(data, f, now) {
      const rows = data.collectors
        .filter((c) => !f.collectorId || c.id === f.collectorId)
        .map((c) => {
          const txs = (getIndex(data).txByCollector.get(c.id) ?? []).filter((t) => t.type !== "reversal" && inRange(t.createdAt, f))
          const stats = collectorStats(data, c.id, now)
          return {
            ref: c.id,
            name: collectorName(data, c.id),
            area: c.area,
            status: USER_STATUS[getIndex(data).usersById.get(c.userId)?.status ?? "active"].label,
            entries: txs.length,
            approved: txs.filter((t) => affectsBalance(t.status)).reduce((n, t) => n + t.amount, 0),
            pending: txs.filter((t) => t.status === "pending_verification").reduce((n, t) => n + t.amount, 0),
            rejected: txs.filter((t) => t.status === "rejected").length,
            customers: stats.customers,
            completion: stats.completionRate === null ? "—" : `${stats.completionRate}%`,
          }
        })
      return {
        summary: [
          { label: "Collectors", value: count(rows.length) },
          { label: "Entries", value: count(rows.reduce((n, r) => n + r.entries, 0)) },
          { label: "Approved value", value: formatGhs(rows.reduce((n, r) => n + r.approved, 0)) },
          { label: "Pending value", value: formatGhs(rows.reduce((n, r) => n + r.pending, 0)) },
          { label: "Rejected entries", value: count(rows.reduce((n, r) => n + r.rejected, 0)) },
        ],
        columns: [
          { key: "ref", label: "Reference" },
          { key: "name", label: "Collector" },
          { key: "area", label: "Area" },
          { key: "status", label: "Status" },
          { key: "entries", label: "Entries", numeric: true },
          { key: "approved", label: "Approved", money: true },
          { key: "pending", label: "Pending", money: true },
          { key: "rejected", label: "Rejected", numeric: true },
          { key: "customers", label: "Customers", numeric: true },
          { key: "completion", label: "Visit completion" },
        ],
        rows,
        chart: { title: "Approved value by collector", xKey: "name", valueKey: "approved", valueLabel: "Approved", money: true, data: [...rows].sort((a, b) => b.approved - a.approved).slice(0, 10) },
      }
    },
  },
  {
    id: "collections",
    title: "Daily & monthly collections",
    description: "Collections, deposits and loan repayments per day or month, split by verification status.",
    filters: ["date", "collector", "granularity"],
    dateBasis: "Transaction date",
    build(data, f) {
      const txs = data.transactions.filter((t) => COLLECTION_TYPES.includes(t.type) && inRange(t.createdAt, f) && (!f.collectorId || t.collectorId === f.collectorId))
      const buckets = new Map<number, { period: string; start: number; entries: number; approved: number; pending: number; rejected: number }>()
      const monthFmt = new Intl.DateTimeFormat("en-GH", { month: "short", year: "numeric" })
      for (const t of txs) {
        const date = new Date(t.createdAt)
        const start = f.granularity === "monthly" ? new Date(date.getFullYear(), date.getMonth(), 1).getTime() : startOfDay(t.createdAt)
        const bucket = buckets.get(start) ?? { period: f.granularity === "monthly" ? monthFmt.format(start) : formatDate(start), start, entries: 0, approved: 0, pending: 0, rejected: 0 }
        bucket.entries += 1
        if (affectsBalance(t.status)) bucket.approved += t.amount
        else if (t.status === "pending_verification") bucket.pending += t.amount
        else bucket.rejected += t.amount
        buckets.set(start, bucket)
      }
      const rows = [...buckets.values()]
        .sort((a, b) => a.start - b.start)
        .map((b) => ({ period: b.period, entries: b.entries, approved: b.approved, pending: b.pending, rejected: b.rejected }))
      return {
        summary: [
          { label: "Entries", value: count(txs.length) },
          { label: "Approved value", value: formatGhs(rows.reduce((n, r) => n + r.approved, 0)) },
          { label: "Pending value", value: formatGhs(rows.reduce((n, r) => n + r.pending, 0)) },
          { label: "Rejected value", value: formatGhs(rows.reduce((n, r) => n + r.rejected, 0)) },
          { label: f.granularity === "monthly" ? "Months" : "Days with activity", value: count(rows.length) },
        ],
        columns: [
          { key: "period", label: f.granularity === "monthly" ? "Month" : "Day" },
          { key: "entries", label: "Entries", numeric: true },
          { key: "approved", label: "Approved", money: true },
          { key: "pending", label: "Pending", money: true },
          { key: "rejected", label: "Rejected", money: true },
        ],
        rows,
        chart: { title: "Approved collections", xKey: "period", valueKey: "approved", valueLabel: "Approved", money: true, data: rows.slice(-31) },
      }
    },
  },
  {
    id: "transactions",
    title: "Transactions & verification",
    description: "Every transaction with maker, checker and verification outcome.",
    filters: ["date", "collector", "officer", "customer", "status"],
    statusOptions: optionsOf(TRANSACTION_STATUS),
    dateBasis: "Transaction date",
    build(data, f) {
      const txs = data.transactions
        .filter(
          (t) =>
            inRange(t.createdAt, f) &&
            (!f.collectorId || t.collectorId === f.collectorId) &&
            (!f.officerId || t.reviewedBy === f.officerId || t.assignedReviewerId === f.officerId) &&
            (!f.customerId || t.customerId === f.customerId) &&
            (!f.status || t.status === f.status)
        )
        .sort((a, b) => b.createdAt - a.createdAt)
      const decided = txs.filter((t) => t.status !== "pending_verification")
      const rejected = txs.filter((t) => t.status === "rejected").length
      const byStatus = tally(txs, (t) => TRANSACTION_STATUS[t.status].label)
      return {
        summary: [
          { label: "Transactions", value: count(txs.length) },
          { label: "Approved value", value: formatGhs(txs.filter((t) => affectsBalance(t.status)).reduce((n, t) => n + t.amount, 0)) },
          { label: "Pending verification", value: count(txs.length - decided.length) },
          { label: "Rejection rate", value: decided.length ? `${((rejected / decided.length) * 100).toFixed(1)}%` : "—" },
        ],
        columns: [
          { key: "ref", label: "Reference" },
          { key: "date", label: "Date & time" },
          { key: "customer", label: "Customer" },
          { key: "type", label: "Type" },
          { key: "amount", label: "Amount", money: true },
          { key: "status", label: "Status" },
          { key: "maker", label: "Maker" },
          { key: "checker", label: "Checker" },
        ],
        rows: txs.map((t) => ({
          ref: t.id,
          date: formatDateTime(t.createdAt),
          customer: customerName(data, t.customerId),
          type: TRANSACTION_TYPE[t.type],
          amount: t.direction === "debit" ? -t.amount : t.amount,
          status: TRANSACTION_STATUS[t.status].label,
          maker: userName(data, t.initiatedBy),
          checker: userName(data, t.reviewedBy),
        })),
        chart: { title: "Transactions by status", xKey: "label", valueKey: "value", valueLabel: "Transactions", money: false, data: Object.entries(byStatus).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "loans",
    title: "Loan portfolio & arrears",
    description: "Principal, repayments, outstanding balance and arrears per loan (simplified demo terms).",
    filters: ["date", "customer", "status"],
    statusOptions: optionsOf(LOAN_STATUS),
    dateBasis: "Application date",
    build(data, f, now) {
      const loans = data.loans.filter((l) => inRange(l.appliedAt, f) && (!f.customerId || l.customerId === f.customerId) && (!f.status || l.status === f.status))
      const rows = loans.map((l) => {
        const p = loanPosition(data, l, now)
        return {
          ref: l.id,
          customer: customerName(data, l.customerId),
          status: LOAN_STATUS[l.status].label,
          principal: l.principal,
          repaid: p.repaid,
          outstanding: p.outstandingPrincipal,
          arrears: p.arrears,
          applied: formatDate(l.appliedAt),
        }
      })
      const live = loans.filter((l) => DISBURSED_STATUSES.includes(l.status) && l.status !== "completed")
      const byStatus: Record<string, number> = {}
      for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + r.outstanding
      return {
        summary: [
          { label: "Loans", value: count(rows.length) },
          { label: "Principal recorded", value: formatGhs(rows.reduce((n, r) => n + r.principal, 0)) },
          { label: "Outstanding principal", value: formatGhs(rows.reduce((n, r) => n + r.outstanding, 0)) },
          { label: "Arrears", value: formatGhs(rows.reduce((n, r) => n + r.arrears, 0)) },
          { label: "Loans in arrears", value: count(live.filter((l) => loanPosition(data, l, now).arrears > 0).length) },
        ],
        columns: [
          { key: "ref", label: "Loan" },
          { key: "customer", label: "Customer" },
          { key: "status", label: "Status" },
          { key: "principal", label: "Principal", money: true },
          { key: "repaid", label: "Repaid", money: true },
          { key: "outstanding", label: "Outstanding principal", money: true },
          { key: "arrears", label: "Arrears", money: true },
          { key: "applied", label: "Applied" },
        ],
        rows,
        chart: { title: "Outstanding principal by status", xKey: "label", valueKey: "value", valueLabel: "Outstanding", money: true, data: Object.entries(byStatus).filter(([, v]) => v > 0).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "assignments",
    title: "Field assignments",
    description: "Scheduled visits with collector, purpose, expected amount and current status.",
    filters: ["date", "collector", "customer", "status"],
    statusOptions: optionsOf(ASSIGNMENT_STATUS),
    dateBasis: "Scheduled date",
    build(data, f, now) {
      const list = data.assignments.filter(
        (a) =>
          inRange(a.scheduledFor, f) &&
          (!f.collectorId || a.collectorId === f.collectorId) &&
          (!f.customerId || a.customerId === f.customerId) &&
          (!f.status || assignmentStatus(a, now) === f.status)
      )
      const byStatus = tally(list, (a) => ASSIGNMENT_STATUS[assignmentStatus(a, now)].label)
      return {
        summary: [
          { label: "Visits", value: count(list.length) },
          ...Object.entries(byStatus).map(([label, value]) => ({ label, value: count(value) })),
          { label: "Expected value", value: formatGhs(list.reduce((n, a) => n + a.expectedAmount, 0)) },
        ],
        columns: [
          { key: "ref", label: "Reference" },
          { key: "scheduled", label: "Scheduled" },
          { key: "collector", label: "Collector" },
          { key: "customer", label: "Customer" },
          { key: "purpose", label: "Purpose" },
          { key: "expected", label: "Expected", money: true },
          { key: "status", label: "Status" },
        ],
        rows: list
          .sort((a, b) => b.scheduledFor - a.scheduledFor)
          .map((a) => ({
            ref: a.id,
            scheduled: formatDate(a.scheduledFor),
            collector: collectorName(data, a.collectorId),
            customer: customerName(data, a.customerId),
            purpose: ASSIGNMENT_PURPOSE[a.purpose],
            expected: a.expectedAmount,
            status: ASSIGNMENT_STATUS[assignmentStatus(a, now)].label,
          })),
        chart: { title: "Visits by status", xKey: "label", valueKey: "value", valueLabel: "Visits", money: false, data: Object.entries(byStatus).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "reconciliation",
    title: "Reconciliation & exceptions",
    description: "Collection batches with declared versus approved totals, and open exceptions by severity.",
    filters: ["date", "collector", "status"],
    statusOptions: optionsOf(RECONCILIATION_STATUS),
    dateBasis: "Business date",
    build(data, f) {
      const batches = data.reconciliations.filter((b) => inRange(b.businessDate, f) && (!f.collectorId || b.collectorId === f.collectorId) && (!f.status || b.status === f.status))
      const rows = batches
        .sort((a, b) => b.businessDate - a.businessDate)
        .map((b) => {
          const t = batchTotals(data, b)
          return { ref: b.id, date: formatDate(b.businessDate), collector: collectorName(data, b.collectorId), declared: t.declared, approved: t.approved, difference: t.difference, status: RECONCILIATION_STATUS[b.status].label }
        })
      const openExceptions = data.exceptions.filter((e) => e.status !== "resolved" && inRange(e.createdAt, f))
      const bySeverity = tally(openExceptions, (e) => EXCEPTION_SEVERITY[e.severity].label)
      return {
        summary: [
          { label: "Batches", value: count(rows.length) },
          { label: "Declared", value: formatGhs(rows.reduce((n, r) => n + r.declared, 0)) },
          { label: "Approved", value: formatGhs(rows.reduce((n, r) => n + r.approved, 0)) },
          { label: "Net difference", value: formatGhs(rows.reduce((n, r) => n + r.difference, 0)) },
          { label: "Open exceptions", value: count(openExceptions.length) },
          ...Object.entries(bySeverity).map(([label, value]) => ({ label: `${label} severity`, value: count(value) })),
        ],
        columns: [
          { key: "ref", label: "Batch" },
          { key: "date", label: "Business date" },
          { key: "collector", label: "Collector" },
          { key: "declared", label: "Declared", money: true },
          { key: "approved", label: "Approved", money: true },
          { key: "difference", label: "Difference", money: true },
          { key: "status", label: "Status" },
        ],
        rows,
        chart: { title: "Batches by status", xKey: "label", valueKey: "value", valueLabel: "Batches", money: false, data: Object.entries(tally(rows, (r) => String(r.status))).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "audit",
    title: "Audit activity",
    description: "Recorded actions by actor, role, entity and outcome. Browser demo records, not tamper-proof logs.",
    filters: ["date", "status"],
    statusOptions: [
      { value: "success", label: "Success" },
      { value: "denied", label: "Denied" },
      { value: "failed", label: "Failed" },
    ],
    dateBasis: "Event time",
    build(data, f) {
      const events = data.auditEvents.filter((e) => inRange(e.at, f) && (!f.status || e.result === f.status)).sort((a, b) => b.at - a.at)
      const byEntity = tally(events, (e) => ENTITY_TYPE[e.entityType])
      return {
        summary: [
          { label: "Events", value: count(events.length) },
          { label: "Distinct actors", value: count(new Set(events.map((e) => e.actorId)).size) },
          { label: "Denied attempts", value: count(events.filter((e) => e.result === "denied").length) },
          { label: "Exports recorded", value: count(events.filter((e) => e.action === "data.exported").length) },
        ],
        columns: [
          { key: "ref", label: "Event" },
          { key: "time", label: "Time" },
          { key: "actor", label: "Actor" },
          { key: "role", label: "Role" },
          { key: "action", label: "Action" },
          { key: "entity", label: "Entity" },
          { key: "result", label: "Result" },
        ],
        rows: events.map((e) => ({
          ref: e.id,
          time: formatDateTime(e.at),
          actor: e.actorName,
          role: e.actorRole === "system" ? "System" : ROLE_CONFIG[e.actorRole].label,
          action: e.action,
          entity: `${ENTITY_TYPE[e.entityType]} ${e.entityId}`,
          result: e.result,
        })),
        chart: { title: "Events by entity type", xKey: "label", valueKey: "value", valueLabel: "Events", money: false, data: Object.entries(byEntity).map(([label, value]) => ({ label, value })) },
      }
    },
  },
]

export function getReport(id: ReportId): ReportDefinition {
  return REPORTS.find((r) => r.id === id)!
}
