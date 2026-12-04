import { apiRequest } from "@/src/services/api-client"
import type { BankingEvent } from "@/src/services/customer-accounts.service"
import type { CollectionMethod, TransactionStatus } from "@/src/types/banking.types"

/**
 * Live verification, ledger, receipt and statement API (Phase 9C). The
 * server decides every scope: Bank Officers verify, Administrators assign
 * reviewers and request reversals, Collectors see their own collections and
 * Customers only their own records. Amounts are integer pesewas; balances
 * come from approved ledger postings only.
 */

export type LiveTransactionType = "field_collection" | "deposit" | "reversal" | "loan_disbursement" | "loan_repayment"
type Query = Record<string, string | number | undefined>
type Delivery = Record<string, { email: string; sms: string }> | { duplicate: true }

export interface TransactionRecord {
  id: string
  reference: string
  customerId: string
  customerReference: string
  customerName: string
  customerStatus: string
  accountId: string
  accountNumberMasked: string
  accountType: string
  accountStatus: string
  type: LiveTransactionType
  typeLabel: string
  direction: "credit" | "debit"
  amountPesewas: number
  currency: "GHS"
  channel: "field" | "branch" | "system"
  collectionMethod: CollectionMethod | null
  collectedAt: string | null
  submittedAt: string
  status: TransactionStatus
  initiatedBy: string
  initiatedByName: string | null
  collectorId: string | null
  collectorName: string | null
  assignmentId: string | null
  assignmentReference: string | null
  visitReference: string | null
  notes: string
  assignedReviewerId: string | null
  assignedReviewerName: string | null
  assignedReviewerAt: string | null
  reviewedBy: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewReason: string | null
  correctionRequested: boolean
  correctionInstructions: string | null
  correctsTransactionId: string | null
  correctsReference: string | null
  correctedById: string | null
  correctedByReference: string | null
  reversesTransactionId: string | null
  reversesReference: string | null
  reversalId: string | null
  reversalReference: string | null
  reversalStatus: TransactionStatus | null
  receiptId: string | null
  receiptReference: string | null
  loanId: string | null
  loanReference: string | null
}

export interface ValidationCheck {
  id: string
  label: string
  ok: boolean
}

export interface Journal {
  reference: string
  kind: "collection" | "reversal" | "loan_disbursement" | "loan_repayment"
  postedAt: string
  correlationId: string
  postings: { id: string; ledgerAccount: keyof typeof LEDGER_ACCOUNT_LABELS; direction: "debit" | "credit"; amountPesewas: number; postedAt: string }[]
}

/** Loan context of a disbursement or repayment under review (Phase 9D). */
export interface TransactionLoanContext {
  id: string
  reference: string
  status: string
  approvedPrincipalPesewas: number | null
  outstandingPrincipalPesewas: number
  remainingInterestPesewas: number
  outstandingPesewas: number
  arrearsPesewas: number
  proposedAllocation: { principalPesewas: number; interestPesewas: number; installments: number[] } | null
}

export interface TransactionDetails {
  transaction: TransactionRecord
  events?: BankingEvent[]
  journal?: Journal | null
  validation?: ValidationCheck[]
  loan?: TransactionLoanContext | null
}

export interface TransactionPage {
  transactions: TransactionRecord[]
  total: number
  amountPesewas: number
  page: number
  pageSize: number
  counts: Record<string, number>
  pendingQueue: { mine: number; unassigned: number }
}

export interface FinancialReceipt {
  kind: "financial_receipt"
  id: string
  reference: string
  transactionId: string
  transactionReference: string
  customerName: string
  customerReference: string
  accountNumberMasked: string
  type: LiveTransactionType
  typeLabel: string
  method: CollectionMethod | null
  methodLabel: string
  amountPesewas: number
  collectedAt: string | null
  submittedAt: string
  approvedAt: string
  issuedAt: string
  status: TransactionStatus
  collectorName: string | null
  verifiedBy: string
  journalReference: string
  reversed: boolean
  reversalReference: string | null
  reversedAt: string | null
  notice: string
  loanReference: string | null
  principalPesewas: number | null
  interestPesewas: number | null
}

export interface StatementLine {
  id: string
  postedAt: string
  transactionId: string
  reference: string
  journalReference: string
  type: LiveTransactionType
  description: string
  collectedAt: string | null
  creditPesewas: number
  debitPesewas: number
  balancePesewas: number
}

