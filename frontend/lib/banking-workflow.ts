/**
 * Independent-review workflow rules shared by the demo banking service, which
 * enforces them, and the portals, which explain them before an action is
 * attempted. Both read the same checks, so what a reviewer is shown is exactly
 * what the service applies. The backend must enforce equivalent rules
 * server-side; in the browser they exist for demonstration only.
 */
import {
  DAY_MS,
  DISBURSED_STATUSES,
  effectiveAssignmentStatus,
  EXPECTED_DIRECTION,
  isLoanSettlement,
  maskAccountNumber,
  MAX_POSTING,
  postsToAccount,
  startOfDay,
} from "@/lib/banking-rules"
import { accountBalance, batchTotals, collectionDay, collectorCustomerIds, getIndex, isCollectorTransaction, loanPosition, userName } from "@/lib/banking-selectors"
import { formatDate, formatGhs } from "@/lib/format"
import type {
  AssignmentPurpose,
  BankingDataset,
  CollectionInput,
  CollectionMethod,
  CollectorTransactionType,
  EvidenceStatus,
  ExceptionCase,
  FieldAssignment,
  Loan,
  ReconciliationBatch,
  Transaction,
  VisitInput,
  VisitOutcome,
} from "@/src/types/banking.types"

export type CheckStatus = "pass" | "fail" | "warn"

export interface WorkflowCheck {
  id: string
  label: string
  status: CheckStatus
  detail: string
}

const pass = (id: string, label: string, detail: string): WorkflowCheck => ({ id, label, status: "pass", detail })
const fail = (id: string, label: string, detail: string): WorkflowCheck => ({ id, label, status: "fail", detail })
const warn = (id: string, label: string, detail: string): WorkflowCheck => ({ id, label, status: "warn", detail })

/** The first failing check, which is the reason an action is refused. */
export function firstFailure(checks: readonly WorkflowCheck[]): WorkflowCheck | null {
  return checks.find((c) => c.status === "fail") ?? null
}

/* ------------------------------------------------------------ standing -- */

export type ReviewStanding = "own_submission" | "assigned_to_me" | "unassigned" | "assigned_to_other"

/**
 * How a reviewer stands towards an item. Makers never review their own work;
 * an item assigned to another officer cannot be taken over silently.
 */
export function reviewStanding(makerId: string, reviewerId: string | null, userId: string): ReviewStanding {
  if (makerId === userId) return "own_submission"
  if (reviewerId === userId) return "assigned_to_me"
  return reviewerId === null ? "unassigned" : "assigned_to_other"
}

function standingChecks(data: BankingDataset, makerId: string, reviewerId: string | null, userId: string): WorkflowCheck[] {
  const standing = reviewStanding(makerId, reviewerId, userId)
  return [
    standing === "own_submission"
      ? fail("independence", "Independent reviewer", "You submitted this item. A different officer must review it (maker-checker).")
      : pass("independence", "Independent reviewer", `Submitted by ${userName(data, makerId)}, not by you.`),
    standing === "assigned_to_other"
      ? fail("assignment", "Reviewer assignment", `Assigned to ${userName(data, reviewerId)}. Ask an administrator to reassign it; it cannot be taken over.`)
      : pass("assignment", "Reviewer assignment", standing === "assigned_to_me" ? "Assigned to you." : "Unassigned. Deciding it records you as the reviewer."),
  ]
}

/* -------------------------------------------------------- transactions -- */

/** Whether the reviewer may decide (approve or reject) this transaction at all. */
export function transactionDecisionChecks(data: BankingDataset, tx: Transaction, userId: string): WorkflowCheck[] {
  const decided = tx.status !== "pending_verification"
  return [
    decided
      ? fail("status", "Awaiting verification", `Already ${tx.status.replace("_", " ")}${tx.reviewedBy ? ` by ${userName(data, tx.reviewedBy)}` : ""}. Decisions cannot be repeated or changed.`)
      : pass("status", "Awaiting verification", "Pending independent verification."),
    ...standingChecks(data, tx.initiatedBy, tx.assignedReviewerId, userId),
  ]
}

/**
 * Financial validation for approving a posting: linked records, amount,
 * direction, account eligibility, type-specific rules and duplicate guards.
 */
