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
  EXCEPTION_STATUS,
  EXCEPTION_TYPE,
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
  pendingItems,
  userName,
} from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatDuration, formatGhs } from "@/lib/format"
import { ROLE_CONFIG } from "@/lib/roles"
import type { BankingDataset } from "@/src/types/banking.types"

export type ReportId =
  | "customers"
  | "collectors"
  | "collections"
  | "transactions"
  | "loans"
  | "assignments"
  | "reconciliation"
  | "audit"
  | "verification"
  | "workload"
  | "loan_reviews"
  | "exceptions"

export type ReportFilterKind = "date" | "collector" | "officer" | "customer" | "status" | "type" | "granularity"

export interface ReportFilters {
  /** Inclusive local-day bounds as epoch ms; NaN when not set. */
  from: number
  to: number
  collectorId: string
  officerId: string
  customerId: string
  status: string
  /** Transaction type, for transaction-based reports. */
  type: string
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
    filters: ["date", "type", "collector", "officer", "customer", "status"],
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
            (!f.type || t.type === f.type) &&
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
  {
    id: "verification",
    title: "Daily transaction verification",
    description: "Verification decisions by day: approved and rejected entries, values and turnaround time from submission to decision.",
    filters: ["date", "type", "officer", "collector", "granularity"],
    dateBasis: "Decision date",
    build(data, f) {
      const txs = data.transactions.filter(
        (t) =>
          t.reviewedAt !== null &&
          inRange(t.reviewedAt, f) &&
          (!f.type || t.type === f.type) &&
          (!f.officerId || t.reviewedBy === f.officerId) &&
          (!f.collectorId || t.collectorId === f.collectorId)
      )
      const buckets = new Map<number, { period: string; start: number; approved: number; rejected: number; approvedValue: number; turnaround: number }>()
      const monthFmt = new Intl.DateTimeFormat("en-GH", { month: "short", year: "numeric" })
      for (const t of txs) {
        const date = new Date(t.reviewedAt!)
        const start = f.granularity === "monthly" ? new Date(date.getFullYear(), date.getMonth(), 1).getTime() : startOfDay(t.reviewedAt!)
        const bucket = buckets.get(start) ?? { period: f.granularity === "monthly" ? monthFmt.format(start) : formatDate(start), start, approved: 0, rejected: 0, approvedValue: 0, turnaround: 0 }
        if (t.status === "rejected") bucket.rejected += 1
        else {
          bucket.approved += 1
          bucket.approvedValue += t.amount
        }
        bucket.turnaround += t.reviewedAt! - t.createdAt
        buckets.set(start, bucket)
      }
      const rows = [...buckets.values()]
        .sort((a, b) => a.start - b.start)
        .map((b) => ({ period: b.period, decisions: b.approved + b.rejected, approved: b.approved, rejected: b.rejected, approvedValue: b.approvedValue, turnaround: formatDuration(b.turnaround / Math.max(1, b.approved + b.rejected)) }))
      const rejected = txs.filter((t) => t.status === "rejected").length
      const avg = txs.length ? txs.reduce((n, t) => n + (t.reviewedAt! - t.createdAt), 0) / txs.length : 0
      return {
        summary: [
          { label: "Decisions", value: count(txs.length) },
          { label: "Approved", value: count(txs.length - rejected) },
          { label: "Rejected", value: count(rejected) },
          { label: "Rejection rate", value: txs.length ? `${((rejected / txs.length) * 100).toFixed(1)}%` : "—" },
          { label: "Approved value", value: formatGhs(rows.reduce((n, r) => n + r.approvedValue, 0)) },
          { label: "Average turnaround", value: txs.length ? formatDuration(avg) : "—" },
        ],
        columns: [
          { key: "period", label: f.granularity === "monthly" ? "Month" : "Day" },
          { key: "decisions", label: "Decisions", numeric: true },
          { key: "approved", label: "Approved", numeric: true },
          { key: "rejected", label: "Rejected", numeric: true },
          { key: "approvedValue", label: "Approved value", money: true },
          { key: "turnaround", label: "Average turnaround" },
        ],
        rows,
        chart: { title: "Decisions per period", xKey: "period", valueKey: "decisions", valueLabel: "Decisions", money: false, data: rows.slice(-31) },
      }
    },
  },
  {
    id: "workload",
    title: "Pending verification workload",
    description: "Everything awaiting an independent decision now, by reviewing officer, with waiting time and value.",
    filters: ["type", "officer", "collector"],
    build(data, f, now) {
      const { txById } = getIndex(data)
      const items = pendingItems(data, now).filter((p) => {
        const tx = p.itemType === "transaction" ? txById.get(p.id) : undefined
        if (f.type && tx?.type !== f.type) return false
        if (f.collectorId && tx?.collectorId !== f.collectorId) return false
        return !f.officerId || (f.officerId === "unassigned" ? p.reviewerId === null : p.reviewerId === f.officerId)
      })
      const byReviewer = tally(items, (p) => (p.reviewerId ? userName(data, p.reviewerId) : "Unassigned"))
      return {
        summary: [
          { label: "Awaiting decision", value: count(items.length) },
          { label: "Unassigned", value: count(items.filter((p) => !p.reviewerId).length) },
          { label: "Waiting over 24 hours", value: count(items.filter((p) => p.waitingMs > DAY_MS).length) },
          { label: "Escalated", value: count(items.filter((p) => p.escalated).length) },
          { label: "Pending value", value: formatGhs(items.reduce((n, p) => n + p.amount, 0)) },
        ],
        columns: [
          { key: "ref", label: "Reference" },
          { key: "category", label: "Category" },
          { key: "customer", label: "Customer" },
          { key: "submitter", label: "Submitted by" },
          { key: "amount", label: "Amount", money: true },
          { key: "waiting", label: "Waiting" },
          { key: "reviewer", label: "Reviewer" },
        ],
        rows: items
          .sort((a, b) => b.waitingMs - a.waitingMs)
          .map((p) => ({
            ref: p.id,
            category: p.category,
            customer: customerName(data, p.customerId),
            submitter: userName(data, p.submittedBy),
            amount: p.amount,
            waiting: formatDuration(p.waitingMs),
            reviewer: p.reviewerId ? userName(data, p.reviewerId) : "Unassigned",
          })),
        chart: { title: "Pending items by reviewer", xKey: "label", valueKey: "value", valueLabel: "Items", money: false, data: Object.entries(byReviewer).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "loan_reviews",
    title: "Loan application reviews",
    description: "Applications with their appraisal outcome, reviewing officer and time to decision.",
    filters: ["date", "officer", "customer", "status"],
    statusOptions: optionsOf(LOAN_STATUS),
    dateBasis: "Application date",
    build(data, f) {
      const loans = data.loans.filter(
        (l) =>
          l.status !== "draft" &&
          inRange(l.appliedAt, f) &&
          (!f.officerId || l.decidedBy === f.officerId || l.assignedReviewerId === f.officerId) &&
          (!f.customerId || l.customerId === f.customerId) &&
          (!f.status || l.status === f.status)
      )
      const decided = loans.filter((l) => l.decidedAt !== null)
      const byStatus = tally(loans, (l) => LOAN_STATUS[l.status].label)
      return {
        summary: [
          { label: "Applications", value: count(loans.length) },
          { label: "Awaiting review", value: count(loans.filter((l) => l.status === "pending_review").length) },
          { label: "Approved or later", value: count(loans.filter((l) => l.status !== "pending_review" && l.status !== "rejected").length) },
          { label: "Rejected", value: count(loans.filter((l) => l.status === "rejected").length) },
          { label: "Principal requested", value: formatGhs(loans.reduce((n, l) => n + l.principal, 0)) },
          { label: "Average decision time", value: decided.length ? formatDuration(decided.reduce((n, l) => n + (l.decidedAt! - l.appliedAt), 0) / decided.length) : "—" },
        ],
        columns: [
          { key: "ref", label: "Loan" },
          { key: "applied", label: "Applied" },
          { key: "customer", label: "Customer" },
          { key: "principal", label: "Principal", money: true },
          { key: "status", label: "Status" },
          { key: "reviewer", label: "Reviewing officer" },
          { key: "decided", label: "Decided" },
        ],
        rows: loans
          .sort((a, b) => b.appliedAt - a.appliedAt)
          .map((l) => ({
            ref: l.id,
            applied: formatDate(l.appliedAt),
            customer: customerName(data, l.customerId),
            principal: l.principal,
            status: LOAN_STATUS[l.status].label,
            reviewer: userName(data, l.decidedBy ?? l.assignedReviewerId),
            decided: l.decidedAt ? formatDate(l.decidedAt) : "—",
          })),
        chart: { title: "Applications by status", xKey: "label", valueKey: "value", valueLabel: "Applications", money: false, data: Object.entries(byStatus).map(([label, value]) => ({ label, value })) },
      }
    },
  },
  {
    id: "exceptions",
    title: "Operational exceptions",
    description: "Raised exceptions with category, severity, assignment and resolution status.",
    filters: ["date", "status"],
    statusOptions: optionsOf(EXCEPTION_STATUS),
    dateBasis: "Date raised",
    build(data, f) {
      const list = data.exceptions.filter((e) => inRange(e.createdAt, f) && (!f.status || e.status === f.status)).sort((a, b) => b.createdAt - a.createdAt)
      const byType = tally(list, (e) => EXCEPTION_TYPE[e.type])
      return {
        summary: [
          { label: "Exceptions", value: count(list.length) },
          { label: "Open or investigating", value: count(list.filter((e) => e.status === "open" || e.status === "investigating").length) },
          { label: "Escalated", value: count(list.filter((e) => e.status === "escalated").length) },
          { label: "Resolved", value: count(list.filter((e) => e.status === "resolved").length) },
          { label: "Financial", value: count(list.filter((e) => e.financial).length) },
        ],
        columns: [
          { key: "ref", label: "Exception" },
          { key: "raised", label: "Raised" },
          { key: "type", label: "Category" },
          { key: "severity", label: "Severity" },
          { key: "record", label: "Related record" },
          { key: "assigned", label: "Assigned to" },
          { key: "status", label: "Status" },
        ],
        rows: list.map((e) => ({
          ref: e.id,
          raised: formatDateTime(e.createdAt),
          type: EXCEPTION_TYPE[e.type],
          severity: EXCEPTION_SEVERITY[e.severity].label,
          record: `${ENTITY_TYPE[e.entityType]} ${e.entityId}`,
          assigned: e.assignedTo ? userName(data, e.assignedTo) : "Unassigned",
          status: EXCEPTION_STATUS[e.status].label,
        })),
        chart: { title: "Exceptions by category", xKey: "label", valueKey: "value", valueLabel: "Exceptions", money: false, data: Object.entries(byType).map(([label, value]) => ({ label, value })) },
      }
    },
  },
]

/** Reports available to each portal. Bank officers have no audit or user-activity reports. */
export const ADMIN_REPORT_IDS: readonly ReportId[] = ["customers", "collectors", "collections", "transactions", "loans", "assignments", "reconciliation", "audit"]
export const OFFICER_REPORT_IDS: readonly ReportId[] = ["verification", "transactions", "workload", "collectors", "collections", "loan_reviews", "loans", "reconciliation", "exceptions"]

export function getReport(id: ReportId): ReportDefinition {
  return REPORTS.find((r) => r.id === id)!
}
