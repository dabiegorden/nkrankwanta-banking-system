/**
 * Derived, read-only views of the banking dataset. Every dashboard figure,
 * chart, table and report is computed here from the same records, so totals
 * stay consistent across the portal. Results are cached per dataset version.
 */
import {
  affectsBalance,
  computeBatchTotals,
  computeLoanPosition,
  DAY_MS,
  DISBURSED_STATUSES,
  effectiveAssignmentStatus,
  isLoanSettlement,
  postsToAccount,
  signedAmount,
  startOfDay,
  type BatchTotals,
  type LoanPosition,
} from "@/lib/banking-rules"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { formatDate } from "@/lib/format"
import type { UserRole } from "@/src/types/auth.types"
import type {
  ApprovalItemType,
  ApprovalRecord,
  AppNotification,
  AssignmentPriority,
  BankAccount,
  BankingDataset,
  CollectorProfile,
  Customer,
  ExceptionCase,
  FieldAssignment,
  FieldVisit,
  Loan,
  OfficerProfile,
  Pesewas,
  Receipt,
  ReconciliationBatch,
  StaffUser,
  Timestamp,
  Transaction,
  TransactionType,
} from "@/src/types/banking.types"

export interface BankingIndex {
  usersById: Map<string, StaffUser>
  collectorsById: Map<string, CollectorProfile>
  collectorByUserId: Map<string, CollectorProfile>
  officersById: Map<string, OfficerProfile>
  officerByUserId: Map<string, OfficerProfile>
  customersById: Map<string, Customer>
  accountsById: Map<string, BankAccount>
  loansById: Map<string, Loan>
  txById: Map<string, Transaction>
  assignmentsById: Map<string, FieldAssignment>
  batchesById: Map<string, ReconciliationBatch>
  exceptionsById: Map<string, ExceptionCase>
  accountsByCustomer: Map<string, BankAccount[]>
  loansByCustomer: Map<string, Loan[]>
  txByAccount: Map<string, Transaction[]>
  txByCustomer: Map<string, Transaction[]>
  txByCollector: Map<string, Transaction[]>
  balances: Map<string, Pesewas>
  loanRepaid: Map<string, Pesewas>
  receiptByTx: Map<string, Receipt>
  approvalsByItem: Map<string, ApprovalRecord[]>
}

const cache = new WeakMap<BankingDataset, BankingIndex>()

function group<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    if (k === null) continue
    const list = map.get(k)
    if (list) list.push(item)
    else map.set(k, [item])
  }
  return map
}

const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]))

export function getIndex(data: BankingDataset): BankingIndex {
  const cached = cache.get(data)
  if (cached) return cached

  const balances = new Map(data.accounts.map((a) => [a.id, a.openingBalance]))
  const loanRepaid = new Map<string, Pesewas>()
  for (const tx of data.transactions) {
    if (postsToAccount(tx)) balances.set(tx.accountId, (balances.get(tx.accountId) ?? 0) + signedAmount(tx))
    if (isLoanSettlement(tx) && tx.loanId && affectsBalance(tx.status)) {
      loanRepaid.set(tx.loanId, (loanRepaid.get(tx.loanId) ?? 0) + signedAmount(tx))
    }
  }

  const index: BankingIndex = {
    usersById: byId(data.users),
    collectorsById: byId(data.collectors),
    collectorByUserId: new Map(data.collectors.map((c) => [c.userId, c])),
    officersById: byId(data.officers),
    officerByUserId: new Map(data.officers.map((o) => [o.userId, o])),
    customersById: byId(data.customers),
    accountsById: byId(data.accounts),
    loansById: byId(data.loans),
    txById: byId(data.transactions),
    assignmentsById: byId(data.assignments),
    batchesById: byId(data.reconciliations),
    exceptionsById: byId(data.exceptions),
    accountsByCustomer: group(data.accounts, (a) => a.customerId),
    loansByCustomer: group(data.loans, (l) => l.customerId),
    txByAccount: group(data.transactions, (t) => t.accountId),
    txByCustomer: group(data.transactions, (t) => t.customerId),
    txByCollector: group(data.transactions, (t) => t.collectorId),
    balances,
    loanRepaid,
    receiptByTx: new Map(data.receipts.map((r) => [r.transactionId, r])),
    approvalsByItem: group(data.approvals, (a) => a.itemId),
  }
  cache.set(data, index)
  return index
}

/* --------------------------------------------------------------- names -- */

