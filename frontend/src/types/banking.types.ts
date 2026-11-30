/**
 * Shared banking domain contracts.
 *
 * Every portal (Administrator, Bank Officer, Collector, Customer) reads the
 * same entities through these types. The demo service implements them over
 * fictional local records today; the Express API will implement the same
 * contracts in the backend phase.
 *
 * MONEY: every amount is an integer number of pesewas (GHS minor units).
 * TIME: every timestamp is epoch milliseconds.
 */
import type { UserRole } from "@/src/types/auth.types"

export type Pesewas = number
export type Timestamp = number

/* ----------------------------------------------------------------- users -- */

export type UserStatus = "active" | "suspended" | "archived"

export interface StaffUser {
  id: string
  displayName: string
  username: string
  email: string
  phone: string
  role: UserRole
  department: string
  status: UserStatus
  createdAt: Timestamp
  lastActiveAt: Timestamp | null
}

export interface CollectorProfile {
  id: string
  userId: string
  area: string
  joinedAt: Timestamp
}

export interface OfficerProfile {
  id: string
  userId: string
  branch: string
  joinedAt: Timestamp
}

/* -------------------------------------------------------------- customers -- */

export type CustomerStatus = "active" | "pending_kyc" | "suspended"

export interface KycChecklist {
  idDocumentRecorded: boolean
  addressConfirmed: boolean
  photoOnFile: boolean
  nextOfKinRecorded: boolean
}

export interface Customer {
  id: string
  fullName: string
  phone: string
  email: string | null
  area: string
  address: string
  occupation: string
  assignedCollectorId: string | null
  /** Linked portal sign-in identity, when the customer has portal access. */
  userId: string | null
  kyc: KycChecklist
  /** Fictional document reference only. No real identity data is stored. */
  idDocumentReference: string | null
  status: CustomerStatus
  registeredAt: Timestamp
  registeredBy: string
}

/* --------------------------------------------------------------- accounts -- */

export type AccountType = "savings" | "current" | "susu"
export type AccountStatus = "active" | "dormant" | "suspended"

export interface BankAccount {
  id: string
  accountNumber: string
  customerId: string
  type: AccountType
  nickname: string
  status: AccountStatus
  openedAt: Timestamp
  openedBy: string
  /** Balance carried in when the account was opened. Never edited afterwards. */
  openingBalance: Pesewas
}

/* ------------------------------------------------------------------ loans -- */

export type LoanStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "rejected"
  | "disbursed"
  | "active"
  | "overdue"
  | "completed"

export interface Loan {
  id: string
  customerId: string
  accountId: string
  purpose: string
  principal: Pesewas
  /** Flat annual interest rate in basis points (e.g. 2400 = 24.00%). */
  annualRateBps: number
  termMonths: number
  status: LoanStatus
  appliedAt: Timestamp
  recordedBy: string
  assignedReviewerId: string | null
  escalated: boolean
  decidedAt: Timestamp | null
  decidedBy: string | null
  disbursedAt: Timestamp | null
  decisionReason: string | null
  /** Reviewer notes added during appraisal. Never change the loan terms. */
  reviewNotes: Note[]
}

export interface RepaymentInstallment {
  number: number
  dueDate: Timestamp
  principal: Pesewas
  interest: Pesewas
  total: Pesewas
  paid: Pesewas
  /** How `paid` is split, pro-rata to the instalment (see LOAN_ASSUMPTIONS). */
  principalPaid: Pesewas
  interestPaid: Pesewas
  status: "paid" | "partial" | "due" | "overdue" | "upcoming"
}

/* ---------------------------------------------------------- field work ---- */

export type AssignmentPurpose =
  | "deposit_collection"
  | "loan_repayment"
  | "kyc_follow_up"
  | "account_follow_up"

export type AssignmentPriority = "low" | "normal" | "high" | "urgent"

export type AssignmentStatus =
  | "assigned"
  | "in_progress"
  | "submitted"
  | "completed"
  | "overdue"
  | "cancelled"

export interface FieldAssignment {
  id: string
  collectorId: string
  customerId: string
  area: string
  purpose: AssignmentPurpose
  expectedAmount: Pesewas
  scheduledFor: Timestamp
  priority: AssignmentPriority
  /** Stored status. "overdue" is derived on read from the scheduled date. */
  status: Exclude<AssignmentStatus, "overdue">
  instructions: string
  createdAt: Timestamp
  createdBy: string
  updatedAt: Timestamp
  cancellationReason: string | null
  transactionIds: string[]
  /** Supervisor notes from administrators or bank officers. */
  notes: Note[]
}

