import type { LabelTone } from "@/lib/banking-labels"
import { formatDate } from "@/lib/format"
import { apiRequest } from "@/src/services/api-client"
import type { BankingEvent } from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"
import type { CollectionMethod, TransactionStatus } from "@/src/types/banking.types"

/**
 * Live loan API (Phase 9D). The server calculates every figure (integer
 * pesewas, flat interest in basis points) and enforces every permission:
 * Administrators record and submit applications, an independent Bank Officer
 * decides, disbursements and repayments are verified as canonical
 * transactions. Obligations come from approved allocations only.
 */

export type LiveLoanStatus = "draft" | "pending_review" | "approved" | "rejected" | "pending_disbursement" | "active" | "completed"
export type LoanDisplayStatus = LiveLoanStatus | "overdue"
type Query = Record<string, string | number | undefined>
type Delivery = Record<string, string>

export const LIVE_LOAN_STATUS: Record<LoanDisplayStatus, LabelTone> = {
  draft: { label: "Draft", tone: "neutral" },
  pending_review: { label: "Pending review", tone: "info" },
  approved: { label: "Approved", tone: "violet" },
  rejected: { label: "Rejected", tone: "danger" },
  pending_disbursement: { label: "Disbursement pending", tone: "info" },
  active: { label: "Active", tone: "success" },
  overdue: { label: "Overdue", tone: "warning" },
  completed: { label: "Completed", tone: "neutral" },
}

export const INSTALLMENT_STATUS: Record<InstallmentRow["status"], LabelTone> = {
  paid: { label: "Paid", tone: "success" },
  partial: { label: "Part paid", tone: "info" },
  due: { label: "Due", tone: "violet" },
  overdue: { label: "Overdue", tone: "warning" },
  upcoming: { label: "Upcoming", tone: "neutral" },
}

export interface LoanRecord {
  id: string
  reference: string
  customerId: string
  customerReference: string
  customerName: string
  accountId: string
  accountNumberMasked: string
  accountType: string
  purpose: string
  requestedPrincipalPesewas: number
  approvedPrincipalPesewas: number | null
  annualRateBps: number
  interestMethod: "flat"
  termMonths: number
  repaymentFrequency: "monthly"
  status: LiveLoanStatus
  displayStatus: LoanDisplayStatus
  submittedAt: string | null
  reviewedAt: string | null
  reviewDecision: "approved" | "rejected" | "returned" | null
  disbursedAt: string | null
  disbursedOn: string | null
  completedAt: string | null
  createdAt: string
  totalInterestPesewas: number
  totalPayablePesewas: number
  repaidPesewas: number
  repaidPrincipalPesewas: number
  repaidInterestPesewas: number
  outstandingPrincipalPesewas: number
  remainingInterestPesewas: number
  outstandingPesewas: number
  arrearsPesewas: number
  pendingRepaymentPesewas: number
  nextDueDate: string | null
  disbursement: { transactionId?: string; reference: string; status: TransactionStatus; requestedBy?: string } | null
  /* Staff only (never returned to customers). */
  customerStatus?: string
  accountStatus?: string
  recordedBy?: string
  recordedByName?: string | null
  assignedReviewerId?: string | null
  assignedReviewerName?: string | null
  reviewedBy?: string | null
  reviewedByName?: string | null
  decisionReason?: string | null
  appraisalNotes?: string | null
}

export interface InstallmentRow {
  id?: string
  number: number
  dueDate: string
  principalPesewas: number
  interestPesewas: number
  totalPesewas: number
  paidPesewas: number
  paidPrincipalPesewas: number
  paidInterestPesewas: number
  remainingPesewas: number
  status: "paid" | "partial" | "due" | "overdue" | "upcoming"
}

export interface LoanSchedule {
  projected: boolean
  anchorDate: string | null
  schedule: InstallmentRow[]
  repaidPesewas: number
  outstandingPrincipalPesewas: number
  remainingInterestPesewas: number
  outstandingPesewas: number
  arrearsPesewas: number
  overdueInstallments: number
  nextDue: { number: number; dueDate: string; remainingPesewas: number } | null
}

export interface LoanRepayment {
  id: string
  reference: string
  amountPesewas: number
  status: TransactionStatus
  method: CollectionMethod | null
  collectedAt: string | null
  submittedAt: string
  decidedAt: string | null
  collectorName: string | null
  reviewedByName?: string | null
  principalPesewas: number
  interestPesewas: number
  receiptId: string | null
  receiptReference: string | null
}

export interface LoanCheck {
  id: string
  label: string
  ok: boolean
  warning?: boolean
}