export function userName(data: BankingDataset, userId: string | null): string {
  if (!userId) return "—"
  if (userId === "system") return "System"
  return getIndex(data).usersById.get(userId)?.displayName ?? "Unknown user"
}

export function collectorName(data: BankingDataset, collectorId: string | null): string {
  if (!collectorId) return "—"
  const collector = getIndex(data).collectorsById.get(collectorId)
  return collector ? userName(data, collector.userId) : "Unknown collector"
}

export function customerName(data: BankingDataset, customerId: string | null): string {
  if (!customerId) return "—"
  return getIndex(data).customersById.get(customerId)?.fullName ?? "Unknown customer"
}

export function collectorUser(data: BankingDataset, collectorId: string): StaffUser | undefined {
  const collector = getIndex(data).collectorsById.get(collectorId)
  return collector ? getIndex(data).usersById.get(collector.userId) : undefined
}

export function activeCollectors(data: BankingDataset): CollectorProfile[] {
  const { usersById } = getIndex(data)
  return data.collectors.filter((c) => usersById.get(c.userId)?.status === "active")
}

export function activeOfficerUsers(data: BankingDataset): StaffUser[] {
  return data.users.filter((u) => u.role === "bank_officer" && u.status === "active")
}

/* ----------------------------------------------------------- positions -- */

export function accountBalance(data: BankingDataset, accountId: string): Pesewas {
  return getIndex(data).balances.get(accountId) ?? 0
}

export function loanPosition(data: BankingDataset, loan: Loan, now: Timestamp): LoanPosition {
  return computeLoanPosition(loan, getIndex(data).loanRepaid.get(loan.id) ?? 0, now)
}

export function batchTotals(data: BankingDataset, batch: ReconciliationBatch): BatchTotals {
  return computeBatchTotals(batch, getIndex(data).txById)
}

export function assignmentStatus(assignment: FieldAssignment, now: Timestamp) {
  return effectiveAssignmentStatus(assignment, now)
}

/* ------------------------------------------------------- pending items -- */

export interface PendingItem {
  key: string
  itemType: ApprovalItemType
  id: string
  category: string
  customerId: string | null
  submittedBy: string
  amount: Pesewas
  submittedAt: Timestamp
  waitingMs: number
  priority: AssignmentPriority
  reviewerId: string | null
  escalated: boolean
  status: string
  link: string
}

function priorityFor(waitingMs: number, escalated: boolean): AssignmentPriority {
  if (escalated) return "urgent"
  if (waitingMs > 2 * DAY_MS) return "high"
  if (waitingMs > DAY_MS) return "normal"
  return "low"
}

/** Every item awaiting an independent decision, oldest first. */
export function pendingItems(data: BankingDataset, now: Timestamp): PendingItem[] {
  const items: PendingItem[] = []
  for (const tx of data.transactions) {
    if (tx.status !== "pending_verification") continue
    const waitingMs = now - tx.createdAt
    items.push({
      key: `transaction:${tx.id}`,
      itemType: "transaction",
      id: tx.id,
      category: TRANSACTION_TYPE[tx.type],
      customerId: tx.customerId,
      submittedBy: tx.initiatedBy,
      amount: tx.amount,
      submittedAt: tx.createdAt,
      waitingMs,
      priority: priorityFor(waitingMs, tx.escalated),
      reviewerId: tx.assignedReviewerId,
      escalated: tx.escalated,
      status: "Pending verification",
      link: `/admin/transactions?view=${tx.id}`,
    })
  }
  for (const loan of data.loans) {
    if (loan.status !== "pending_review") continue
    const waitingMs = now - loan.appliedAt
    items.push({
      key: `loan:${loan.id}`,
      itemType: "loan",
      id: loan.id,
      category: "Loan review",
      customerId: loan.customerId,
      submittedBy: loan.recordedBy,
      amount: loan.principal,
      submittedAt: loan.appliedAt,
      waitingMs,
      priority: priorityFor(waitingMs, loan.escalated),
      reviewerId: loan.assignedReviewerId,
      escalated: loan.escalated,
      status: "Pending review",
      link: `/admin/loans?view=${loan.id}`,
    })
  }
  for (const batch of data.reconciliations) {
    if (batch.status !== "discrepancy" && batch.status !== "under_review") continue
    const waitingMs = now - batch.submittedAt
    const collector = getIndex(data).collectorsById.get(batch.collectorId)
    items.push({
      key: `reconciliation:${batch.id}`,
      itemType: "reconciliation",
      id: batch.id,
      category: "Reconciliation review",
      customerId: null,
      submittedBy: collector?.userId ?? "system",
      amount: Math.abs(batchTotals(data, batch).difference),
      submittedAt: batch.submittedAt,
      waitingMs,
      priority: priorityFor(waitingMs, batch.escalated),
      reviewerId: batch.reviewerId,
      escalated: batch.escalated,
      status: batch.status === "under_review" ? "Under review" : "Discrepancy",
      link: `/admin/reconciliation?view=${batch.id}`,
    })
  }
  return items.sort((a, b) => a.submittedAt - b.submittedAt)
}

