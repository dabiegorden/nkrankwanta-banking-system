/**
 * Pure banking rules shared by the demo service, selectors and pages.
 *
 * All money is integer pesewas. These rules mirror what the backend must
 * enforce; in the browser they exist for demonstration only.
 */
import type {
  AssignmentStatus,
  FieldAssignment,
  Loan,
  LoanStatus,
  Pesewas,
  ReconciliationBatch,
  RepaymentInstallment,
  Timestamp,
  Transaction,
  TransactionStatus,
  TransactionType,
} from "@/src/types/banking.types"

export const DAY_MS = 24 * 60 * 60 * 1000

/* ----------------------------------------------------------------- money -- */

const AMOUNT_PATTERN = /^\d{1,9}(\.\d{1,2})?$/

/**
 * Parses a cedi amount typed by a user ("1500", "1,500.50") into pesewas
 * using string arithmetic only, so no binary floating-point rounding occurs.
 * Returns null for anything that is not a positive amount with at most two
 * decimal places.
 */
export function parseCedisToPesewas(input: string): Pesewas | null {
  const cleaned = input.trim().replace(/,/g, "")
  if (!AMOUNT_PATTERN.test(cleaned)) return null
  const [whole, fraction = ""] = cleaned.split(".")
  const pesewas = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  return pesewas > 0 ? pesewas : null
}