export function transactionPostingChecks(data: BankingDataset, tx: Transaction, now: number): WorkflowCheck[] {
  const index = getIndex(data)
  const checks: WorkflowCheck[] = []
  const account = index.accountsById.get(tx.accountId)
  const customer = index.customersById.get(tx.customerId)

  // Linked records.
  const missing: string[] = []
  if (!account) missing.push(`account ${tx.accountId}`)
  else if (account.customerId !== tx.customerId) missing.push("account belonging to this customer")
  if (!customer) missing.push(`customer ${tx.customerId}`)
  if (tx.loanId && !index.loansById.has(tx.loanId)) missing.push(`loan ${tx.loanId}`)
  if (tx.collectorId && !index.collectorsById.has(tx.collectorId)) missing.push(`collector ${tx.collectorId}`)
  if (tx.assignmentId && !index.assignmentsById.has(tx.assignmentId)) missing.push(`field assignment ${tx.assignmentId}`)
  if (tx.batchId && !index.batchesById.has(tx.batchId)) missing.push(`batch ${tx.batchId}`)
  if (tx.reversalOf && !index.txById.has(tx.reversalOf)) missing.push(`original transaction ${tx.reversalOf}`)
  if (tx.correctionOf && index.txById.get(tx.correctionOf)?.status !== "rejected") missing.push(`rejected original ${tx.correctionOf}`)
  checks.push(
    missing.length
      ? fail("links", "Linked records", `Missing or inconsistent: ${missing.join(", ")}.`)
      : pass("links", "Linked records", "Customer, account and every referenced record exist and agree.")
  )

  // Amount and direction.
  checks.push(
    Number.isInteger(tx.amount) && tx.amount > 0 && tx.amount <= MAX_POSTING
      ? pass("amount", "Valid amount", `${formatGhs(tx.amount)} in whole pesewas, within the ${formatGhs(MAX_POSTING)} demo limit.`)
      : fail("amount", "Valid amount", "The amount must be a positive whole number of pesewas within the demo limit.")
  )
  const original = tx.reversalOf ? index.txById.get(tx.reversalOf) : undefined
  const expected = tx.type === "reversal" ? (original ? (original.direction === "credit" ? "debit" : "credit") : undefined) : EXPECTED_DIRECTION[tx.type]
  checks.push(
    expected === undefined || expected === tx.direction
      ? pass("direction", "Type and direction", `${tx.direction === "credit" ? "Credit" : "Debit"} is consistent with the transaction type.`)
      : fail("direction", "Type and direction", `A ${tx.type.replace("_", " ")} must be a ${expected}.`)
  )

  // Account and customer eligibility.
  if (account && customer) {
    const debitsAccount = tx.direction === "debit" && !isLoanSettlement(tx)
    if (customer.status === "suspended") checks.push(fail("account", "Account eligibility", "The customer is suspended; postings cannot be approved."))
    else if (account.status === "suspended") checks.push(fail("account", "Account eligibility", "The account is suspended; postings cannot be approved."))
    else if (debitsAccount && account.status !== "active") checks.push(fail("account", "Account eligibility", "Debits are only allowed on active accounts."))
    else checks.push(pass("account", "Account eligibility", `Account is ${account.status}; customer is ${customer.status.replace("_", " ")}.`))

    if (debitsAccount) {
      const balance = accountBalance(data, account.id)
      checks.push(
        balance >= tx.amount
          ? pass("funds", "Sufficient approved balance", `Approved balance ${formatGhs(balance)} covers this debit.`)
          : fail("funds", "Sufficient approved balance", `Approved balance ${formatGhs(balance)} is below ${formatGhs(tx.amount)}. Pending credits do not count.`)
      )
    }
  }

  // Type-specific rules.
  if (tx.type === "loan_repayment" && tx.loanId) {
    const loan = index.loansById.get(tx.loanId)
    if (loan) {
      const position = loanPosition(data, loan, now)
      if (!DISBURSED_STATUSES.includes(loan.status) || loan.status === "completed") {
        checks.push(fail("loan", "Loan accepts repayments", `Loan ${loan.id} is ${loan.status.replace("_", " ")}; only disbursed, unpaid loans accept repayments.`))
      } else if (tx.amount > position.outstanding) {
        checks.push(fail("loan", "Within outstanding balance", `${formatGhs(tx.amount)} exceeds the ${formatGhs(position.outstanding)} still owed. Overpayments are not accepted.`))
      } else {
        checks.push(pass("loan", "Within outstanding balance", `${formatGhs(position.outstanding)} owed; this repayment settles the oldest instalments first.`))
      }
    }
  }
  if (tx.type === "loan_disbursement" && tx.loanId) {
    const loan = index.loansById.get(tx.loanId)
    if (loan) {
      const posted = data.transactions.some((t) => t.id !== tx.id && t.loanId === loan.id && t.type === "loan_disbursement" && t.status !== "rejected" && t.status !== "pending_verification")
      if (loan.status !== "approved") checks.push(fail("loan", "Loan ready for disbursement", `Loan ${loan.id} is ${loan.status.replace("_", " ")}; only approved loans can be disbursed.`))
      else if (posted) checks.push(fail("loan", "Loan ready for disbursement", "A disbursement for this loan has already been posted."))
      else if (tx.amount !== loan.principal || tx.accountId !== loan.accountId) checks.push(fail("loan", "Loan ready for disbursement", "Amount and account must equal the approved principal and repayment account."))
      else checks.push(pass("loan", "Loan ready for disbursement", `Approved principal ${formatGhs(loan.principal)} to the loan's own account.`))
    }
  }
  if (tx.type === "reversal" && original) {
    const reversedAlready = original.status === "reversed" || original.reversedBy !== null || data.transactions.some((t) => t.id !== tx.id && t.reversalOf === original.id && t.status === "approved")
    if (original.status !== "approved" && !reversedAlready) checks.push(fail("reversal", "Original can be reversed", `Original ${original.id} is ${original.status.replace("_", " ")}; only approved postings can be reversed.`))
    else if (reversedAlready) checks.push(fail("reversal", "Original can be reversed", `Original ${original.id} has already been reversed. A posting can be reversed only once.`))
    else if (tx.amount !== original.amount || tx.accountId !== original.accountId || tx.loanId !== original.loanId) checks.push(fail("reversal", "Original can be reversed", "A reversal must match the original's amount, account and loan exactly."))
    else checks.push(pass("reversal", "Original can be reversed", `Compensates ${original.id} once; the original record stays unchanged.`))
  }

  // Duplicate-posting guards.
  const decidedBefore = (index.approvalsByItem.get(tx.id) ?? []).some((a) => a.action === "approved" || a.action === "rejected")
  checks.push(
    index.receiptByTx.has(tx.id) || decidedBefore
      ? fail("duplicate", "Not already posted", "A decision or receipt already exists for this transaction.")
      : pass("duplicate", "Not already posted", "No earlier decision, posting or receipt exists for this reference.")
  )

  // Advisory signals: shown to the reviewer, never blocking on their own.
  const openDuplicate = data.exceptions.find((e) => e.entityId === tx.id && e.type === "duplicate_suspected" && e.status !== "resolved")
  if (openDuplicate) checks.push(warn("suspected-duplicate", "Suspected duplicate", `${openDuplicate.id}: ${openDuplicate.description}`))
  if (tx.assignmentId) {
    const assignment = index.assignmentsById.get(tx.assignmentId)
    if (assignment && assignment.expectedAmount > 0 && assignment.expectedAmount !== tx.amount) {
      checks.push(warn("expected", "Matches visit expectation", `Visit ${assignment.id} expected ${formatGhs(assignment.expectedAmount)}; ${formatGhs(tx.amount)} was recorded.`))
    }
  }
  if (tx.collectorId) {
    const collector = index.collectorsById.get(tx.collectorId)
    const user = collector ? index.usersById.get(collector.userId) : undefined
    if (user && user.status !== "active") checks.push(warn("collector", "Collector status", `${user.displayName} is now ${user.status}. Review the entry carefully.`))
  }
  return checks
}

