/**
 * Pure banking rules shared by the demo service, selectors and pages.
 *
 * All money is integer pesewas. These rules mirror what the backend must
 * enforce; in the browser they exist for demonstration only.
 */
import type {
  AssignmentStatus,
  Direction,
  FieldAssignment,
  Loan,
  LoanStatus,
  Pesewas,
  ReconciliationBatch,
  ReconciliationStatus,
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
 * Loan repayments (and their reversals) settle the loan rather than the
 * deposit account they reference. They are collected in cash outside the
 * account, so they never move the account balance. A loan disbursement is
 * the exception: it credits the borrower's account.
 */
export function isLoanSettlement(tx: Pick<Transaction, "loanId" | "type">): boolean {
  return tx.loanId !== null && tx.type !== "loan_disbursement"
}

export function postsToAccount(tx: Transaction): boolean {
  return !isLoanSettlement(tx) && affectsBalance(tx.status)
}

/** The direction each ordinary transaction type must carry. Adjustments may go either way; reversals oppose their original. */
export const EXPECTED_DIRECTION: Partial<Record<TransactionType, Direction>> = {
  field_collection: "credit",
  deposit: "credit",
  loan_repayment: "credit",
  loan_disbursement: "credit",
  withdrawal: "debit",
}

/** Largest single amount the demo accepts for any posting: GHS 100,000.00. */
export const MAX_POSTING: Pesewas = 10_000_000

/**
 * A reversal can be requested only for an approved, non-reversal transaction
 * that has no reversal already pending or posted. Disbursements are excluded:
 * undoing one would also have to unwind the loan, which needs its own workflow.
 */
export function canRequestReversal(tx: Transaction, all: readonly Transaction[]): boolean {
  if (tx.status !== "approved" || tx.type === "reversal" || tx.type === "loan_disbursement" || tx.reversedBy !== null) return false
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
  "Within an instalment, a payment is split between principal and interest in that instalment's own proportion; whole-pesewa rounding remainders go to interest.",
  "Pending or rejected repayments do not reduce the outstanding amount, and a repayment larger than the outstanding amount cannot be approved.",
  "Repayments are collected in cash and settle the loan directly; they never debit the borrower's deposit account.",
  "Approval and disbursement are separate decisions: an approved loan is disbursed only when a second officer verifies the disbursement posting to the borrower's account.",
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
    // Pro-rata split in integers: principal share rounded down, remainder to interest.
    const principalPaid = total === 0 ? 0 : Math.floor((principal * paid) / total)
    const interestPaid = paid - principalPaid
    const dueDate = addMonths(loan.disbursedAt, n)
    const status: RepaymentInstallment["status"] =
      paid >= total ? "paid" : dueDate < now ? "overdue" : paid > 0 ? "partial" : dueDate - now < 31 * DAY_MS ? "due" : "upcoming"
    instalments.push({ number: n, dueDate, principal, interest, total, paid, principalPaid, interestPaid, status })
  }
  return instalments
}

export interface LoanPosition {
  totalPayable: Pesewas
  repaid: Pesewas
  outstanding: Pesewas
  outstandingPrincipal: Pesewas
  /** Scheduled interest not yet covered by approved repayments. */
  remainingInterest: Pesewas
  arrears: Pesewas
  nextDue: RepaymentInstallment | null
}

export function computeLoanPosition(loan: Loan, repaid: Pesewas, now: Timestamp): LoanPosition {
  if (!DISBURSED_STATUSES.includes(loan.status)) {
    return { totalPayable: loanTotalPayable(loan), repaid: 0, outstanding: 0, outstandingPrincipal: 0, remainingInterest: 0, arrears: 0, nextDue: null }
  }
  const schedule = buildRepaymentSchedule(loan, repaid, now)
  const totalPayable = loanTotalPayable(loan)
  const outstanding = Math.max(0, totalPayable - repaid)
  let outstandingPrincipal = 0
  let remainingInterest = 0
  let arrears = 0
  for (const item of schedule) {
    outstandingPrincipal += item.principal - item.principalPaid
    remainingInterest += item.interest - item.interestPaid
    if (item.dueDate < now) arrears += item.total - item.paid
  }
  const nextDue = schedule.find((item) => item.paid < item.total) ?? null
  return { totalPayable, repaid, outstanding, outstandingPrincipal, remainingInterest, arrears, nextDue }
}

/** Draft applications are the only loans whose terms may be edited. */
export function canEditLoan(loan: Loan): boolean {
  return loan.status === "draft"
}

/**
 * Allowed loan status changes, centralized for every portal. Returning an
 * application for correction moves it back to draft so the recording
 * administrator can amend and resubmit it.
 */
export const LOAN_TRANSITIONS: Record<LoanStatus, readonly LoanStatus[]> = {
  draft: ["pending_review"],
  pending_review: ["approved", "rejected", "draft"],
  approved: ["disbursed"],
  rejected: [],
  disbursed: ["active", "overdue", "completed"],
  active: ["overdue", "completed"],
  overdue: ["active", "completed"],
  // Only an approved reversal of a repayment can reopen a completed loan.
  completed: ["active", "overdue"],
}

export function canTransitionLoan(from: LoanStatus, to: LoanStatus): boolean {
  return from === to || LOAN_TRANSITIONS[from].includes(to)
}

/**
 * Loan status after an approved repayment (or reversal of one) changes what
 * has been repaid. Loans without any approved repayment keep their status.
 */
export function loanStatusAfterSettlement(loan: Loan, position: LoanPosition): LoanStatus {
  if (!DISBURSED_STATUSES.includes(loan.status)) return loan.status
  if (position.outstanding === 0) return "completed"
  // A newly disbursed loan stays "disbursed" until its first approved repayment.
  if (position.repaid <= 0 && loan.status === "disbursed") return loan.status
  return position.arrears > 0 ? "overdue" : "active"
}

/** A projected schedule for an application, as if disbursed at `from`. */
export function projectedSchedule(loan: Loan, from: Timestamp): RepaymentInstallment[] {
  return buildRepaymentSchedule({ ...loan, disbursedAt: from }, 0, from)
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
  // A reviewing officer completes the visit, or returns it for follow-up (in progress) so it can be revisited or reassigned.
  submitted: ["completed", "in_progress"],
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
  /** Difference not accounted for by pending or rejected entries (shortfall or overage). */
  unexplained: Pesewas
}

/**
 * Reconciliation status changes, centralized. Pending batches are decided
 * only once none of their entries await verification. A discrepancy must be
 * taken under review before it can be resolved, and resolution requires the
 * whole difference to be explained by recorded outcomes (see banking-workflow).
 */
export const RECONCILIATION_TRANSITIONS: Record<ReconciliationStatus, readonly ReconciliationStatus[]> = {
  pending: ["matched", "discrepancy"],
  discrepancy: ["under_review"],
  under_review: ["matched", "resolved"],
  matched: [],
  resolved: [],
}

export function canTransitionBatch(from: ReconciliationStatus, to: ReconciliationStatus): boolean {
  return RECONCILIATION_TRANSITIONS[from].includes(to)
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
  return {
    declared: batch.declaredTotal,
    approved,
    pending,
    rejected,
    difference: batch.declaredTotal - approved,
    unexplained: batch.declaredTotal - approved - pending - rejected,
  }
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
