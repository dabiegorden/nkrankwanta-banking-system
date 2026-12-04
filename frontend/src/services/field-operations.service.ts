import type { AcknowledgmentDetails } from "@/components/collector/acknowledgment"
import { COLLECTION_METHOD, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { apiRequest } from "@/src/services/api-client"
import type { BankingEvent, Notifications } from "@/src/services/customer-accounts.service"
import type { LoanPortfolio } from "@/src/services/loans.service"
import type { AssignmentPriority, AssignmentPurpose, AssignmentStatus, CollectionMethod, TransactionStatus, VisitOutcome } from "@/src/types/banking.types"
import { queryKeys } from "@/src/services/query-keys"
import type { AccountStatus } from "@/src/types/auth.types"

/**
 * Live field-operations API (Phase 9B): Collector operational profiles,
 * field assignments, visits and pending collections. The server scopes every
 * response to the signed-in role (Collectors: own records only; Customers:
 * own collections only). Amounts are integer pesewas. Collections are
 * created pending verification; independent approval, balances and receipts
 * live in transactions.service.ts (Phase 9C).
 */

export type LiveCollectionType = "field_collection" | "deposit" | "loan_repayment"
export type NonfinancialOutcome = Exclude<VisitOutcome, "collection_received">
export type StoredAssignmentStatus = Exclude<AssignmentStatus, "overdue">

/** Ledger state returned with every collection and summary. */
export interface LedgerNotice {
  ledgerConnected: true
  approvedAmountsAvailable: true
  message: string
}

export interface CollectorRecord {
  id: string
  name: string
  username: string | null
  email?: string
  status: AccountStatus
  profileId: string | null
  reference: string | null
  operatingArea: string | null
  notes: string | null
  assignedCustomers: number
  openAssignments: number
  overdueAssignments: number
  awaitingReview: number
  visitsRecorded: number
  collectionCount: number
  submittedPesewas: number
  pendingCount: number
  pendingPesewas: number
}

export interface AssignmentRecord {
  id: string
  reference: string
  collectorId: string
  collectorName: string | null
  customerId: string
  customerReference: string
  customerName: string
  customerArea: string
  customerStatus: string
  /** False when the customer has since been allocated to another Collector. */
  customerAllocated: boolean
  accountId: string | null
  accountNumberMasked: string | null
  accountStatus: string | null
  purpose: AssignmentPurpose
  expectedAmountPesewas: number | null
  scheduledFor: string
  priority: AssignmentPriority
  instructions: string
  status: StoredAssignmentStatus
  effectiveStatus: AssignmentStatus
  assignedByName: string | null
  startedAt: string | null
  submittedAt: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewDecision: "completed" | "returned" | null
  reviewNotes: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  pendingCollections: number
  createdAt: string
}

export interface VisitRecord {
  id: string
  reference: string
  assignmentId: string | null
  assignmentReference: string | null
  collectorId: string
  collectorName: string | null
  customerId: string
  customerReference: string
  customerName: string
  purpose: AssignmentPurpose
  outcome: VisitOutcome
  /** Reported by the Collector's device. */
  visitedAt: string
  /** Server time the visit reached the bank. */
  recordedAt: string
  notes: string
  followUpOn: string | null
  locationDescription: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewDecision: "completed" | "returned" | null
  reviewNotes: string | null
  transactionReference: string | null
}

export interface CollectionRecord extends LedgerNotice {
  id: string
  reference: string
  customerId?: string
  customerReference?: string
  customerName?: string
  accountId: string
  accountNumberMasked: string
  accountType: string
  type: LiveCollectionType
  amountPesewas: number
  currency: "GHS"
  collectionMethod: CollectionMethod
  collectedAt: string
  submittedAt: string
  status: TransactionStatus
  collectorId?: string
  collectorName: string | null
  assignmentId?: string | null
  assignmentReference?: string | null
  visitReference?: string | null
  notes?: string
  clientSubmissionId?: string
  // Verification outcome (Phase 9C). Reasons and instructions are staff and Collector only.
  reviewedAt?: string | null
  decidedAt?: string | null
  reviewReason?: string | null
  correctionRequested?: boolean
  correctionInstructions?: string | null
  correctsReference?: string | null
  correctedByReference?: string | null
  receiptId?: string | null
  receiptReference?: string | null
  loanId?: string | null
  loanReference?: string | null
}

export interface Acknowledgment {
  kind: "submission_acknowledgment"
  notice: string
  transactionReference: string
  customerName: string
  customerReference: string
  accountNumberMasked: string
  collectorName: string | null
  typeLabel: string
  methodLabel: string
  amountPesewas: number
  collectedAt: string
  submittedAt: string
  status: TransactionStatus
  statusLabel: string
  assignmentReference: string | null
  loanReference?: string | null
  generatedAt: string
}

export interface DailySummary extends LedgerNotice {
  date: string
  timeZone: string
  generatedAt: string
  assignedVisits: number
  recordedVisits: number
  unsuccessfulVisits: number
  followUpVisits: number
  submittedCollections: number
  submittedPesewas: number
  pendingCollections: number
  pendingPesewas: number
  byMethod: Record<CollectionMethod, number>
  approvedPesewas: number
  approvedCollections: number
  rejectedCollections: number
  collections: CollectionRecord[]
  visits: Pick<VisitRecord, "id" | "reference" | "customerReference" | "customerName" | "outcome" | "visitedAt" | "recordedAt" | "assignmentReference" | "collectorName">[]
}

export interface OperationsSummary extends LedgerNotice {
  date: string
  generatedAt: string
  customers: { total: number; active: number; pendingKyc: number }
  accounts: { total: number; active: number }
  collectors: { total: number; active: number }
  assignments: { total: number; open: number; overdue: number; awaitingReview: number; completed: number; today: number }
  visits: { total: number; today: number }
  collections: { pendingCount: number; pendingPesewas: number; submittedCount: number; submittedPesewas: number; submittedTodayCount: number; submittedTodayPesewas: number }
  financial: {
    approvedCount: number
    approvedPesewas: number
    rejectedCount: number
    reversedCount: number
    customerDepositsPesewas: number
    unassignedReviews: number
    pendingReversals: number
    receiptsCount: number
  }
  loans: LoanPortfolio
}

export interface AssignmentInput {
  collectorId: string
  customerId: string
  accountId: string | null
  purpose: AssignmentPurpose
  expectedAmountPesewas: number | null
  scheduledFor: string
  priority: AssignmentPriority
  instructions: string
}

/** Payloads the device may queue offline. The idempotency key is the client submission identifier. */
export interface CollectionPayload {
  clientSubmissionId: string
  customerId: string
  accountId: string
  assignmentId: string | null
  type: LiveCollectionType
  amountPesewas: number
  method: CollectionMethod
  collectedAt: string
  notes: string
  queuedAt?: string | null
  /** Set when correcting a rejected collection whose reviewer requested a correction. */
  correctsTransactionId?: string | null
  /** Loan repayments only: the active loan being repaid (revalidated by the server on every sync). */
  loanId?: string | null
}

export interface VisitPayload {
  clientSubmissionId: string
  assignmentId: string | null
  customerId: string
  purpose?: AssignmentPurpose
  outcome: NonfinancialOutcome
  visitedAt: string
  notes: string
  followUpOn: string | null
  location: string | null
  queuedAt?: string | null
}

type Page<K extends string, T> = { [key in K]: T[] } & { total: number; page: number; pageSize: number; counts: Record<string, number> }
export type CollectionPage = Page<"collections", CollectionRecord> & { submittedPesewas: number }
type Query = Record<string, string | number | undefined>

const enc = encodeURIComponent

export const fieldOperationsService = {
  summary: () => apiRequest<OperationsSummary>("/operations/summary"),

  listCollectors: (query: Query) => apiRequest<Page<"collectors", CollectorRecord>>("/collectors", { query }),
  getCollector: (id: string) => apiRequest<{ collector: CollectorRecord; events?: BankingEvent[] }>(`/collectors/${enc(id)}`),
  updateCollectorProfile: (id: string, input: { operatingArea?: string | null; notes?: string | null }) =>
    apiRequest<{ collector: CollectorRecord }>(`/collectors/${enc(id)}/profile`, { method: "PATCH", body: input }),

  listAssignments: (query: Query) => apiRequest<Page<"assignments", AssignmentRecord>>("/assignments", { query }),
  getAssignment: (id: string) =>
    apiRequest<{ assignment: AssignmentRecord; visits: VisitRecord[]; collections: Pick<CollectionRecord, "id" | "reference" | "amountPesewas" | "type" | "status" | "submittedAt">[]; events?: BankingEvent[] }>(
      `/assignments/${enc(id)}`
    ),
  createAssignment: (input: AssignmentInput & { requestKey: string }) =>
    apiRequest<{ assignment: AssignmentRecord; duplicate: boolean; notifications: Notifications }>("/assignments", { method: "POST", body: input }),
  updateAssignment: (id: string, input: Partial<Omit<AssignmentInput, "collectorId" | "customerId" | "purpose">>) =>
    apiRequest<{ assignment: AssignmentRecord }>(`/assignments/${enc(id)}`, { method: "PATCH", body: input }),
  reassign: (id: string, collectorId: string, reason: string) =>
    apiRequest<{ assignment: AssignmentRecord }>(`/assignments/${enc(id)}/reassign`, { method: "POST", body: { collectorId, reason } }),
  cancel: (id: string, reason: string) => apiRequest<{ assignment: AssignmentRecord }>(`/assignments/${enc(id)}/cancel`, { method: "POST", body: { reason } }),
  start: (id: string) => apiRequest<{ assignment: AssignmentRecord }>(`/assignments/${enc(id)}/start`, { method: "POST" }),
  review: (id: string, decision: "complete" | "return", notes: string) =>
    apiRequest<{ assignment: AssignmentRecord }>(`/assignments/${enc(id)}/review`, { method: "POST", body: { decision, notes } }),

  listVisits: (query: Query) => apiRequest<Page<"visits", VisitRecord>>("/visits", { query }),
  recordVisit: (input: VisitPayload) => apiRequest<{ visit: VisitRecord; duplicate: boolean }>("/visits", { method: "POST", body: input }),

  listCollections: (query: Query) => apiRequest<CollectionPage>("/collections", { query }),
  getCollection: (id: string) => apiRequest<{ collection: CollectionRecord; events?: BankingEvent[] }>(`/collections/${enc(id)}`),
  acknowledgment: (id: string) => apiRequest<{ acknowledgment: Acknowledgment }>(`/collections/${enc(id)}/acknowledgment`),
  submitCollection: (input: CollectionPayload) =>
    apiRequest<{ collection: CollectionRecord; duplicate: boolean; notifications: Notifications }>("/collections", { method: "POST", body: input }),
  dailySummary: (query: { date?: string; collectorId?: string }) => apiRequest<DailySummary>("/collections/daily-summary", { query }),

  myCollections: (query: Query) => apiRequest<CollectionPage>("/customer/collections", { query }),
}

/** Fetches every page of a filtered list (bounded) for CSV export of exactly what the user may see. */
export async function fetchAllPages<T, R extends { total: number }>(fetchPage: (page: number) => ReturnType<typeof apiRequest<R>>, pick: (data: R) => T[], maxPages = 20) {
  const items: T[] = []
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await fetchPage(page)
    if (!result.ok) return result
    items.push(...pick(result.data))
    if (items.length >= result.data.total) break
  }
  return { ok: true as const, data: items }
}