/** Every check that applies to approving a transaction, decision eligibility first. */
export function transactionApprovalChecks(data: BankingDataset, tx: Transaction, userId: string, now: number): WorkflowCheck[] {
  return [...transactionDecisionChecks(data, tx, userId), ...transactionPostingChecks(data, tx, now)]
}

/** Effect of approving on balances, described for the confirmation dialog. */
export function postingEffect(data: BankingDataset, tx: Transaction, now: number): string {
  const index = getIndex(data)
  if (isLoanSettlement(tx) && tx.loanId) {
    const loan = index.loansById.get(tx.loanId)
    if (!loan) return ""
    const owed = loanPosition(data, loan, now).outstanding
    const after = tx.direction === "credit" ? owed - tx.amount : owed + tx.amount
    return `Loan ${loan.id}: outstanding ${formatGhs(owed)} → ${formatGhs(Math.max(0, after))}. The deposit account balance does not change.`
  }
  if (!postsToAccount({ ...tx, status: "approved" })) return ""
  const balance = accountBalance(data, tx.accountId)
  const after = balance + (tx.direction === "credit" ? tx.amount : -tx.amount)
  return `Approved account balance ${formatGhs(balance)} → ${formatGhs(after)}.`
}

/* --------------------------------------------------------------- loans -- */

