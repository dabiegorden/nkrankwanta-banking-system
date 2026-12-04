import type { LabelTone } from "@/lib/banking-labels"
import { parseCedisToPesewas } from "@/lib/banking-rules"
import { apiRequest } from "@/src/services/api-client"
import type { BankingEvent } from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"
import type { TransactionStatus } from "@/src/types/banking.types"

/**
 * Live reconciliation and exception API (Phase 9E). The server fixes batch
 * membership and calculates every figure in integer pesewas; reconciliation
 * is operational and never approves, posts or changes a balance.
 */

export type BatchStatus = "submitted" | "under_review" | "matched" | "discrepancy" | "escalated" | "resolved"
export type LiveExceptionStatus = "open" | "investigating" | "escalated" | "resolved"
export type LiveExceptionSeverity = "low" | "medium" | "high" | "critical"
export type LiveExceptionCategory =
  | "reconciliation_discrepancy"
  | "cash_shortage"
  | "cash_excess"
  | "missing_declaration"
  | "failed_submission"
  | "duplicate_suspected"
  | "transaction_verification"
  | "unresolved_correction"
  | "reversal_discrepancy"
  | "field_assignment"
  | "loan_processing"
  | "repayment_discrepancy"
  | "other"
export type ResolutionOutcome = "explained_supported" | "cash_counted_confirmed" | "cash_returned_documented" | "correction_completed" | "record_error_no_financial_impact" | "not_an_issue"
type Query = Record<string, string | number | undefined>
type Delivery = Record<string, unknown>

export const BATCH_STATUS: Record<BatchStatus, LabelTone> = {
  submitted: { label: "Submitted", tone: "info" },
  under_review: { label: "Under review", tone: "violet" },
  matched: { label: "Matched", tone: "success" },
  discrepancy: { label: "Discrepancy", tone: "danger" },
  escalated: { label: "Escalated", tone: "warning" },
  resolved: { label: "Resolved", tone: "neutral" },
}
export const LIVE_EXCEPTION_STATUS: Record<LiveExceptionStatus, LabelTone> = {
  open: { label: "Open", tone: "info" },
  investigating: { label: "Investigating", tone: "violet" },
  escalated: { label: "Escalated", tone: "warning" },
  resolved: { label: "Resolved", tone: "success" },
}
export const LIVE_EXCEPTION_SEVERITY: Record<LiveExceptionSeverity, LabelTone> = {
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "info" },
  high: { label: "High", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
}
export const EXCEPTION_CATEGORY: Record<LiveExceptionCategory, string> = {
  reconciliation_discrepancy: "Reconciliation discrepancy",
  cash_shortage: "Cash shortage",
  cash_excess: "Cash excess",
  missing_declaration: "Missing declaration",
  failed_submission: "Failed or unsynchronized submission",
  duplicate_suspected: "Suspected duplicate",
  transaction_verification: "Transaction verification issue",
  unresolved_correction: "Unresolved correction",
  reversal_discrepancy: "Reversal discrepancy",
  field_assignment: "Field assignment issue",
  loan_processing: "Loan processing issue",
  repayment_discrepancy: "Repayment discrepancy",
  other: "Other operational issue",
}
export const RESOLUTION_OUTCOME: Record<ResolutionOutcome, string> = {
  explained_supported: "Explained and supported by records",
  cash_counted_confirmed: "Cash independently counted and confirmed",
  cash_returned_documented: "Cash return to customer documented",
  correction_completed: "Correction completed through verification",
  record_error_no_financial_impact: "Record error, no financial impact",
  not_an_issue: "Not an issue (non-financial only)",
}
export const FINDING_LABEL: Record<string, string> = {
  cash_shortage: "Cash shortage",
  cash_excess: "Cash excess",
  pending_verification: "Pending verification",
  rejected_unexplained: "Rejected collection needs explanation",
  unresolved_correction: "Correction outstanding",
  reversal: "Reversal after approval",
  status_changed: "Status changed after declaration",
  unsynchronized: "Unsynchronized records reported",
  count_differs: "Count differs from declaration",
}