/** Today's business date (YYYY-MM-DD) in Africa/Accra, matching the server's reporting day. */
export const accraToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date())

/** CSV file names for live exports (never labelled as demo data). */
export const liveCsvName = (subject: string) => `nkb-${subject}-${accraToday()}.csv`

/** Purposes an Administrator can schedule (loan repayment visits need an active loan, Phase 9D). */
export const ENABLED_PURPOSES: readonly AssignmentPurpose[] = ["deposit_collection", "loan_repayment", "kyc_follow_up", "account_follow_up"]
export const COLLECTION_PURPOSES: readonly AssignmentPurpose[] = ["deposit_collection", "loan_repayment"]
export const LIVE_COLLECTION_TYPES: readonly LiveCollectionType[] = ["field_collection", "deposit", "loan_repayment"]
export const NONFINANCIAL_OUTCOMES: readonly NonfinancialOutcome[] = ["customer_visited", "customer_unavailable", "follow_up_required", "no_collection", "unable_to_complete"]
export const PENDING_ACK_NOTICE = "PENDING INDEPENDENT VERIFICATION — NOT AN APPROVED FINANCIAL RECEIPT"

/* ------------------------------------------------- shared page helpers -- */

/** Everything a field change can affect: lists, details, summaries and Collector workloads. */
export const FIELD_KEYS = [queryKeys.field.all, queryKeys.operations, queryKeys.collectors.all, queryKeys.loans.all] as const