/* ------------------------------------------------------- notifications -- */

/** True when the notification is addressed to this user: their role, and either everyone in it or them personally. */
export function isNotificationFor(n: AppNotification, role: UserRole, userId: string): boolean {
  return n.audience.includes(role) && (n.recipientId === null || n.recipientId === userId)
}

export function visibleNotifications(data: BankingDataset, role: UserRole, userId: string): AppNotification[] {
  return data.notifications
    .filter((n) => isNotificationFor(n, role, userId) && data.settings.notificationCategories[n.category])
    .sort((a, b) => b.createdAt - a.createdAt)
}

export function unreadCount(data: BankingDataset, role: UserRole, userId: string): number {
  return visibleNotifications(data, role, userId).filter((n) => !n.readBy.includes(userId)).length
}

/* ---------------------------------------------------- dashboard metrics -- */

export interface DashboardMetrics {
  totalCustomers: number
  newCustomers: number
  activeCollectors: number
  totalCollectors: number
  transactionsInPeriod: number
  transactionsPreviousPeriod: number
  approvedCollectionValue: Pesewas
  approvedCollectionPrevious: Pesewas
  outstandingPortfolio: Pesewas
  arrears: Pesewas
  activeLoans: number
  pendingApprovals: number
  overduePending: number
  openExceptions: number
  overdueAssignments: number
}

export const COLLECTION_TYPES: readonly TransactionType[] = ["field_collection", "deposit", "loan_repayment"]

function inRange(ts: Timestamp, from: Timestamp, to: Timestamp) {
  return ts >= from && ts <= to
}

export function dashboardMetrics(data: BankingDataset, now: Timestamp, periodDays: number): DashboardMetrics {
  const from = now - periodDays * DAY_MS
  const prevFrom = from - periodDays * DAY_MS
  let transactionsInPeriod = 0
  let transactionsPreviousPeriod = 0
  let approvedCollectionValue = 0
  let approvedCollectionPrevious = 0
  for (const tx of data.transactions) {
    const isCollection = COLLECTION_TYPES.includes(tx.type) && affectsBalance(tx.status)
    if (inRange(tx.createdAt, from, now)) {
      transactionsInPeriod += 1
      if (isCollection) approvedCollectionValue += tx.amount
    } else if (inRange(tx.createdAt, prevFrom, from)) {
      transactionsPreviousPeriod += 1
      if (isCollection) approvedCollectionPrevious += tx.amount
    }
  }
  let outstandingPortfolio = 0
  let arrears = 0
  let activeLoans = 0
  for (const loan of data.loans) {
    if (!DISBURSED_STATUSES.includes(loan.status) || loan.status === "completed") continue
    const position = loanPosition(data, loan, now)
    outstandingPortfolio += position.outstandingPrincipal
    arrears += position.arrears
    activeLoans += 1
  }
  const pending = pendingItems(data, now)
  return {
    totalCustomers: data.customers.length,
    newCustomers: data.customers.filter((c) => c.registeredAt >= from).length,
    activeCollectors: activeCollectors(data).length,
    totalCollectors: data.collectors.length,
    transactionsInPeriod,
    transactionsPreviousPeriod,
    approvedCollectionValue,
    approvedCollectionPrevious,
    outstandingPortfolio,
    arrears,
    activeLoans,
    pendingApprovals: pending.length,
    overduePending: pending.filter((p) => p.waitingMs > DAY_MS).length,
    openExceptions: data.exceptions.filter((e) => e.status !== "resolved").length,
    overdueAssignments: data.assignments.filter((a) => effectiveAssignmentStatus(a, now) === "overdue").length,
  }
}

/** Percentage change, or null when there is no earlier value to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null
  return ((current - previous) / previous) * 100
}

/* -------------------------------------------------------------- charts -- */