export interface BatchRecord {
  id: string
  reference: string
  collectorId: string
  collectorName: string | null
  reportingDate: string
  declaredPesewas: number
  currency: "GHS"
  declarationNotes: string
  unsyncedReported: number
  submittedAt: string
  status: BatchStatus
  assignedReviewerId: string | null
  assignedReviewerName: string | null
  countedPesewas: number | null
  returnedPesewas: number
  reviewedByName: string | null
  reviewedAt: string | null
  reviewDecision: string | null
  reviewNotes?: string | null
  itemCount: number
  recordedPesewas: number
  declaredDifferencePesewas: number
  openExceptions: number
}

export interface BatchMember {
  transactionId: string
  reference: string
  type: string
  customerName: string
  customerReference: string
  loanReference: string | null
  amountPesewas: number
  statusAtDeclaration: TransactionStatus
  currentStatus: TransactionStatus
  effectiveStatus: TransactionStatus
  effectiveAmountPesewas: number
  collectedAt: string
  submittedAt: string
  decidedAt: string | null
  declaredAt: string
  correctedByReference: string | null
  awaitingCorrection: boolean
  reversalReference: string | null
}

export interface BatchFigures {
  recordedPesewas: number
  expectedPesewas: number
  declaredPesewas: number
  approvedPesewas: number
  pendingPesewas: number
  rejectedPesewas: number
  reversedPesewas: number
  countedPesewas: number | null
  returnedPesewas: number
  differencePesewas: number
  unexplainedPesewas: number
}

export interface Finding {
  kind: string
  detail: string
  amountPesewas: number | null
}

export interface LinkedException {
  id: string
  reference: string
  status: LiveExceptionStatus
  title: string
  category?: LiveExceptionCategory
  severity?: LiveExceptionSeverity
  discrepancyPesewas?: number | null
  assignedToName?: string | null
  feedback?: { exceptionId: string; kind: string; body: string; authorName: string | null; createdAt: string }[]
}

export interface BatchDetails {
  batch: BatchRecord
  members: BatchMember[]
  figures: BatchFigures
  findings: Finding[]
  systemMatch: boolean
  exceptions: LinkedException[]
  checks?: { id: string; label: string; ok: boolean }[]
  events?: BankingEvent[]
  duplicate?: boolean
  delivery?: Delivery
}

export interface EligibleCollection {
  id: string
  reference: string
  type: string
  status: TransactionStatus
  amountPesewas: number
  collectedAt: string
  submittedAt: string
  decidedAt: string | null
  cashReceiptId: string
  customerName: string
  customerReference: string
  correctsReference: string | null
  loanReference: string | null
}

export interface DeclarationPreview {
  date: string
  timeZone: string
  generatedAt: string
  eligible: EligibleCollection[]
  totals: { count: number; recordedPesewas: number; approvedPesewas: number; pendingPesewas: number; rejectedPesewas: number; reversedPesewas: number; pendingCount: number }
  openBatch: BatchRecord | null
  batches: BatchRecord[]
  notice: string
}

export interface ReconciliationSummary {
  generatedAt: string
  declarations: number
  pendingReview: number
  matched: number
  discrepancy: number
  escalated: number
  resolved: number
  declaredPesewas: number
  unexplainedShortagePesewas: number
  unexplainedExcessPesewas: number
  undeclaredPastCollections: number
  notice: string
  exceptions?: { open: number; investigating: number; escalated: number; resolved: number; mine: number }
  myOpenBatches?: number
}

export interface ExceptionRecord {
  id: string
  reference: string
  category: LiveExceptionCategory
  severity: LiveExceptionSeverity
  status: LiveExceptionStatus
  title: string
  description: string
  discrepancyPesewas: number | null
  batchId: string | null
  batchReference: string | null
  batchCollectorName: string | null
  transactionId: string | null
  transactionReference: string | null
  transactionStatus: TransactionStatus | null
  loanId: string | null
  loanReference: string | null
  assignmentId: string | null
  assignmentReference: string | null
  accountId: string | null
  accountNumberMasked: string | null
  reportedBy: string
  reportedByName: string | null
  assignedTo: string | null
  assignedToName: string | null
  escalatedAt: string | null
  resolvedByName: string | null
  resolvedAt: string | null
  resolutionOutcome: ResolutionOutcome | null
  resolutionNotes: string | null
  automatic: boolean
  resolvesThroughBatch: boolean
  financial: boolean
  createdAt: string
  updatedAt: string
}