/** Outcome of a collector's field visit. A visit may end without any money changing hands. */
export type VisitOutcome =
  | "customer_visited"
  | "collection_received"
  | "customer_unavailable"
  | "follow_up_required"
  | "no_collection"
  | "unable_to_complete"

/** What supporting documentation the collector recorded. Never a photograph, signature or real document. */
export type EvidenceStatus = "none" | "notes_only" | "reference_recorded"

/** Optional, self-described location. Never GPS tracking; always labelled with its source. */
export interface VisitLocation {
  source: "user_provided" | "simulated"
  description: string
}

export interface FieldVisit {
  id: string
  collectorId: string
  customerId: string
  assignmentId: string | null
  purpose: AssignmentPurpose
  outcome: VisitOutcome
  /** When the visit happened (may be earlier than recording, e.g. offline). */
  visitedAt: Timestamp
  recordedAt: Timestamp
  recordedBy: string
  /** The collection submitted during this visit, if any. */
  transactionId: string | null
  notes: string
  followUpOn: Timestamp | null
  evidence: EvidenceStatus
  /** Fictional reference or description of the evidence; demonstration only. */
  evidenceNote: string
  location: VisitLocation | null
  clientSubmissionId: string | null
}

/* ----------------------------------------------------------- transactions -- */

export type TransactionType =
  | "field_collection"
  | "deposit"
  | "withdrawal"
  | "loan_repayment"
  | "loan_disbursement"
  | "adjustment"
  | "reversal"

export type TransactionStatus = "pending_verification" | "approved" | "rejected" | "reversed"

export type Direction = "credit" | "debit"

/** How a field collection was received. Recorded for reference only; no payment is processed. */
export type CollectionMethod = "cash" | "mobile_money"

/** The only transaction types a collector may submit. Withdrawals, adjustments and disbursements are privileged. */
export type CollectorTransactionType = Extract<TransactionType, "field_collection" | "deposit" | "loan_repayment">

export interface Transaction {
  id: string
  type: TransactionType
  direction: Direction
  amount: Pesewas
  accountId: string
  customerId: string
  loanId: string | null
  collectorId: string | null
  assignmentId: string | null
  batchId: string | null
  channel: "field" | "branch" | "system"
  initiatedBy: string
  createdAt: Timestamp
  status: TransactionStatus
  assignedReviewerId: string | null
  escalated: boolean
  reviewedBy: string | null
  reviewedAt: Timestamp | null
  reviewReason: string | null
  /** For a reversal: the original transaction it compensates. */
  reversalOf: string | null
  /** For a reversed original: the compensating reversal transaction. */
  reversedBy: string | null
  notes: string
  /** When the money was collected in the field; the submission time is `createdAt`. Null for non-field records. */
  collectedAt: Timestamp | null
  collectionMethod: CollectionMethod | null
  /**
   * Idempotency key chosen by the submitting device. Retries and offline
   * synchronization with the same key return the original record instead of
   * creating another one.
   */
  clientSubmissionId: string | null
  /** For a corrected resubmission: the rejected original it replaces. The original is never changed. */
  correctionOf: string | null
}

export type ApprovalItemType = "transaction" | "loan" | "reconciliation"
export type ApprovalAction = "approved" | "rejected" | "escalated" | "reviewer_assigned" | "correction_requested"

export interface ApprovalRecord {
  id: string
  itemType: ApprovalItemType
  itemId: string
  action: ApprovalAction
  actorId: string
  at: Timestamp
  reason: string | null
}

export interface Receipt {
  id: string
  transactionId: string
  issuedAt: Timestamp
}

/* --------------------------------------------------------- reconciliation -- */

export type ReconciliationStatus = "pending" | "matched" | "discrepancy" | "under_review" | "resolved"

export interface Note {
  id: string
  authorId: string
  at: Timestamp
  text: string
}

export interface ReconciliationBatch {
  id: string
  collectorId: string
  businessDate: Timestamp
  /** Cash total declared by the collector at hand-over. */
  declaredTotal: Pesewas
  transactionIds: string[]
  reviewerId: string | null
  status: ReconciliationStatus
  escalated: boolean
  submittedAt: Timestamp
  notes: Note[]
}