export const isDue = (a: Pick<AssignmentRecord, "scheduledFor">) => a.scheduledFor <= accraToday()
export const isCollectionVisit = (purpose: AssignmentPurpose) => COLLECTION_PURPOSES.includes(purpose)

export const INSTITUTION = "Nkrankwanta Community Bank"

/** Maps the server acknowledgment onto the shared printable document. */
export function acknowledgmentDetails(a: Acknowledgment): AcknowledgmentDetails {
  return {
    reference: a.transactionReference,
    transactionId: a.transactionReference,
    submissionId: "Recorded by the bank",
    customer: `${a.customerName} (${a.customerReference})`,
    account: a.accountNumberMasked,
    loan: a.loanReference ?? null,
    collector: a.collectorName ?? "—",
    type: a.typeLabel,
    method: a.methodLabel,
    amount: a.amountPesewas,
    collectedAt: Date.parse(a.collectedAt),
    submittedAt: Date.parse(a.submittedAt),
    state: a.status,
  }
}

/** A device-only record: clearly UNSYNCHRONIZED, with no official reference. */
export function unsynchronizedDetails(payload: CollectionPayload, label: string, collector: string): AcknowledgmentDetails {
  return {
    reference: `LOCAL-${payload.clientSubmissionId.slice(0, 8).toUpperCase()}`,
    transactionId: null,
    submissionId: payload.clientSubmissionId,
    customer: label,
    account: label.split(" · ")[1] ?? "—",
    loan: null,
    collector,
    type: TRANSACTION_TYPE[payload.type],
    method: COLLECTION_METHOD[payload.method],
    amount: payload.amountPesewas,
    collectedAt: Date.parse(payload.collectedAt),
    submittedAt: null,
    state: "unsynchronized",
  }
}