const MIN_PRINCIPAL = 10_000
const MAX_RATE_BPS = 6000

export function loanDecisionChecks(data: BankingDataset, loan: Loan, userId: string): WorkflowCheck[] {
  return [
    loan.status === "pending_review"
      ? pass("status", "Awaiting review", "Submitted for independent review.")
      : fail("status", "Awaiting review", `This application is ${loan.status.replace("_", " ")}; it is not awaiting a review decision.`),
    ...standingChecks(data, loan.recordedBy, loan.assignedReviewerId, userId),
  ]
}

/** Appraisal checks for approving an application. Warnings inform judgement but do not block. */
export function loanApprovalChecks(data: BankingDataset, loan: Loan, userId: string, now: number): WorkflowCheck[] {
  const index = getIndex(data)
  const customer = index.customersById.get(loan.customerId)
  const account = index.accountsById.get(loan.accountId)
  const checks = loanDecisionChecks(data, loan, userId)
  checks.push(
    !customer
      ? fail("customer", "Customer eligible", "The customer record does not exist.")
      : customer.status !== "active"
        ? fail("customer", "Customer eligible", `The customer is ${customer.status.replace("_", " ")}; loans need an active customer with a complete KYC checklist.`)
        : pass("customer", "Customer eligible", "Active customer with a complete illustrative KYC checklist.")
  )
  checks.push(
    !account || account.customerId !== loan.customerId
      ? fail("account", "Repayment account", "The repayment account is missing or belongs to someone else.")
      : account.status !== "active"
        ? fail("account", "Repayment account", `The repayment account is ${account.status}; it must be active.`)
        : pass("account", "Repayment account", `Active ${account.type} account owned by the customer.`)
  )
  const termsValid =
    Number.isInteger(loan.principal) && loan.principal >= MIN_PRINCIPAL && loan.principal <= MAX_POSTING &&
    Number.isInteger(loan.annualRateBps) && loan.annualRateBps >= 0 && loan.annualRateBps <= MAX_RATE_BPS &&
    Number.isInteger(loan.termMonths) && loan.termMonths >= 1 && loan.termMonths <= 36
  checks.push(
    termsValid
      ? pass("terms", "Terms within demo limits", `${formatGhs(loan.principal)} at ${(loan.annualRateBps / 100).toFixed(2)}% flat over ${loan.termMonths} months.`)
      : fail("terms", "Terms within demo limits", "Principal must be GHS 100–100,000, rate 0–60% and term 1–36 months.")
  )
  const others = (index.loansByCustomer.get(loan.customerId) ?? []).filter((l) => l.id !== loan.id && DISBURSED_STATUSES.includes(l.status) && l.status !== "completed")
  const arrears = others.reduce((n, l) => n + loanPosition(data, l, now).arrears, 0)
  checks.push(
    arrears > 0
      ? warn("exposure", "Existing borrowing", `${others.length} live loan(s) with ${formatGhs(arrears)} in arrears.`)
      : others.length
        ? pass("exposure", "Existing borrowing", `${others.length} live loan(s), none in arrears.`)
        : pass("exposure", "Existing borrowing", "No other live loans.")
  )
  checks.push(warn("affordability", "Affordability", "This prototype has no affordability model. Use the account history and your judgement; no official lending policy is applied."))
  return checks
}