/* ------------------------------------------------------------- exceptions -- */

export type ExceptionType =
  | "duplicate_suspected"
  | "missing_data"
  | "reconciliation_discrepancy"
  | "overdue_approval"
  | "overdue_assignment"
  | "validation_failure"

export type ExceptionSeverity = "low" | "medium" | "high" | "critical"
export type ExceptionStatus = "open" | "investigating" | "escalated" | "resolved"

export type EntityType =
  | "user"
  | "customer"
  | "account"
  | "loan"
  | "assignment"
  | "transaction"
  | "reconciliation"
  | "exception"
  | "settings"
  | "system"

export interface ExceptionHistoryEntry {
  at: Timestamp
  actorId: string
  action: string
  detail: string
}

export interface ExceptionCase {
  id: string
  type: ExceptionType
  severity: ExceptionSeverity
  status: ExceptionStatus
  title: string
  description: string
  entityType: EntityType
  entityId: string
  /** Financial exceptions must be resolved through officer review (Phase 4). */
  financial: boolean
  assignedTo: string | null
  createdAt: Timestamp
  notes: Note[]
  history: ExceptionHistoryEntry[]
  resolution: string | null
}

/* ------------------------------------------------------------------ audit -- */

export type AuditResult = "success" | "denied" | "failed"

export interface AuditEvent {
  id: string
  at: Timestamp
  actorId: string
  actorName: string
  actorRole: UserRole | "system"
  action: string
  entityType: EntityType
  entityId: string
  description: string
  before: Record<string, string> | null
  after: Record<string, string> | null
  result: AuditResult
  correlationId: string
}

/* ---------------------------------------------------------- notifications -- */

export type NotificationCategory =
  | "transaction"
  | "loan"
  | "customer"
  | "assignment"
  | "reconciliation"
  | "exception"
  | "system"

export interface AppNotification {
  id: string
  category: NotificationCategory
  title: string
  message: string
  createdAt: Timestamp
  audience: UserRole[]
  /** When set, only this user (within the audience roles) sees the notification. */
  recipientId: string | null
  readBy: string[]
  /**
   * Canonical in-app path of the related record (administrator routes). Each
   * portal maps it to its own page, or hides it when the role has no access.
   */
  link: string | null
}

/* --------------------------------------------------------------- settings -- */

export type DateFormatPreference = "dd MMM yyyy" | "dd/MM/yyyy" | "yyyy-MM-dd"
export type TableDensity = "comfortable" | "compact"

export interface SystemSettings {
  applicationName: string
  institutionDisplayName: string
  dateFormat: DateFormatPreference
  reportPeriodDays: 7 | 30 | 90 | 180
  notificationCategories: Record<NotificationCategory, boolean>
  sidebarCollapsed: boolean
  tableDensity: TableDensity
  pageSize: 10 | 20 | 50
  reducedMotion: boolean
}

/* ---------------------------------------------------------------- dataset -- */

export interface DatasetMeta {
  schemaVersion: number
  seed: number
  generatedAt: Timestamp
}

export interface BankingDataset {
  meta: DatasetMeta
  users: StaffUser[]
  collectors: CollectorProfile[]
  officers: OfficerProfile[]
  customers: Customer[]
  accounts: BankAccount[]
  loans: Loan[]
  assignments: FieldAssignment[]
  visits: FieldVisit[]
  transactions: Transaction[]
  approvals: ApprovalRecord[]
  receipts: Receipt[]
  reconciliations: ReconciliationBatch[]
  exceptions: ExceptionCase[]
  auditEvents: AuditEvent[]
  notifications: AppNotification[]
  settings: SystemSettings
}

/* ------------------------------------------------------- service contract -- */

export type BankingErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "validation_error"
  | "conflict"
  | "invalid_transition"
  | "service_unavailable"

export interface BankingError {
  code: BankingErrorCode
  message: string
  /** Field-level messages keyed by input field name. */
  fields?: Record<string, string>
}

export type BankingResult<T = void> = { ok: true; data: T } | { ok: false; error: BankingError }

/** Staff directory record. Customer portal access is linked from customer records. */
export interface CreateUserInput {
  displayName: string
  username: string
  email: string
  phone: string
  role: Exclude<UserRole, "customer">
  department: string
  /** Required for collectors: the service area they cover. */
  area?: string
  /** Required for bank officers: the branch they work from. */
  branch?: string
}