export interface TrendPoint {
  label: string
  start: Timestamp
  approved: number
  pending: number
  rejected: number
  value: Pesewas
}

/** Transaction counts and approved value per bucket (day, week or month). */
export function transactionTrend(
  data: BankingDataset,
  now: Timestamp,
  bucket: "day" | "week" | "month",
  count: number
): TrendPoint[] {
  const starts: Timestamp[] = []
  if (bucket === "month") {
    const date = new Date(now)
    date.setDate(1)
    date.setHours(0, 0, 0, 0)
    for (let i = count - 1; i >= 0; i -= 1) {
      const d = new Date(date)
      d.setMonth(d.getMonth() - i)
      starts.push(d.getTime())
    }
  } else {
    const size = bucket === "week" ? 7 : 1
    const today = startOfDay(now)
    for (let i = count - 1; i >= 0; i -= 1) starts.push(today - (i * size + (size - 1)) * DAY_MS)
  }
  const monthFmt = new Intl.DateTimeFormat("en-GH", { month: "short" })
  const dayFmt = new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short" })
  const points: TrendPoint[] = starts.map((start) => ({
    label: bucket === "month" ? monthFmt.format(start) : dayFmt.format(start),
    start,
    approved: 0,
    pending: 0,
    rejected: 0,
    value: 0,
  }))
  const end = now
  for (const tx of data.transactions) {
    if (tx.createdAt < starts[0] || tx.createdAt > end) continue
    let i = points.length - 1
    while (i > 0 && tx.createdAt < points[i].start) i -= 1
    const point = points[i]
    if (affectsBalance(tx.status)) {
      point.approved += 1
      if (COLLECTION_TYPES.includes(tx.type)) point.value += tx.amount
    } else if (tx.status === "pending_verification") point.pending += 1
    else point.rejected += 1
  }
  return points
}

export interface DistributionSlice {
  type: TransactionType
  label: string
  count: number
  value: Pesewas
}