/** Whether an approved loan can have its disbursement posting requested. */
export function disbursementRequestChecks(data: BankingDataset, loan: Loan): WorkflowCheck[] {
  const index = getIndex(data)
  const customer = index.customersById.get(loan.customerId)
  const account = index.accountsById.get(loan.accountId)
  const existing = data.transactions.find((t) => t.loanId === loan.id && t.type === "loan_disbursement" && t.status !== "rejected")
  return [
    loan.status === "approved"
      ? pass("status", "Loan approved", `Approved by ${userName(data, loan.decidedBy)}.`)
      : fail("status", "Loan approved", `The loan is ${loan.status.replace("_", " ")}; only approved, undisbursed loans can be disbursed.`),
    existing
      ? fail("duplicate", "No disbursement in progress", `${existing.id} is already ${existing.status === "approved" ? "posted" : "awaiting verification"}. A loan is disbursed once.`)
      : pass("duplicate", "No disbursement in progress", "No disbursement has been recorded for this loan."),
    !account || account.customerId !== loan.customerId || account.status !== "active" || !customer || customer.status === "suspended"
      ? fail("account", "Target account", "The borrower's repayment account must exist, belong to them and be active, and the customer must not be suspended.")
      : pass("account", "Target account", `Funds are credited to the borrower's own active ${account.type} account.`),
  ]
}

/* ------------------------------------------------------ reconciliation -- */

export interface BatchActionState {
  /** Each value is null when the action is available, otherwise the reason it is not. */
  begin: string | null
  match: string | null
  flag: string | null
  resolve: string | null
}

export function batchActionState(data: BankingDataset, batch: ReconciliationBatch, userId: string): BatchActionState {
  const totals = batchTotals(data, batch)
  const collectorUser = getIndex(data).collectorsById.get(batch.collectorId)?.userId
  const blockedBy =
    collectorUser === userId
      ? "You collected these entries, so you cannot reconcile them."
      : batch.reviewerId && batch.reviewerId !== userId
        ? `Under review by ${userName(data, batch.reviewerId)}. It cannot be taken over.`
        : null
  const pendingNote = totals.pending > 0 ? `${formatGhs(totals.pending)} of entries still await verification.` : null
  const gate = (allowed: boolean, otherwise: string) => blockedBy ?? (allowed ? null : otherwise)
  return {
    begin: gate(batch.status === "discrepancy", "Only batches with a flagged discrepancy are taken under review."),
    match: gate(
      (batch.status === "pending" || batch.status === "under_review") && totals.pending === 0 && totals.difference === 0,
      pendingNote ?? (totals.difference !== 0 ? `Declared cash differs from approved postings by ${formatGhs(totals.difference)}. Amounts are never forced to match.` : "This batch is already closed.")
    ),
    flag: gate(
      batch.status === "pending" && totals.pending === 0 && totals.difference !== 0,
      pendingNote ?? (batch.status !== "pending" ? "Only pending batches can be flagged." : "Declared and approved totals match; mark the batch as matched instead.")
    ),
    resolve: gate(
      batch.status === "under_review" && totals.pending === 0 && totals.unexplained === 0 && totals.difference !== 0,
      batch.status !== "under_review"
        ? "Begin the review before resolving."
        : pendingNote ??
          (totals.difference === 0
            ? "There is no difference left; mark the batch as matched."
            : `${formatGhs(totals.unexplained)} is not explained by rejected entries. It needs a separately approved adjustment, so escalate it instead.`)
    ),
  }
}

/* ---------------------------------------------------------- exceptions -- */

export type ExceptionStanding = "mine" | "unassigned" | "other" | "closed"

export function exceptionStanding(e: ExceptionCase, userId: string): ExceptionStanding {
  if (e.status === "resolved") return "closed"
  if (e.assignedTo === userId) return "mine"
  return e.assignedTo === null ? "unassigned" : "other"
}

/**
 * Why a financial exception cannot be resolved yet: the underlying financial
 * decision or reconciliation must be completed first. Null when it can be.
 */
export function exceptionResolutionBlocker(data: BankingDataset, e: ExceptionCase): string | null {
  if (!e.financial) return null
  const index = getIndex(data)
  if (e.entityType === "transaction") {
    const tx = index.txById.get(e.entityId)
    if (tx?.status === "pending_verification") return `${tx.id} is still pending verification. Approve or reject it first.`
  }
  if (e.entityType === "reconciliation") {
    const batch = index.batchesById.get(e.entityId)
    if (batch && batch.status !== "matched" && batch.status !== "resolved") return `Batch ${batch.id} is ${batch.status.replace("_", " ")}. Reconcile it before resolving this exception.`
  }
  if (e.entityType === "loan") {
    const loan = index.loansById.get(e.entityId)
    if (loan?.status === "pending_review") return `Loan ${loan.id} still awaits a review decision.`
  }
  return null
}

/* ---------------------------------------------------- field collections -- */