export interface UpdateUserInput {
  displayName: string
  email: string
  phone: string
  department: string
  area?: string
  branch?: string
}

export interface CustomerInput {
  fullName: string
  phone: string
  email: string
  area: string
  address: string
  occupation: string
  assignedCollectorId: string
  idDocumentReference: string
  kyc: KycChecklist
}

export interface CreateAccountInput {
  customerId: string
  type: AccountType
  nickname: string
}

export interface LoanInput {
  customerId: string
  accountId: string
  purpose: string
  principal: Pesewas
  annualRateBps: number
  termMonths: number
  submit: boolean
}

export interface AssignmentInput {
  collectorId: string
  customerId: string
  purpose: AssignmentPurpose
  expectedAmount: Pesewas
  scheduledFor: Timestamp
  priority: AssignmentPriority
  instructions: string
}

export type ProfileInput = Pick<StaffUser, "displayName" | "phone">

/** A collection entered by a collector. Amounts are integer pesewas. */
export interface CollectionInput {
  /** Idempotency key generated once per collection on the device. */
  clientSubmissionId: string
  customerId: string
  accountId: string
  /** Required for loan repayments, null otherwise. */
  loanId: string | null
  assignmentId: string | null
  type: CollectorTransactionType
  amount: Pesewas
  collectedAt: Timestamp
  method: CollectionMethod
  notes: string
  /** Set when the record was saved in the offline queue first; the time it was queued. */
  queuedAt?: Timestamp | null
}

export interface CollectionSubmission {
  transaction: Transaction
  visit: FieldVisit | null
  /** True when the idempotency key matched an earlier submission and nothing new was created. */
  duplicate: boolean
}

/** A field visit without a collection. Visits with money go through `submitCollection`. */
export interface VisitInput {
  clientSubmissionId: string
  assignmentId: string | null
  customerId: string
  /** Ignored when an assignment is given: the visit takes the assignment's purpose. */
  purpose: AssignmentPurpose
  outcome: Exclude<VisitOutcome, "collection_received">
  visitedAt: Timestamp
  notes: string
  followUpOn: Timestamp | null
  evidence: EvidenceStatus
  evidenceNote: string
  location: VisitLocation | null
  queuedAt?: Timestamp | null
}

export interface VisitSubmission {
  visit: FieldVisit
  duplicate: boolean
}

/** A collector's daily hand-over declaration for independent reconciliation. */
export interface DeclarationInput {
  businessDate: Timestamp
  declaredTotal: Pesewas
  transactionIds: string[]
  note: string
}

/** Exception categories an officer can choose when escalating a pending item. */
export type EscalationCategory = Extract<ExceptionType, "duplicate_suspected" | "missing_data" | "validation_failure" | "overdue_approval">

/**
 * The banking operations every portal uses. The actor is always the signed-in
 * user; implementations must never trust an actor passed from the UI.
 */
export interface BankingService {
  load(): Promise<BankingResult<BankingDataset>>
  /** Where demo records are kept: browser storage, memory only, or nowhere (not connected). */
  getStorageMode(): "browser" | "memory" | "none"
  resetDemoData(): Promise<BankingResult<BankingDataset>>

  createUser(input: CreateUserInput): Promise<BankingResult<StaffUser>>
  updateUser(id: string, input: UpdateUserInput): Promise<BankingResult<StaffUser>>
  setUserStatus(id: string, status: UserStatus, reason: string): Promise<BankingResult<StaffUser>>
  updateProfile(input: ProfileInput): Promise<BankingResult<StaffUser>>

  assignCustomersToCollector(collectorId: string, customerIds: string[]): Promise<BankingResult<number>>

  createCustomer(input: CustomerInput): Promise<BankingResult<Customer>>
  updateCustomer(id: string, input: CustomerInput): Promise<BankingResult<Customer>>
  setCustomerStatus(id: string, status: CustomerStatus, reason: string): Promise<BankingResult<Customer>>

  createAccount(input: CreateAccountInput): Promise<BankingResult<BankAccount>>
  updateAccountNickname(id: string, nickname: string): Promise<BankingResult<BankAccount>>
  setAccountStatus(id: string, status: AccountStatus, reason: string): Promise<BankingResult<BankAccount>>

  createLoan(input: LoanInput): Promise<BankingResult<Loan>>
  updateDraftLoan(id: string, input: LoanInput): Promise<BankingResult<Loan>>