export interface ExceptionNote {
  id: string
  kind: "created" | "note" | "clarification_request" | "clarification_response" | "assignment" | "escalation" | "resolution"
  visibility: "internal" | "collector"
  body: string
  authorName: string | null
  authorRole: string
  createdAt: string
}

export interface ExceptionDetails {
  exception: ExceptionRecord
  notes: ExceptionNote[]
  events: BankingEvent[]
}

export interface DeclarationInput {
  clientSubmissionId: string
  reportingDate: string
  declaredPesewas: number
  transactionIds: string[]
  notes: string
  unsyncedCount: number
  unsyncedExplanation?: string
  confirm: true
}

export interface ExceptionInput {
  requestKey: string
  category: LiveExceptionCategory
  severity: LiveExceptionSeverity
  title: string
  description: string
  discrepancyPesewas?: number
}

const enc = encodeURIComponent

export const reconciliationService = {
  list: (query: Query) => apiRequest<{ batches: BatchRecord[]; total: number; page: number; pageSize: number; counts: Partial<Record<BatchStatus, number>> }>("/reconciliation", { query }),
  summary: () => apiRequest<ReconciliationSummary>("/reconciliation/summary"),
  preview: (date: string) => apiRequest<DeclarationPreview>("/reconciliation/declaration", { query: { date } }),
  declare: (input: DeclarationInput) => apiRequest<BatchDetails>("/reconciliation", { method: "POST", body: input }),
  get: (id: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}`),
  assignReviewer: (id: string, reviewerId: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/assign-reviewer`, { method: "POST", body: { reviewerId } }),
  claim: (id: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/claim`, { method: "POST" }),
  match: (id: string, countedPesewas: number, notes: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/match`, { method: "POST", body: { countedPesewas, notes, confirm: true } }),
  flag: (id: string, countedPesewas: number, reason: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/flag`, { method: "POST", body: { countedPesewas, reason } }),
  resolve: (id: string, body: { countedPesewas: number; returnedPesewas: number; outcome: ResolutionOutcome; notes: string }) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/resolve`, { method: "POST", body }),
  escalate: (id: string, reason: string) => apiRequest<BatchDetails>(`/reconciliation/${enc(id)}/escalate`, { method: "POST", body: { reason } }),

  exceptions: (query: Query) => apiRequest<{ exceptions: ExceptionRecord[]; total: number; page: number; pageSize: number; counts: Partial<Record<LiveExceptionStatus, number>> }>("/exceptions", { query }),
  exception: (id: string) => apiRequest<ExceptionDetails>(`/exceptions/${enc(id)}`),
  createException: (input: ExceptionInput) => apiRequest<ExceptionDetails>("/exceptions", { method: "POST", body: input }),
  assignException: (id: string, assigneeId: string) => apiRequest<ExceptionDetails>(`/exceptions/${enc(id)}/assign`, { method: "POST", body: { assigneeId } }),
  note: (id: string, body: string, requestClarification = false) => apiRequest<ExceptionDetails | { ok: true }>(`/exceptions/${enc(id)}/note`, { method: "POST", body: { body, requestClarification } }),
  resolveException: (id: string, outcome: ResolutionOutcome, notes: string) => apiRequest<ExceptionDetails>(`/exceptions/${enc(id)}/resolve`, { method: "POST", body: { outcome, notes } }),
  escalateException: (id: string, reason: string) => apiRequest<ExceptionDetails>(`/exceptions/${enc(id)}/escalate`, { method: "POST", body: { reason } }),
}

/** Cash amounts where zero is a valid count (counted, returned or declared cash). */
export const parseCashAmount = (input: string) => (/^0+(\.0{1,2})?$/.test(input.trim()) ? 0 : parseCedisToPesewas(input))

/** Calendar dates (YYYY-MM-DD) from the server. */
export const calendarDay = (date: string) => new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(Date.parse(`${date}T12:00:00Z`))

/** Reconciliation decisions can change batches, exceptions and dashboards (never balances). */
export const RECONCILIATION_KEYS = [queryKeys.reconciliation.all, queryKeys.exceptions.all, queryKeys.operations] as const