export const COLLECTOR_TRANSACTION_TYPES: readonly CollectorTransactionType[] = ["field_collection", "deposit", "loan_repayment"]
export const COLLECTION_METHODS: readonly CollectionMethod[] = ["cash", "mobile_money"]
export const VISIT_OUTCOMES: readonly Exclude<VisitOutcome, "collection_received">[] = ["customer_visited", "customer_unavailable", "follow_up_required", "no_collection", "unable_to_complete"]
export const EVIDENCE_STATUSES: readonly EvidenceStatus[] = ["none", "notes_only", "reference_recorded"]

/** Collections older than this must be recorded at the branch instead. */
export const MAX_COLLECTION_AGE_DAYS = 14
/** Small allowance for device clocks running slightly ahead. */
const CLOCK_TOLERANCE_MS = 5 * 60_000
const SUBMISSION_ID = /^[A-Za-z0-9-]{8,64}$/

/** Which collection types each visit purpose accepts. Follow-up visits take no money. */
export const PURPOSE_COLLECTION_TYPES: Record<AssignmentPurpose, readonly CollectorTransactionType[]> = {
  deposit_collection: ["field_collection", "deposit"],
  loan_repayment: ["loan_repayment"],
  kyc_follow_up: [],
  account_follow_up: [],
}

export interface FieldValidation {
  /** Field-level problems the collector can fix in the form. */
  fields: Record<string, string>
  /** Set when the record is outside the collector's authorized scope; refused and audited. */
  scope: string | null
}

const isLoanOpen = (loan: Loan) => DISBURSED_STATUSES.includes(loan.status) && loan.status !== "completed"

/** Why a field assignment cannot be started or worked on today, or null when it can. */
export function assignmentWorkBlocker(assignment: FieldAssignment, now: number): string | null {
  const status = effectiveAssignmentStatus(assignment, now)
  if (status !== "assigned" && status !== "in_progress" && status !== "overdue") return `This visit is ${status.replace("_", " ")} and cannot be worked on.`
  if (startOfDay(assignment.scheduledFor) > startOfDay(now)) return `This visit is scheduled for ${formatDate(assignment.scheduledFor)}. It can be started on that day.`
  return null
}

function validateFieldTime(fields: Record<string, string>, key: string, value: number, now: number, label: string) {
  if (!Number.isFinite(value)) fields[key] = `Enter the ${label}.`
  else if (value > now + CLOCK_TOLERANCE_MS) fields[key] = `The ${label} cannot be in the future.`
  else if (value < startOfDay(now) - MAX_COLLECTION_AGE_DAYS * DAY_MS) fields[key] = `Records older than ${MAX_COLLECTION_AGE_DAYS} days must be entered at the branch.`
}

/** Shared customer and assignment checks for visits and collections. */
function validateFieldScope(
  data: BankingDataset,
  collectorId: string,
  customerId: string,
  assignmentId: string | null,
  fields: Record<string, string>
): { scope: string | null; assignment: FieldAssignment | undefined } {
  const index = getIndex(data)
  const customer = index.customersById.get(customerId)
  if (!customer || !collectorCustomerIds(data, collectorId).has(customer.id)) {
    return { scope: "This customer is not assigned to you, so no record can be made for them.", assignment: undefined }
  }
  if (customer.status === "suspended") fields.customerId = "This customer is suspended. No field records can be made."
  if (!assignmentId) return { scope: null, assignment: undefined }
  const assignment = index.assignmentsById.get(assignmentId)
  if (!assignment) {
    fields.assignmentId = "Select one of your field assignments."
    return { scope: null, assignment: undefined }
  }
  if (assignment.collectorId !== collectorId) return { scope: "This field assignment belongs to another collector.", assignment: undefined }
  if (assignment.customerId !== customerId) fields.assignmentId = "This assignment is for a different customer."
  return { scope: null, assignment }
}

/**
 * Validates a collection before submission — in the form, the offline queue
 * and the service alike. `correctionOf` keeps a corrected resubmission linked
 * to the visit of its rejected original.
 */