export function typeDistribution(data: BankingDataset, from: Timestamp, to: Timestamp): DistributionSlice[] {
  const map = new Map<TransactionType, DistributionSlice>()
  for (const tx of data.transactions) {
    if (!inRange(tx.createdAt, from, to)) continue
    const slice = map.get(tx.type) ?? { type: tx.type, label: TRANSACTION_TYPE[tx.type], count: 0, value: 0 }
    slice.count += 1
    slice.value += tx.amount
    map.set(tx.type, slice)
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}

export interface CollectorPerformance {
  collectorId: string
  name: string
  approved: Pesewas
  pending: Pesewas
  rejected: Pesewas
  count: number
}

export function collectorPerformance(data: BankingDataset, from: Timestamp, to: Timestamp): CollectorPerformance[] {
  const rows = new Map<string, CollectorPerformance>()
  for (const collector of data.collectors) {
    rows.set(collector.id, { collectorId: collector.id, name: collectorName(data, collector.id), approved: 0, pending: 0, rejected: 0, count: 0 })
  }
  for (const tx of data.transactions) {
    if (!tx.collectorId || tx.type === "reversal" || !inRange(tx.createdAt, from, to)) continue
    const row = rows.get(tx.collectorId)
    if (!row) continue
    row.count += 1
    if (affectsBalance(tx.status)) row.approved += tx.amount
    else if (tx.status === "pending_verification") row.pending += tx.amount
    else row.rejected += tx.amount
  }
  return [...rows.values()].sort((a, b) => b.approved - a.approved)
}

/* ------------------------------------------------------ staff statistics -- */

export interface CollectorStats {
  customers: number
  openAssignments: number
  totalAssignments: number
  collectionsCount: number
  approvedValue: Pesewas
  pendingCount: number
  pendingValue: Pesewas
  rejectedCount: number
  last30Value: Pesewas
  completionRate: number | null
}

export function collectorStats(data: BankingDataset, collectorId: string, now: Timestamp): CollectorStats {
  const txs = (getIndex(data).txByCollector.get(collectorId) ?? []).filter((t) => t.type !== "reversal")
  const assignments = data.assignments.filter((a) => a.collectorId === collectorId)
  const closed = assignments.filter((a) => a.status === "completed" || a.status === "submitted").length
  const due = assignments.filter((a) => a.status !== "cancelled" && a.scheduledFor <= now).length
  let approvedValue = 0
  let pendingValue = 0
  let last30Value = 0
  let pendingCount = 0
  let rejectedCount = 0
  for (const tx of txs) {
    if (affectsBalance(tx.status)) {
      approvedValue += tx.amount
      if (now - tx.createdAt <= 30 * DAY_MS) last30Value += tx.amount
    } else if (tx.status === "pending_verification") {
      pendingCount += 1
      pendingValue += tx.amount
    } else rejectedCount += 1
  }
  return {
    customers: data.customers.filter((c) => c.assignedCollectorId === collectorId).length,
    openAssignments: assignments.filter((a) => ["assigned", "in_progress"].includes(a.status)).length,
    totalAssignments: assignments.length,
    collectionsCount: txs.length,
    approvedValue,
    pendingCount,
    pendingValue,
    rejectedCount,
    last30Value,
    completionRate: due ? Math.round((closed / due) * 100) : null,
  }
}

export interface OfficerStats {
  approved: number
  rejected: number
  workload: number
  lastDecisionAt: Timestamp | null
}

export function officerStats(data: BankingDataset, userId: string): OfficerStats {
  let approved = 0
  let rejected = 0
  let lastDecisionAt: Timestamp | null = null
  for (const record of data.approvals) {
    if (record.actorId !== userId) continue
    if (record.action === "approved") approved += 1
    else if (record.action === "rejected") rejected += 1
    else continue
    if (lastDecisionAt === null || record.at > lastDecisionAt) lastDecisionAt = record.at
  }
  const workload =
    data.transactions.filter((t) => t.status === "pending_verification" && t.assignedReviewerId === userId).length +
    data.loans.filter((l) => l.status === "pending_review" && l.assignedReviewerId === userId).length +
    data.reconciliations.filter((b) => (b.status === "under_review" || b.status === "discrepancy") && b.reviewerId === userId).length
  return { approved, rejected, workload, lastDecisionAt }
}

/** True when the user created or initiated a record that still references them. */
export function isUserReferenced(data: BankingDataset, userId: string): boolean {
  return (
    data.transactions.some((t) => t.initiatedBy === userId || t.reviewedBy === userId) ||
    data.approvals.some((a) => a.actorId === userId) ||
    data.auditEvents.some((e) => e.actorId === userId)
  )
}

export function customerKycProgress(customer: Customer): { done: number; total: number } {
  const values = Object.values(customer.kyc)
  return { done: values.filter(Boolean).length, total: values.length }
}

/* -------------------------------------------------- officer workflows -- */

/** The disbursement posting recorded for a loan that is still pending or approved, if any. */
export function activeDisbursement(data: BankingDataset, loanId: string): Transaction | undefined {
  return data.transactions.find((t) => t.loanId === loanId && t.type === "loan_disbursement" && t.status !== "rejected")
}

/**
 * How a loan's disbursement is shown. Seeded loans disbursed before the
 * demonstration accounting period have no disbursement posting: they are
 * opening obligations, never back-filled, so balances are not double-counted.
 */
export function disbursementLabel(data: BankingDataset, loan: Loan): string {
  if (!loan.disbursedAt) return "Not disbursed"
  const date = formatDate(loan.disbursedAt)
  return activeDisbursement(data, loan.id) ? date : `${date} · opening obligation (before the demo ledger period)`
}

export interface VerificationPoint {
  label: string
  start: Timestamp
  approved: number
  rejected: number
  submitted: number
}

/** Verification decisions (by decision time) and submissions per day for the last `days` days. */
export function verificationTrend(data: BankingDataset, now: Timestamp, days: number): VerificationPoint[] {
  const today = startOfDay(now)
  const first = today - (days - 1) * DAY_MS
  const dayFmt = new Intl.DateTimeFormat("en-GH", days <= 7 ? { weekday: "short" } : { day: "numeric", month: "short" })
  const points: VerificationPoint[] = Array.from({ length: days }, (_, i) => {
    const start = first + i * DAY_MS
    return { label: dayFmt.format(start), start, approved: 0, rejected: 0, submitted: 0 }
  })
  const slot = (ts: Timestamp) => {
    const i = Math.floor((startOfDay(ts) - first) / DAY_MS)
    return i >= 0 && i < days ? points[i] : undefined
  }
  for (const tx of data.transactions) {
    const created = slot(tx.createdAt)
    if (created && tx.createdAt <= now) created.submitted += 1
    if (!tx.reviewedAt || tx.reviewedAt > now) continue
    const decided = slot(tx.reviewedAt)
    if (!decided) continue
    if (tx.status === "rejected") decided.rejected += 1
    else decided.approved += 1
  }
  return points
}

/** Approve/reject decisions since a point in time, for one officer (or everyone when `userId` is null). */
export function decisionsSince(
  data: BankingDataset,
  userId: string | null,
  since: Timestamp,
  itemType: ApprovalItemType = "transaction"
): { approved: number; rejected: number } {
  let approved = 0
  let rejected = 0
  for (const record of data.approvals) {
    if (record.itemType !== itemType || record.at < since || (userId !== null && record.actorId !== userId)) continue
    if (record.action === "approved") approved += 1
    else if (record.action === "rejected") rejected += 1
  }
  return { approved, rejected }
}

/* ------------------------------------------------------ collector scope -- */

/**
 * Customers a collector may serve now: those assigned to them, plus any named
 * in one of their open field assignments. New collections, searches and the
 * assigned-customer list are limited to this set.
 */
export function collectorCustomerIds(data: BankingDataset, collectorId: string): Set<string> {
  const ids = new Set<string>()
  for (const c of data.customers) if (c.assignedCollectorId === collectorId) ids.add(c.id)
  for (const a of data.assignments) {
    if (a.collectorId === collectorId && (a.status === "assigned" || a.status === "in_progress" || a.status === "submitted")) ids.add(a.customerId)
  }
  return ids
}

/** The collector's own field entries: what they collected or initiated, including linked reversals. */
export function isCollectorTransaction(tx: Transaction, collectorId: string, userId: string): boolean {
  return tx.collectorId === collectorId || tx.initiatedBy === userId
}

/** Collections the collector submitted (reversals excluded), newest first. */
export function collectorCollections(data: BankingDataset, collectorId: string, userId: string): Transaction[] {
  return data.transactions
    .filter((t) => t.type !== "reversal" && isCollectorTransaction(t, collectorId, userId))
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** The day a collection belongs to: when it was collected, or submitted for older records. */
export function collectionDay(tx: Transaction): Timestamp {
  return startOfDay(tx.collectedAt ?? tx.createdAt)
}

const LINK_PATTERN = /^\/admin\/([a-z-]+)\?view=([^&]+)$/

/**
 * Whether a notification may be shown to this collector: it must be addressed
 * to collectors and either name them personally or point at one of their own
 * records. Older broadcast notifications about other collectors' work stay hidden.
 */
export function collectorSeesNotification(
  n: AppNotification,
  userId: string,
  owned: { assignments: ReadonlySet<string>; transactions: ReadonlySet<string>; batches: ReadonlySet<string> }
): boolean {
  if (!isNotificationFor(n, "collector", userId)) return false
  if (n.recipientId === userId) return true
  const match = n.link ? LINK_PATTERN.exec(n.link) : null
  if (!match) return false
  const id = decodeURIComponent(match[2])
  if (match[1] === "assignments") return owned.assignments.has(id)
  if (match[1] === "transactions") return owned.transactions.has(id)
  if (match[1] === "reconciliation") return owned.batches.has(id)
  return false
}

/** The record ids a collector owns, for notification scoping. */
export function collectorOwnedIds(data: BankingDataset, collectorId: string, userId: string) {
  return {
    assignments: new Set(data.assignments.filter((a) => a.collectorId === collectorId).map((a) => a.id)),
    transactions: new Set(data.transactions.filter((t) => isCollectorTransaction(t, collectorId, userId)).map((t) => t.id)),
    batches: new Set(data.reconciliations.filter((b) => b.collectorId === collectorId).map((b) => b.id)),
  }
}

/**
 * The read view a collector receives: only their own field work and the
 * minimum customer, account and loan details needed to perform it. This
 * mirrors what the backend API must return for the collector role. Account
 * balances, KYC document references, other staff contact details, review
 * notes, exceptions and other collectors' records are withheld.
 */
export function scopeDatasetForCollector(data: BankingDataset, userId: string): BankingDataset {
  const self = data.users.find((u) => u.id === userId)
  const profile = data.collectors.find((c) => c.userId === userId)
  if (!self || !profile) {
    return { ...data, users: self ? [self] : [], collectors: [], officers: [], customers: [], accounts: [], loans: [], assignments: [], visits: [], transactions: [], approvals: [], receipts: [], reconciliations: [], exceptions: [], auditEvents: [], notifications: [] }
  }
  const collectorId = profile.id
  const active = collectorCustomerIds(data, collectorId)
  const assignments = data.assignments.filter((a) => a.collectorId === collectorId).map((a) => ({ ...a, notes: [] }))
  const transactions = data.transactions.filter((t) => isCollectorTransaction(t, collectorId, userId))
  const txIds = new Set(transactions.map((t) => t.id))
  const visits: FieldVisit[] = data.visits.filter((v) => v.collectorId === collectorId)
  const reconciliations = data.reconciliations.filter((b) => b.collectorId === collectorId)
  const batchIds = new Set(reconciliations.map((b) => b.id))

  // Customers referenced only by history keep their name, not their contact details.
  const history = new Set<string>([...transactions.map((t) => t.customerId), ...assignments.map((a) => a.customerId), ...visits.map((v) => v.customerId)])
  const customers = data.customers
    .filter((c) => active.has(c.id) || history.has(c.id))
    .map((c) => (active.has(c.id) ? { ...c, email: null, idDocumentReference: null, userId: null } : { ...c, phone: "", email: null, address: "", idDocumentReference: null, userId: null }))
  const accountIds = new Set(transactions.map((t) => t.accountId))
  const accounts = data.accounts.filter((a) => active.has(a.customerId) || accountIds.has(a.id)).map((a) => ({ ...a, openingBalance: 0 }))
  const loanIds = new Set(transactions.map((t) => t.loanId).filter((id): id is string => id !== null))
  const loans = data.loans
    .filter((l) => loanIds.has(l.id) || (active.has(l.customerId) && DISBURSED_STATUSES.includes(l.status)))
    .map((l) => ({ ...l, reviewNotes: [], decisionReason: null, assignedReviewerId: null }))

  // Other staff appear by display name only.
  const referenced = new Set<string>()
  for (const t of transactions) [t.initiatedBy, t.reviewedBy].forEach((id) => id && referenced.add(id))
  for (const a of assignments) referenced.add(a.createdBy)
  const approvals = data.approvals.filter((a) => txIds.has(a.itemId) || batchIds.has(a.itemId))
  for (const a of approvals) referenced.add(a.actorId)
  for (const b of reconciliations) [b.reviewerId, ...b.notes.map((n) => n.authorId)].forEach((id) => id && referenced.add(id))
  const users = data.users
    .filter((u) => u.id === userId || referenced.has(u.id))
    .map((u) => (u.id === userId ? u : { ...u, username: "", email: "", phone: "", department: "", lastActiveAt: null }))

  const owned = { assignments: new Set(assignments.map((a) => a.id)), transactions: txIds, batches: batchIds }
  return {
    ...data,
    users,
    collectors: [profile],
    officers: [],
    customers,
    accounts,
    loans,
    assignments,
    visits,
    transactions,
    approvals,
    receipts: data.receipts.filter((r) => txIds.has(r.transactionId)),
    reconciliations,
    exceptions: [],
    auditEvents: data.auditEvents.filter((e) => e.actorId === userId),
    notifications: data.notifications.filter((n) => collectorSeesNotification(n, userId, owned)),
  }
}

/* ------------------------------------------------------- customer scope -- */

/** Customers see only notifications addressed to them personally, never role-wide broadcasts. */
export function customerSeesNotification(n: AppNotification, userId: string): boolean {
  return n.audience.includes("customer") && n.recipientId === userId
}

/** Draft applications are internal work in progress, not yet a customer's application. */
const CUSTOMER_VISIBLE_LOAN = (loan: Loan) => loan.status !== "draft"

/**
 * The read view a customer receives: their own customer record, accounts,
 * transactions, receipts, submitted loans and personal notifications. This
 * mirrors what the backend API must return for the customer role. Other
 * customers, staff contact details, review queues and reasons, internal notes,
 * field assignments and visits, reconciliation, exceptions and audit records
 * are withheld. Staff referenced by the customer's own records appear by
 * display name only.
 */
export function scopeDatasetForCustomer(data: BankingDataset, userId: string): BankingDataset {
  const self = data.users.find((u) => u.id === userId)
  const customer = data.customers.find((c) => c.userId === userId)
  const empty = { collectors: [], officers: [], customers: [], accounts: [], loans: [], assignments: [], visits: [], transactions: [], approvals: [], receipts: [], reconciliations: [], exceptions: [], auditEvents: [], notifications: [] }
  if (!self || !customer) return { ...data, ...empty, users: self ? [self] : [] }

  const accounts = data.accounts.filter((a) => a.customerId === customer.id)
  const accountIds = new Set(accounts.map((a) => a.id))
  // Only the customer's own records, with internal review details removed.
  const transactions = data.transactions
    .filter((t) => t.customerId === customer.id && accountIds.has(t.accountId))
    .map((t) => ({ ...t, notes: "", reviewReason: null, assignedReviewerId: null, escalated: false, batchId: null, assignmentId: null, clientSubmissionId: null }))
  const txIds = new Set(transactions.map((t) => t.id))
  const loans = data.loans
    .filter((l) => l.customerId === customer.id && CUSTOMER_VISIBLE_LOAN(l))
    .map((l) => ({ ...l, reviewNotes: [], assignedReviewerId: null, escalated: false, decisionReason: null }))

  const collectorIds = new Set<string>([...transactions.map((t) => t.collectorId), customer.assignedCollectorId].filter((id): id is string => id !== null))
  const collectors = data.collectors.filter((c) => collectorIds.has(c.id)).map((c) => ({ ...c, area: "" }))
  const referenced = new Set<string>(collectors.map((c) => c.userId))
  for (const t of transactions) [t.initiatedBy, t.reviewedBy].forEach((id) => id && referenced.add(id))
  for (const a of accounts) referenced.add(a.openedBy)
  for (const l of loans) [l.recordedBy, l.decidedBy].forEach((id) => id && referenced.add(id))
  const users = data.users
    .filter((u) => u.id === userId || referenced.has(u.id))
    .map((u) => (u.id === userId ? u : { ...u, username: "", email: "", phone: "", department: "", lastActiveAt: null }))

  return {
    ...data,
    ...empty,
    users,
    collectors,
    customers: [customer],
    accounts,
    loans,
    transactions,
    receipts: data.receipts.filter((r) => txIds.has(r.transactionId)),
    notifications: data.notifications.filter((n) => customerSeesNotification(n, userId)),
  }
}

/** The signed-in customer's own customer record id, or null when the sign-in is not linked to one. */
export function customerIdFor(data: BankingDataset, userId: string): string | null {
  return data.customers.find((c) => c.userId === userId)?.id ?? null
}

/* ------------------------------------------------------ account statement -- */

/** When an approved posting took effect: its independent approval time. */
export function postedAt(tx: Transaction): Timestamp {
  return tx.reviewedAt ?? tx.createdAt
}

export interface StatementLine {
  tx: Transaction
  postedAt: Timestamp
  credit: Pesewas
  debit: Pesewas
  balance: Pesewas
}

export interface AccountStatement {
  opening: Pesewas
  credits: Pesewas
  debits: Pesewas
  closing: Pesewas
  lines: StatementLine[]
  /** Movements recorded in the period that are still awaiting verification; never in the totals. */
  pending: Transaction[]
}

/**
 * Statement for one account over [from, to) using the shared ledger rules:
 * the account's opening balance plus every approved posting (reversed
 * originals included, with their approved reversal as a separate debit),
 * dated by approval. Postings before `from` roll into the opening balance.
 * Loan settlements, pending and rejected entries never count.
 */
export function accountStatement(data: BankingDataset, accountId: string, from: Timestamp, to: Timestamp): AccountStatement {
  const account = getIndex(data).accountsById.get(accountId)
  const all = getIndex(data).txByAccount.get(accountId) ?? []
  const postings = all.filter(postsToAccount).sort((a, b) => postedAt(a) - postedAt(b) || a.id.localeCompare(b.id))
  let opening = account?.openingBalance ?? 0
  for (const tx of postings) if (postedAt(tx) < from) opening += signedAmount(tx)
  let balance = opening
  let credits = 0
  let debits = 0
  const lines: StatementLine[] = []
  for (const tx of postings) {
    const at = postedAt(tx)
    if (at < from || at >= to) continue
    const credit = tx.direction === "credit" ? tx.amount : 0
    const debit = tx.direction === "debit" ? tx.amount : 0
    credits += credit
    debits += debit
    balance += credit - debit
    lines.push({ tx, postedAt: at, credit, debit, balance })
  }
  const pending = all.filter((t) => t.status === "pending_verification" && !isLoanSettlement(t) && t.createdAt >= from && t.createdAt < to)
  return { opening, credits, debits, closing: balance, lines, pending }
}