export interface Statement {
  account: { id: string; accountNumberMasked: string; type: string; nickname: string | null; status: string }
  customerName: string
  from: string
  to: string
  timeZone: string
  generatedAt: string
  openingBalancePesewas: number
  creditsPesewas: number
  debitsPesewas: number
  closingBalancePesewas: number
  entryCount: number
  truncated: boolean
  lines: StatementLine[]
  notice: string
}

/** A customer's view of their own transaction: no reasons, reviewers or audit data. */
export interface OwnTransaction {
  id: string
  reference: string
  accountId: string
  accountNumberMasked: string
  type: LiveTransactionType
  typeLabel: string
  direction: "credit" | "debit"
  amountPesewas: number
  collectionMethod: CollectionMethod | null
  collectedAt: string | null
  submittedAt: string
  status: TransactionStatus
  decidedAt: string | null
  collectorName: string | null
  reversesReference: string | null
  reversalReference: string | null
  reversedAt: string | null
  receiptId: string | null
  receiptReference: string | null
  receiptAvailable: boolean
  loanReference: string | null
}

type ReceiptPage = { receipts: FinancialReceipt[]; total: number; page: number; pageSize: number; counts: Record<string, number> }
type Decision = TransactionDetails & { duplicate: boolean; notifications: Delivery }

const enc = encodeURIComponent
const withCounts = <T extends { total: number }>(r: T) => ({ ...r, counts: {} as Record<string, number> })

export const transactionsService = {
  list: (query: Query) => apiRequest<TransactionPage>("/transactions", { query }),
  get: (id: string) => apiRequest<TransactionDetails>(`/transactions/${enc(id)}`),
  claim: (id: string) => apiRequest<TransactionDetails>(`/transactions/${enc(id)}/claim`, { method: "POST" }),
  assignReviewer: (id: string, reviewerId: string, reason?: string) =>
    apiRequest<TransactionDetails>(`/transactions/${enc(id)}/assign-reviewer`, { method: "POST", body: { reviewerId, ...(reason ? { reason } : {}) } }),
  approve: (id: string, notes: string) => apiRequest<Decision>(`/transactions/${enc(id)}/approve`, { method: "POST", body: { confirm: true, notes } }),
  reject: (id: string, input: { reason: string; requestCorrection: boolean; instructions?: string }) =>
    apiRequest<Decision>(`/transactions/${enc(id)}/reject`, { method: "POST", body: input }),
  requestReversal: (id: string, reason: string) => apiRequest<TransactionDetails & { duplicate: boolean }>(`/transactions/${enc(id)}/reversal`, { method: "POST", body: { reason } }),

  receipts: async (query: Query) => {
    const result = await apiRequest<Omit<ReceiptPage, "counts">>("/receipts", { query })
    return result.ok ? { ...result, data: withCounts(result.data) } : result
  },
  receipt: (id: string) => apiRequest<{ receipt: FinancialReceipt }>(`/receipts/${enc(id)}`),
  statement: (accountId: string, from: string, to: string) => apiRequest<{ statement: Statement }>(`/accounts/${enc(accountId)}/statement`, { query: { from, to } }),

  myTransactions: (query: Query) => apiRequest<{ transactions: OwnTransaction[]; total: number; page: number; pageSize: number; counts: Record<string, number> }>("/customer/transactions", { query }),
  verify: (reference: string) => apiRequest<{ transaction: OwnTransaction; checkedAt: string }>("/customer/verify", { query: { reference } }),
  myReceipts: async (query: Query) => {
    const result = await apiRequest<Omit<ReceiptPage, "counts">>("/customer/receipts", { query })
    return result.ok ? { ...result, data: withCounts(result.data) } : result
  },
  myReceipt: (id: string) => apiRequest<{ receipt: FinancialReceipt }>(`/customer/receipts/${enc(id)}`),
  myStatement: (accountId: string, from: string, to: string) => apiRequest<{ statement: Statement }>(`/customer/accounts/${enc(accountId)}/statement`, { query: { from, to } }),
}

export const LEDGER_ACCOUNT_LABELS = {
  customer_deposits: "Customer deposits",
  field_cash_clearing: "Field cash clearing",
  loan_principal_receivable: "Loan principal receivable",
  loan_interest_income: "Loan interest income",
} as const