export function validateCollection(data: BankingDataset, collectorId: string, input: CollectionInput, now: number, correctionOf?: Transaction): FieldValidation {
  const fields: Record<string, string> = {}
  const index = getIndex(data)
  const { scope, assignment } = validateFieldScope(data, collectorId, input.customerId, input.assignmentId, fields)
  if (scope) return { fields, scope }

  if (!COLLECTOR_TRANSACTION_TYPES.includes(input.type)) fields.type = "Select a permitted collection type."
  if (assignment && !fields.assignmentId) {
    if (correctionOf) {
      if (correctionOf.assignmentId !== assignment.id) fields.assignmentId = "A correction stays linked to the original visit."
    } else {
      const blocker = assignmentWorkBlocker(assignment, now)
      const accepted = PURPOSE_COLLECTION_TYPES[assignment.purpose]
      if (blocker) fields.assignmentId = blocker
      else if (!accepted.length) fields.assignmentId = "Follow-up visits do not take collections. Record the visit outcome instead."
      else if (!accepted.includes(input.type)) fields.type = `This visit is for a ${assignment.purpose === "loan_repayment" ? "loan repayment" : "deposit collection"}; choose the matching collection type.`
    }
  }
  const account = index.accountsById.get(input.accountId)
  if (!account || account.customerId !== input.customerId) fields.accountId = "Select one of this customer's accounts."
  else if (account.status !== "active") fields.accountId = `Collections can only be recorded on active accounts; this account is ${account.status}.`

  if (input.type === "loan_repayment") {
    const loan = input.loanId ? index.loansById.get(input.loanId) : undefined
    if (!loan || loan.customerId !== input.customerId) fields.loanId = "Select the customer's loan being repaid."
    else if (!isLoanOpen(loan)) fields.loanId = `Loan ${loan.id} is ${loan.status.replace("_", " ")}; only disbursed, unpaid loans accept repayments.`
    else if (account && loan.accountId !== account.id) {
      const repayment = index.accountsById.get(loan.accountId)
      fields.accountId = `Repayments for ${loan.id} are recorded against its repayment account ${maskAccountNumber(repayment?.accountNumber ?? loan.accountId)}.`
    }
  } else if (input.loanId !== null) fields.loanId = "Only loan repayments reference a loan."

  if (!Number.isInteger(input.amount) || input.amount <= 0) fields.amount = "Enter an amount greater than GHS 0.00."
  else if (input.amount > MAX_POSTING) fields.amount = `The amount cannot exceed the ${formatGhs(MAX_POSTING)} demo limit.`
  validateFieldTime(fields, "collectedAt", input.collectedAt, now, "collection date")
  if (!COLLECTION_METHODS.includes(input.method)) fields.method = "Select how the money was received."
  if (input.notes.trim().length > 500) fields.notes = "Keep notes under 500 characters."
  if (typeof input.clientSubmissionId !== "string" || !SUBMISSION_ID.test(input.clientSubmissionId)) fields.clientSubmissionId = "The submission identifier is missing. Start the collection again."
  return { fields, scope: null }
}

/** Validates a field visit that records no money (collections record their own visit). */
export function validateVisit(data: BankingDataset, collectorId: string, input: VisitInput, now: number): FieldValidation {
  const fields: Record<string, string> = {}
  const { scope, assignment } = validateFieldScope(data, collectorId, input.customerId, input.assignmentId, fields)
  if (scope) return { fields, scope }
  if (assignment && !fields.assignmentId) {
    const blocker = assignmentWorkBlocker(assignment, now)
    if (blocker) fields.assignmentId = blocker
  }
  const purpose = assignment?.purpose ?? input.purpose
  if (!(purpose in PURPOSE_COLLECTION_TYPES)) fields.purpose = "Select the visit purpose."
  if (!VISIT_OUTCOMES.includes(input.outcome)) fields.outcome = "Select the visit outcome."
  else if (input.outcome === "customer_visited" && PURPOSE_COLLECTION_TYPES[purpose]?.length) {
    fields.outcome = "Collection visits end with a submitted collection or “No collection received”."
  }
  validateFieldTime(fields, "visitedAt", input.visitedAt, now, "visit time")
  const notes = input.notes.trim()
  if (notes.length > 500) fields.notes = "Keep notes under 500 characters."
  else if (input.outcome !== "customer_visited" && notes.length < 5) fields.notes = "Describe what happened (at least 5 characters)."
  if (input.outcome === "follow_up_required" && input.followUpOn === null) fields.followUpOn = "Choose a follow-up date."
  if (input.followUpOn !== null) {
    if (!Number.isFinite(input.followUpOn) || input.followUpOn < startOfDay(now)) fields.followUpOn = "Choose today or a later date."
    else if (input.followUpOn > startOfDay(now) + 60 * DAY_MS) fields.followUpOn = "Choose a date within the next 60 days."
  }
  if (!EVIDENCE_STATUSES.includes(input.evidence)) fields.evidence = "Select the evidence status."
  else if (input.evidence === "reference_recorded" && input.evidenceNote.trim().length < 3) fields.evidenceNote = "Enter the fictional reference (at least 3 characters)."
  if (input.evidenceNote.trim().length > 200) fields.evidenceNote = "Keep the evidence note under 200 characters."
  if (input.location) {
    if (input.location.source !== "user_provided" && input.location.source !== "simulated") fields.location = "Select where the location came from."
    else if (input.location.description.trim().length < 3 || input.location.description.trim().length > 120) fields.location = "Describe the location in 3–120 characters, or leave it out."
  }
  if (typeof input.clientSubmissionId !== "string" || !SUBMISSION_ID.test(input.clientSubmissionId)) fields.clientSubmissionId = "The submission identifier is missing. Start again."
  return { fields, scope: null }
}