  createAssignment(input: AssignmentInput): Promise<BankingResult<FieldAssignment>>
  updateAssignment(id: string, input: AssignmentInput): Promise<BankingResult<FieldAssignment>>
  reassignAssignment(id: string, collectorId: string, reason: string): Promise<BankingResult<FieldAssignment>>
  cancelAssignment(id: string, reason: string): Promise<BankingResult<FieldAssignment>>

  requestReversal(transactionId: string, reason: string): Promise<BankingResult<Transaction>>

  assignReviewer(itemType: ApprovalItemType, itemId: string, reviewerId: string): Promise<BankingResult>
  /**
   * Administrators escalate items waiting over 24 hours. Bank officers may
   * escalate any pending item they can see, choosing the exception category.
   */
  escalateApproval(itemType: ApprovalItemType, itemId: string, reason: string, exceptionType?: EscalationCategory): Promise<BankingResult>

  /* Independent review (bank officers). The actor is never the maker. */
  claimReview(itemType: Exclude<ApprovalItemType, "reconciliation">, itemId: string): Promise<BankingResult>
  approveTransaction(id: string, note: string): Promise<BankingResult<Transaction>>
  rejectTransaction(id: string, reason: string, options: { requestCorrection: boolean }): Promise<BankingResult<Transaction>>

  approveLoan(id: string, note: string): Promise<BankingResult<Loan>>
  rejectLoan(id: string, reason: string): Promise<BankingResult<Loan>>
  returnLoanForCorrection(id: string, reason: string): Promise<BankingResult<Loan>>
  addLoanNote(id: string, text: string): Promise<BankingResult<Loan>>
  /** Records a pending disbursement posting that a different officer must verify. */
  requestLoanDisbursement(id: string, note: string): Promise<BankingResult<Transaction>>

  addReconciliationNote(batchId: string, text: string): Promise<BankingResult<ReconciliationBatch>>
  beginReconciliationReview(batchId: string): Promise<BankingResult<ReconciliationBatch>>
  markBatchMatched(batchId: string, note: string): Promise<BankingResult<ReconciliationBatch>>
  flagBatchDiscrepancy(batchId: string, reason: string): Promise<BankingResult<ReconciliationBatch>>
  resolveBatchDiscrepancy(batchId: string, findings: string): Promise<BankingResult<ReconciliationBatch>>

  /* Field operations (collectors). Scope is always the signed-in collector's own work. */
  startFieldVisit(assignmentId: string): Promise<BankingResult<FieldAssignment>>
  recordFieldVisit(input: VisitInput): Promise<BankingResult<VisitSubmission>>
  /** Submits a collection for independent verification. It never changes a balance by itself. */
  submitCollection(input: CollectionInput): Promise<BankingResult<CollectionSubmission>>
  /** A linked, new submission replacing a rejected one whose reviewer requested a correction. */
  submitCorrectedCollection(originalId: string, input: CollectionInput): Promise<BankingResult<CollectionSubmission>>
  submitCollectionDeclaration(input: DeclarationInput): Promise<BankingResult<ReconciliationBatch>>

  addAssignmentNote(id: string, text: string): Promise<BankingResult<FieldAssignment>>
  escalateAssignment(id: string, reason: string): Promise<BankingResult<ExceptionCase>>
  /**
   * Bank officer review of a submitted visit: "complete" closes a reviewed
   * nonfinancial visit; "follow_up" returns it to in progress. Never moves money.
   */
  reviewAssignment(id: string, decision: "complete" | "follow_up", note: string): Promise<BankingResult<FieldAssignment>>

  assignException(id: string, userId: string): Promise<BankingResult<ExceptionCase>>
  /** A bank officer takes an unassigned exception and starts the investigation. */
  claimException(id: string): Promise<BankingResult<ExceptionCase>>
  addExceptionNote(id: string, text: string): Promise<BankingResult<ExceptionCase>>
  escalateException(id: string, reason: string): Promise<BankingResult<ExceptionCase>>
  resolveException(id: string, reason: string): Promise<BankingResult<ExceptionCase>>

  markNotificationsRead(ids: string[] | "all"): Promise<BankingResult<number>>
  updateSettings(settings: SystemSettings): Promise<BankingResult<SystemSettings>>
  recordExport(entityType: EntityType, description: string, rowCount: number): Promise<BankingResult>
}