export interface LoanDetails {
  loan: LoanRecord
  schedule: LoanSchedule
  repayments: LoanRepayment[]
  events?: BankingEvent[]
  checks?: LoanCheck[] | null
  assumptions: string[]
}

export interface LoanPage {
  loans: LoanRecord[]
  total: number
  page: number
  pageSize: number
  counts: Record<string, number>
  assumptions: string[]
}

export interface LoanPortfolio {
  connected: true
  date: string
  generatedAt: string
  applications: number
  drafts: number
  pendingReview: number
  approvedAwaitingRequest: number
  pendingDisbursement: number
  active: number
  completed: number
  rejected: number
  disbursedPrincipalPesewas: number
  outstandingPrincipalPesewas: number
  remainingInterestPesewas: number
  outstandingPesewas: number
  arrearsPesewas: number
  overdueInstallments: number
  overdueLoans: number
  approvedRepayments: number
  approvedRepaymentPesewas: number
  repaidPrincipalPesewas: number
  repaidInterestPesewas: number
  pendingRepayments: number
  pendingRepaymentPesewas: number
}

/** What a Collector sees to record a repayment: no terms, history or internal notes. */
export interface RepayableLoan {
  id: string
  reference: string
  accountId: string
  accountNumberMasked: string
  displayStatus: LoanDisplayStatus
  outstandingPesewas: number
  pendingRepaymentPesewas: number
  collectablePesewas: number
  arrearsPesewas: number
  nextDueDate: string | null
}

export interface LoanTermsInput {
  customerId: string
  accountId: string
  purpose: string
  principalPesewas: number
  annualRateBps: number
  termMonths: number
}

type Mutation = { loan: LoanRecord; duplicate?: boolean; notifications?: Delivery }
const enc = encodeURIComponent

export const loansService = {
  list: (query: Query) => apiRequest<LoanPage>("/loans", { query }),
  get: (id: string) => apiRequest<LoanDetails>(`/loans/${enc(id)}`),
  summary: () => apiRequest<{ summary: LoanPortfolio }>("/loans/summary"),
  preview: (terms: Pick<LoanTermsInput, "principalPesewas" | "annualRateBps" | "termMonths">) =>
    apiRequest<{ totalInterestPesewas: number; totalPayablePesewas: number; schedule: InstallmentRow[] }>("/loans/preview", { query: terms }),
  create: (input: LoanTermsInput & { submit: boolean; requestKey: string }) => apiRequest<Mutation>("/loans", { method: "POST", body: input }),
  update: (id: string, input: Partial<LoanTermsInput>) => apiRequest<Mutation>(`/loans/${enc(id)}`, { method: "PATCH", body: input }),
  submit: (id: string) => apiRequest<Mutation>(`/loans/${enc(id)}/submit`, { method: "POST" }),
  assignReviewer: (id: string, reviewerId: string) => apiRequest<Mutation>(`/loans/${enc(id)}/assign-reviewer`, { method: "POST", body: { reviewerId } }),
  claim: (id: string) => apiRequest<Mutation>(`/loans/${enc(id)}/claim`, { method: "POST" }),
  approve: (id: string, notes: string) => apiRequest<Mutation>(`/loans/${enc(id)}/approve`, { method: "POST", body: { confirm: true, notes } }),
  reject: (id: string, reason: string) => apiRequest<Mutation>(`/loans/${enc(id)}/reject`, { method: "POST", body: { reason } }),
  returnForCorrection: (id: string, reason: string) => apiRequest<Mutation>(`/loans/${enc(id)}/return`, { method: "POST", body: { reason } }),
  requestDisbursement: (id: string) => apiRequest<Mutation & { transactionId: string }>(`/loans/${enc(id)}/disbursement`, { method: "POST", body: { confirm: true } }),
  repayable: (customerId: string) => apiRequest<{ loans: RepayableLoan[] }>("/loans/repayable", { query: { customerId } }),

  myLoans: (query: Query) => apiRequest<LoanPage>("/customer/loans", { query }),
  myLoan: (id: string) => apiRequest<LoanDetails>(`/customer/loans/${enc(id)}`),
}

export const formatRate = (bps: number) => `${(bps / 100).toFixed(2)}%`

/** Calendar dates (YYYY-MM-DD) from the server, shown in the reporting time zone. */
export const dueDay = (date: string | null | undefined) => (date ? formatDate(Date.parse(`${date}T12:00:00Z`)) : "—")

/** A loan action can change the loan, its transactions, balances and dashboards. */
export const LOAN_KEYS = [queryKeys.loans.all, queryKeys.transactions.all, queryKeys.operations, queryKeys.accounts.all, queryKeys.customers.all] as const