/**
 * Whether a bank officer can close a submitted field visit. Nonfinancial
 * visits (KYC or account follow-ups) may be completed once their outcome is
 * reviewed. A visit whose collections were all rejected can never be marked
 * completed; it is returned for follow-up so the collector revisits it or an
 * administrator reassigns or cancels it. Pending collections and requested
 * corrections decide the visit through their own review instead.
 */
export function assignmentReviewState(data: BankingDataset, assignment: FieldAssignment, now: number): { blocker: string | null; canComplete: boolean } {
  const status = effectiveAssignmentStatus(assignment, now)
  if (status !== "submitted") return { blocker: `This visit is ${status.replace("_", " ")}; only submitted visits are reviewed.`, canComplete: false }
  const linked = assignment.transactionIds.map((id) => getIndex(data).txById.get(id)).filter((t) => t !== undefined)
  const pending = linked.find((t) => t.status === "pending_verification")
  if (pending) return { blocker: `Collection ${pending.id} awaits verification. Its decision closes the visit.`, canComplete: false }
  const awaitingCorrection = linked.find(
    (t) => t.status === "rejected" && !correctionFor(data, t.id) && (getIndex(data).approvalsByItem.get(t.id) ?? []).some((a) => a.action === "correction_requested")
  )
  if (awaitingCorrection) return { blocker: `A correction of ${awaitingCorrection.id} was requested from the collector. The corrected submission closes the visit.`, canComplete: false }
  return { blocker: null, canComplete: PURPOSE_COLLECTION_TYPES[assignment.purpose].length === 0 }
}

/**
 * Why the signed-in collector cannot submit a correction for a transaction,
 * or null when they can: it must be their own rejected submission, the
 * reviewer must have requested a correction, and only one correction may exist.
 */
export function correctionBlocker(data: BankingDataset, tx: Transaction, userId: string): string | null {
  if (tx.initiatedBy !== userId) return "Only the collector who submitted this entry can correct it."
  if (!COLLECTOR_TRANSACTION_TYPES.includes(tx.type as CollectorTransactionType)) return "This type of entry cannot be corrected from the field."
  if (tx.status !== "rejected") return "Only rejected submissions can be corrected."
  if (!(getIndex(data).approvalsByItem.get(tx.id) ?? []).some((a) => a.action === "correction_requested")) {
    return "The reviewer rejected this entry without requesting a correction. Contact your supervisor."
  }
  const existing = correctionFor(data, tx.id)
  if (existing) return `A corrected submission (${existing.id}) already exists for this entry.`
  return null
}

/** The corrected resubmission that replaced a rejected entry, if any. */
export function correctionFor(data: BankingDataset, txId: string): Transaction | undefined {
  return data.transactions.find((t) => t.correctionOf === txId)
}

/**
 * The collector's field entries for one business day that can still be
 * declared: their own collections not yet counted in any reconciliation batch.
 */
export function declarableCollections(data: BankingDataset, collectorId: string, userId: string, businessDate: number): Transaction[] {
  const batched = new Set(data.reconciliations.flatMap((b) => b.transactionIds))
  const day = startOfDay(businessDate)
  return data.transactions.filter(
    (t) =>
      COLLECTOR_TRANSACTION_TYPES.includes(t.type as CollectorTransactionType) &&
      t.channel === "field" &&
      isCollectorTransaction(t, collectorId, userId) &&
      t.batchId === null &&
      !batched.has(t.id) &&
      collectionDay(t) === day
  )
}