/** Pesewas as a plain decimal string ("1500.00") for inputs and CSV. */
export function pesewasToDecimal(pesewas: Pesewas): string {
  const sign = pesewas < 0 ? "-" : ""
  const abs = Math.abs(pesewas)
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`
}

/* ---------------------------------------------------------- transactions -- */

export const CREDIT_TYPES: readonly TransactionType[] = ["field_collection", "deposit", "loan_repayment"]

/** Collections taken by collectors or at the branch that produce receipts. */
export function isReceiptEligible(tx: Transaction): boolean {
  return tx.status !== "rejected" && tx.status !== "pending_verification" && CREDIT_TYPES.includes(tx.type)
}

/**
 * Only approved postings move balances. A reversed original still counts,
 * because its separate approved reversal posts the compensating entry.
 */
export function affectsBalance(status: TransactionStatus): boolean {
  return status === "approved" || status === "reversed"
}

export function signedAmount(tx: Pick<Transaction, "direction" | "amount">): Pesewas {
  return tx.direction === "credit" ? tx.amount : -tx.amount
}

/**
 * Loan repayments (and their reversals) settle the loan, not the deposit
 * account they are linked to, so they never move the account balance.
 */
export function postsToAccount(tx: Transaction): boolean {
  return tx.loanId === null && affectsBalance(tx.status)
}

/**
 * A reversal can be requested only for an approved, non-reversal transaction
 * that has no reversal already pending or posted.
 */
export function canRequestReversal(tx: Transaction, all: readonly Transaction[]): boolean {
  if (tx.status !== "approved" || tx.type === "reversal" || tx.reversedBy !== null) return false
  return !all.some((other) => other.reversalOf === tx.id && other.status !== "rejected")
}

/* ----------------------------------------------------------------- loans -- */

/**
 * SIMPLIFIED DEMO LOAN ASSUMPTIONS — not an official lending policy:
 * - flat interest on the original principal for the full term;
 * - equal monthly instalments, the first due one month after disbursement;
 * - repayments settle instalments in date order;
 * - outstanding principal is the unpaid share of principal across instalments.
 */
export const LOAN_ASSUMPTIONS = [
  "Flat interest is charged on the original principal for the whole term.",
  "Repayment is in equal monthly instalments starting one month after disbursement.",
  "Approved repayments settle the oldest unpaid instalment first.",
  "Pending or rejected repayments do not reduce the outstanding amount.",
] as const

export function loanTotalInterest(loan: Pick<Loan, "principal" | "annualRateBps" | "termMonths">): Pesewas {
  // principal × rate × years, computed in integers: bps / 10_000, months / 12.
  return Math.round((loan.principal * loan.annualRateBps * loan.termMonths) / (10_000 * 12))
}

export function loanTotalPayable(loan: Pick<Loan, "principal" | "annualRateBps" | "termMonths">): Pesewas {
  return loan.principal + loanTotalInterest(loan)
}

export function monthlyInstalment(loan: Pick<Loan, "principal" | "annualRateBps" | "termMonths">): Pesewas {
  return Math.ceil(loanTotalPayable(loan) / loan.termMonths)
}

export function addMonths(timestamp: Timestamp, months: number): Timestamp {
  const date = new Date(timestamp)
  date.setMonth(date.getMonth() + months)
  return date.getTime()
}

export const DISBURSED_STATUSES: readonly LoanStatus[] = ["disbursed", "active", "overdue", "completed"]

export function buildRepaymentSchedule(loan: Loan, repaid: Pesewas, now: Timestamp): RepaymentInstallment[] {
  if (!loan.disbursedAt) return []
  const interestTotal = loanTotalInterest(loan)
  const instalments: RepaymentInstallment[] = []
  let principalLeft = loan.principal
  let interestLeft = interestTotal
  let remainingPaid = repaid

  for (let n = 1; n <= loan.termMonths; n += 1) {
    const last = n === loan.termMonths
    const principal = last ? principalLeft : Math.floor(loan.principal / loan.termMonths)
    const interest = last ? interestLeft : Math.floor(interestTotal / loan.termMonths)
    principalLeft -= principal
    interestLeft -= interest
    const total = principal + interest
    const paid = Math.min(total, remainingPaid)
    remainingPaid -= paid
    const dueDate = addMonths(loan.disbursedAt, n)
    const status: RepaymentInstallment["status"] =
      paid >= total ? "paid" : dueDate < now ? "overdue" : paid > 0 ? "partial" : dueDate - now < 31 * DAY_MS ? "due" : "upcoming"
    instalments.push({ number: n, dueDate, principal, interest, total, paid, status })
  }
  return instalments
}

export interface LoanPosition {
  totalPayable: Pesewas
  repaid: Pesewas
  outstanding: Pesewas
  outstandingPrincipal: Pesewas
  arrears: Pesewas
  nextDue: RepaymentInstallment | null
}

export function computeLoanPosition(loan: Loan, repaid: Pesewas, now: Timestamp): LoanPosition {
  if (!DISBURSED_STATUSES.includes(loan.status)) {
    return { totalPayable: loanTotalPayable(loan), repaid: 0, outstanding: 0, outstandingPrincipal: 0, arrears: 0, nextDue: null }
  }
  const schedule = buildRepaymentSchedule(loan, repaid, now)
  const totalPayable = loanTotalPayable(loan)
  const outstanding = Math.max(0, totalPayable - repaid)
  let outstandingPrincipal = 0
  let arrears = 0
  for (const item of schedule) {
    const unpaid = item.total - item.paid
    // Unpaid share of this instalment's principal.
    outstandingPrincipal += item.total === 0 ? 0 : Math.round((item.principal * unpaid) / item.total)
    if (item.dueDate < now) arrears += unpaid
  }
  const nextDue = schedule.find((item) => item.paid < item.total) ?? null
  return { totalPayable, repaid, outstanding, outstandingPrincipal, arrears, nextDue }
}

/** Draft applications are the only loans whose terms may be edited. */
export function canEditLoan(loan: Loan): boolean {
  return loan.status === "draft"
}

/* ----------------------------------------------------------- assignments -- */

/** Assigned or in-progress visits past their scheduled day read as overdue. */
export function effectiveAssignmentStatus(assignment: FieldAssignment, now: Timestamp): AssignmentStatus {
  const open = assignment.status === "assigned" || assignment.status === "in_progress"
  return open && endOfDay(assignment.scheduledFor) < now ? "overdue" : assignment.status
}

/** Allowed transitions between effective statuses. Centralized for every portal. */
export const ASSIGNMENT_TRANSITIONS: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
  assigned: ["in_progress", "cancelled"],
  in_progress: ["submitted", "cancelled"],
  overdue: ["in_progress", "submitted", "cancelled"],
  submitted: ["completed"],
  completed: [],
  cancelled: [],
}

export function canTransitionAssignment(from: AssignmentStatus, to: AssignmentStatus): boolean {
  return ASSIGNMENT_TRANSITIONS[from].includes(to)
}

/** Details may be edited only before the collector starts the visit. */
export function canEditAssignment(status: AssignmentStatus): boolean {
  return status === "assigned" || status === "overdue"
}

export function canReassignAssignment(status: AssignmentStatus): boolean {
  return status === "assigned" || status === "in_progress" || status === "overdue"
}

/* -------------------------------------------------------- reconciliation -- */

export interface BatchTotals {
  declared: Pesewas
  approved: Pesewas
  pending: Pesewas
  rejected: Pesewas
  /** Declared cash minus approved postings. Non-zero means a discrepancy. */
  difference: Pesewas
}

export function computeBatchTotals(
  batch: ReconciliationBatch,
  txById: ReadonlyMap<string, Transaction>
): BatchTotals {
  let approved = 0
  let pending = 0
  let rejected = 0
  for (const id of batch.transactionIds) {
    const tx = txById.get(id)
    if (!tx) continue
    if (affectsBalance(tx.status)) approved += tx.amount
    else if (tx.status === "pending_verification") pending += tx.amount
    else rejected += tx.amount
  }
  return { declared: batch.declaredTotal, approved, pending, rejected, difference: batch.declaredTotal - approved }
}

/* ------------------------------------------------------------- utilities -- */

export function startOfDay(timestamp: Timestamp): Timestamp {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function endOfDay(timestamp: Timestamp): Timestamp {
  return startOfDay(timestamp) + DAY_MS - 1
}

/** Next sequential identifier for a prefix, e.g. DEMO-CUS-121. Unique within the list. */
export function nextId(prefix: string, existing: readonly { id: string }[], width: number): string {
  let max = 0
  for (const item of existing) {
    if (!item.id.startsWith(prefix)) continue
    const value = Number(item.id.slice(prefix.length))
    if (Number.isFinite(value) && value > max) max = value
  }
  return `${prefix}${String(max + 1).padStart(width, "0")}`
}

/** Shows only the last four digits of an account number. */
export function maskAccountNumber(accountNumber: string): string {
  return `•••• ${accountNumber.slice(-4)}`
}
