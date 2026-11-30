/**
 * FRONTEND DEMONSTRATION BANKING SERVICE — NOT A SYSTEM OF RECORD.
 *
 * Implements the BankingService contract over fictional records kept in this
 * browser. It applies the same rules the backend must enforce (permissions,
 * maker-checker separation, valid transitions, immutable approved postings,
 * audit on every meaningful mutation) so the interface behaves realistically,
 * but browser storage can be edited by anyone and is never trusted.
 */
import {
  affectsBalance,
  canEditAssignment,
  canEditLoan,
  canReassignAssignment,
  canRequestReversal,
  canTransitionAssignment,
  canTransitionBatch,
  canTransitionLoan,
  computeBatchTotals,
  computeLoanPosition,
  DAY_MS,
  effectiveAssignmentStatus,
  isLoanSettlement,
  isReceiptEligible,
  loanStatusAfterSettlement,
  maskAccountNumber,
  nextId,
  signedAmount,
  startOfDay,
} from "@/lib/banking-rules"
import { batchTotals, collectorOwnedIds, collectorSeesNotification, customerSeesNotification, isNotificationFor, loanPosition, scopeDatasetForCollector, scopeDatasetForCustomer } from "@/lib/banking-selectors"
import {
  assignmentReviewState,
  assignmentWorkBlocker,
  batchActionState,
  correctionBlocker,
  declarableCollections,
  disbursementRequestChecks,
  exceptionResolutionBlocker,
  exceptionStanding,
  firstFailure,
  loanApprovalChecks,
  loanDecisionChecks,
  reviewStanding,
  transactionApprovalChecks,
  transactionDecisionChecks,
  validateCollection,
  validateVisit,
  type WorkflowCheck,
} from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { can, type Permission, type PermissionLevel } from "@/lib/permissions"
import { isUserRole } from "@/lib/roles"
import { isValidEmail, isValidPhone, isValidUsername, normalizeIdentifier } from "@/lib/validation"
import { ESCALATION_CATEGORY, SERVICE_AREAS, TRANSACTION_TYPE, VISIT_OUTCOME } from "@/lib/banking-labels"
import { DATASET_SCHEMA_VERSION, DEMO_DATA_SEED, generateDemoDataset } from "@/src/services/demo-banking.seed"
import { useAuthStore } from "@/src/stores/authStore"
import type { UserRole } from "@/src/types/auth.types"
import type {
  AppNotification,
  ApprovalItemType,
  ApprovalRecord,
  AssignmentInput,
  AuditEvent,
  AuditResult,
  BankingDataset,
  BankingError,
  BankingErrorCode,
  BankingResult,
  BankingService,
  CollectionInput,
  CollectionSubmission,
  CollectorProfile,
  CustomerInput,
  DatasetMeta,
  EntityType,
  ExceptionCase,
  ExceptionSeverity,
  ExceptionType,
  FieldAssignment,
  FieldVisit,
  Loan,
  LoanInput,
  ReconciliationBatch,
  StaffUser,
  SystemSettings,
  Transaction,
  UpdateUserInput,
} from "@/src/types/banking.types"

const STORAGE_KEY = "nkrankwanta-demo-banking"
/** Where unreadable stored records are kept, instead of being silently discarded. */
const BACKUP_KEY = "nkrankwanta-demo-banking-unreadable"
const SIMULATED_LATENCY_MS = 280

let dataset: BankingDataset | null = null
let storageMode: "browser" | "memory" = "browser"
let correlationCounter = 0

const delay = () => new Promise((resolve) => setTimeout(resolve, SIMULATED_LATENCY_MS))

/* -------------------------------------------------------- persistence -- */

const ARRAY_KEYS = [
  "users", "collectors", "officers", "customers", "accounts", "loans", "assignments", "transactions",
  "approvals", "receipts", "reconciliations", "exceptions", "auditEvents", "notifications",
] as const

/** Structural check of stored data for a given schema version. Field visits arrived in schema 3. */
function hasDatasetShape(value: unknown, version: number): boolean {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<BankingDataset>
  if (candidate.meta?.schemaVersion !== version || typeof candidate.meta.generatedAt !== "number") return false
  if (!candidate.settings || typeof candidate.settings !== "object") return false
  const keys = version >= 3 ? [...ARRAY_KEYS, "visits" as const] : ARRAY_KEYS
  if (!keys.every((key) => Array.isArray(candidate[key]))) return false
  return candidate.users!.every((u) => typeof u?.id === "string" && isUserRole(u.role))
}

function isValidDataset(value: unknown): value is BankingDataset {
  return hasDatasetShape(value, DATASET_SCHEMA_VERSION)
}

/** Phase 4 records (schema 2): no field visits, no collection details or correction links on transactions. */
type TransactionV2 = Omit<Transaction, "collectedAt" | "collectionMethod" | "clientSubmissionId" | "correctionOf">
type DatasetV2 = Omit<BankingDataset, "meta" | "visits" | "transactions"> & {
  meta: Omit<DatasetMeta, "schemaVersion"> & { schemaVersion: 2 }
  transactions: TransactionV2[]
}

/** Phase 3 records (schema 1): additionally no loan or assignment notes, no notification recipients. */
type DatasetV1 = Omit<DatasetV2, "meta" | "loans" | "assignments" | "notifications"> & {
  meta: Omit<DatasetMeta, "schemaVersion"> & { schemaVersion: 1 }
  loans: Omit<Loan, "reviewNotes">[]
  assignments: Omit<FieldAssignment, "notes">[]
  notifications: Omit<AppNotification, "recipientId">[]
}

function systemAudit(data: Pick<BankingDataset, "auditEvents">, action: string, description: string): AuditEvent {
  return {
    id: nextId("DEMO-AUD-", data.auditEvents, 6),
    at: Date.now(),
    actorId: "system",
    actorName: "System",
    actorRole: "system",
    action,
    entityType: "system",
    entityId: "demo-dataset",
    description,
    before: null,
    after: null,
    result: "success",
    correlationId: correlationId(),
  }
}

/**
 * Upgrades schema-1 records in place so demo changes made in Phase 3 survive.
 * Only new, empty fields are added; no existing record or amount is altered.
 */
function migrateV1(v1: DatasetV1): DatasetV2 {
  const migrated: DatasetV2 = {
    ...v1,
    meta: { ...v1.meta, schemaVersion: 2 },
    loans: v1.loans.map((loan) => ({ ...loan, reviewNotes: [] })),
    assignments: v1.assignments.map((assignment) => ({ ...assignment, notes: [] })),
    notifications: v1.notifications.map((n) => ({ ...n, recipientId: null })),
  }
  migrated.auditEvents = [
    ...migrated.auditEvents,
    systemAudit(migrated, "demo.migrated", "Upgraded stored demo records from schema version 1 to 2 (added loan review notes, assignment notes and notification recipients). No existing record was changed."),
  ]
  return migrated
}

/**
 * Upgrades schema-2 records (Phase 4) in place so demo changes made earlier
 * survive. Only new, empty fields are added: an empty field-visit list and
 * null collection details on existing transactions. No amount, status,
 * reference or decision is altered.
 */
function migrateV2(v2: DatasetV2): BankingDataset {
  const migrated: BankingDataset = {
    ...v2,
    meta: { ...v2.meta, schemaVersion: DATASET_SCHEMA_VERSION },
    visits: [],
    transactions: v2.transactions.map((tx) => ({ ...tx, collectedAt: null, collectionMethod: null, clientSubmissionId: null, correctionOf: null })),
  }
  migrated.auditEvents = [
    ...migrated.auditEvents,
    systemAudit(migrated, "demo.migrated", "Upgraded stored demo records from schema version 2 to 3 (added field visits, collection dates and methods, submission identifiers and correction links). No existing record was changed."),
  ]
  return migrated
}

/**
 * Reads stored records, upgrading older versions. Data that cannot be read or
 * upgraded is copied to a backup key before a fresh dataset is generated, and
 * the recovery is recorded in the audit trail.
 */
function readStorage(): BankingDataset | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isValidDataset(parsed)) return parsed
    if (hasDatasetShape(parsed, 2)) return migrateV2(parsed as DatasetV2)
    if (hasDatasetShape(parsed, 1)) return migrateV2(migrateV1(parsed as DatasetV1))
  } catch {
    // Not valid JSON: handled as unreadable below.
  }
  try {
    localStorage.setItem(BACKUP_KEY, raw)
  } catch {
    // Storage full or blocked: the copy cannot be kept, but recovery continues.
  }
  const fresh = generateDemoDataset(Date.now(), DEMO_DATA_SEED)
  fresh.auditEvents = [
    ...fresh.auditEvents,
    systemAudit(fresh, "demo.recovered", `Stored demo records could not be read or upgraded. A copy was kept in this browser under "${BACKUP_KEY}" and a fresh fictional dataset was generated.`),
  ]
  return fresh
}

function writeStorage(data: BankingDataset) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    storageMode = "browser"
  } catch {
    // Quota exceeded or storage blocked: keep working in memory for this tab.
    storageMode = "memory"
  }
}

function current(): BankingDataset {
  if (!dataset) {
    dataset = readStorage() ?? generateDemoDataset(Date.now(), DEMO_DATA_SEED)
    writeStorage(dataset)
  }
  return dataset
}

function commit(next: BankingDataset) {
  dataset = next
  writeStorage(next)
}

/* ------------------------------------------------------------- helpers -- */

function fail(code: BankingErrorCode, message: string, fields?: Record<string, string>): { ok: false; error: BankingError } {
  return { ok: false, error: { code, message, fields } }
}

const ok = <T,>(data: T): { ok: true; data: T } => ({ ok: true, data })

function correlationId() {
  correlationCounter += 1
  return `corr-${Date.now().toString(36)}-${correlationCounter}`
}

function makeAudit(
  data: BankingDataset,
  actor: StaffUser,
  action: string,
  entityType: EntityType,
  entityId: string,
  description: string,
  options: { before?: Record<string, string> | null; after?: Record<string, string> | null; result?: AuditResult } = {}
): AuditEvent {
  return {
    id: nextId("DEMO-AUD-", data.auditEvents, 6),
    at: Date.now(),
    actorId: actor.id,
    actorName: actor.displayName,
    actorRole: actor.role,
    action,
    entityType,
    entityId,
    description,
    before: options.before ?? null,
    after: options.after ?? null,
    result: options.result ?? "success",
    correlationId: correlationId(),
  }
}

function makeNotification(
  data: BankingDataset,
  input: Pick<AppNotification, "category" | "title" | "message" | "link"> & { audience?: UserRole[]; recipientId?: string | null }
): AppNotification {
  return {
    id: nextId("DEMO-NTF-", data.notifications, 4),
    category: input.category,
    title: input.title,
    message: input.message,
    link: input.link,
    audience: input.audience ?? ["administrator"],
    recipientId: input.recipientId ?? null,
    createdAt: Date.now(),
    readBy: [],
  }
}

function makeApproval(data: BankingDataset, record: Omit<ApprovalRecord, "id" | "at">): ApprovalRecord {
  return { ...record, id: nextId("DEMO-APR-", data.approvals, 6), at: Date.now() }
}

const replace = <T extends { id: string }>(list: readonly T[], item: T): T[] => list.map((x) => (x.id === item.id ? item : x))

/** Records a refused action in the audit trail and returns the error. */
function deny(data: BankingDataset, actor: StaffUser, action: string, entityType: EntityType, entityId: string, message: string) {
  return refuse(data, actor, action, entityType, entityId, "forbidden", message)
}

/**
 * Records a refused business-rule action (permission, maker-checker, invalid
 * state or duplicate) in the audit trail and returns the error. Plain input
 * validation, such as a short reason, is returned without an audit entry.
 */
function refuse(data: BankingDataset, actor: StaffUser, action: string, entityType: EntityType, entityId: string, code: BankingErrorCode, message: string) {
  const result: AuditResult = code === "forbidden" ? "denied" : "failed"
  commit({ ...data, auditEvents: [...data.auditEvents, makeAudit(data, actor, action, entityType, entityId, message, { result })] })
  return fail(code, message)
}

/** Error code for a failed workflow check: who may act is a permission matter; state and duplicates are conflicts. */
function codeForCheck(check: WorkflowCheck): BankingErrorCode {
  if (check.id === "independence" || check.id === "assignment") return "forbidden"
  if (check.id === "status") return "invalid_transition"
  if (check.id === "duplicate") return "conflict"
  return "validation_error"
}

function refuseCheck(data: BankingDataset, actor: StaffUser, action: string, entityType: EntityType, entityId: string, check: WorkflowCheck) {
  return refuse(data, actor, action, entityType, entityId, codeForCheck(check), `${check.label}: ${check.detail}`)
}

/**
 * Applies one coordinated change. Every record touched by the operation —
 * postings, approvals, receipts, loans, audit and notifications — is built on
 * a copy and committed together. If anything fails, nothing is saved.
 */
function atomically<T>(data: BankingDataset, actor: StaffUser, action: string, entityType: EntityType, entityId: string, build: (next: BankingDataset, corr: string) => T): BankingResult<T> {
  const next: BankingDataset = { ...data }
  try {
    const value = build(next, correlationId())
    commit(next)
    return ok(value)
  } catch {
    return refuse(data, actor, action, entityType, entityId, "conflict", "The change could not be applied as a single unit, so nothing was saved.")
  }
}

/** Appends to the dataset being assembled; ids stay unique within one operation. */
function addAudit(
  next: BankingDataset,
  actor: StaffUser,
  corr: string,
  action: string,
  entityType: EntityType,
  entityId: string,
  description: string,
  options: { before?: Record<string, string> | null; after?: Record<string, string> | null } = {}
) {
  next.auditEvents = [...next.auditEvents, { ...makeAudit(next, actor, action, entityType, entityId, description, options), correlationId: corr }]
}

function addNotification(next: BankingDataset, input: Parameters<typeof makeNotification>[1]) {
  next.notifications = [...next.notifications, makeNotification(next, input)]
}

function addApproval(next: BankingDataset, record: Omit<ApprovalRecord, "id" | "at">) {
  next.approvals = [...next.approvals, makeApproval(next, record)]
}

/** Tells the maker of an item about the decision, in their own portal only. */
function notifyMaker(next: BankingDataset, makerId: string, input: Pick<AppNotification, "category" | "title" | "message" | "link">) {
  const maker = next.users.find((u) => u.id === makerId)
  if (maker) addNotification(next, { ...input, audience: [maker.role], recipientId: maker.id })
}

/** Tells the collector who owns a field assignment or batch, in their own portal only. */
function notifyCollector(next: BankingDataset, collectorId: string, input: Pick<AppNotification, "category" | "title" | "message" | "link">) {
  const userId = next.collectors.find((c) => c.id === collectorId)?.userId
  if (userId) addNotification(next, { ...input, audience: ["collector"], recipientId: userId })
}

/**
 * Tells a customer about their own record, in their portal only. Messages
 * never name staff or repeat internal review reasons.
 */
function notifyCustomer(next: BankingDataset, customerId: string, input: Pick<AppNotification, "category" | "title" | "message" | "link">) {
  const userId = next.customers.find((c) => c.id === customerId)?.userId
  if (userId) addNotification(next, { ...input, audience: ["customer"], recipientId: userId })
}

/** What the customer is told when one of their transactions is approved. */
function customerApprovalNotice(tx: Transaction): Pick<AppNotification, "category" | "title" | "message" | "link"> {
  const amount = formatGhs(tx.amount)
  if (tx.type === "reversal" && tx.reversalOf) {
    return { category: "transaction", title: "Transaction reversed", message: `${tx.reversalOf} was reversed by ${tx.id} (${amount}). The original record and receipt are kept for your history.`, link: `/admin/transactions?view=${tx.reversalOf}` }
  }
  if (tx.type === "loan_disbursement") {
    return { category: "loan", title: "Loan disbursed", message: `${amount} for loan ${tx.loanId} was credited to your account after independent verification (${tx.id}).`, link: `/admin/loans?view=${tx.loanId}` }
  }
  if (tx.type === "loan_repayment") {
    return { category: "loan", title: "Loan repayment approved", message: `Your repayment ${tx.id} of ${amount} for ${tx.loanId} was independently approved and applied to your loan.`, link: `/admin/transactions?view=${tx.id}` }
  }
  return { category: "transaction", title: "Transaction approved", message: `${tx.id} (${amount}) was independently approved and is now included in your approved balance.`, link: `/admin/transactions?view=${tx.id}` }
}

/** Approved amount that has settled a loan: repayments minus reversed repayments. */
function settledAmount(transactions: readonly Transaction[], loanId: string) {
  return transactions.filter((t) => t.loanId === loanId && isLoanSettlement(t) && affectsBalance(t.status)).reduce((n, t) => n + signedAmount(t), 0)
}

/** Overdue-review exceptions exist only because an item waited; a decision closes them. */
function closeOverdueReviewExceptions(next: BankingDataset, actor: StaffUser, corr: string, itemId: string, outcome: string) {
  const now = Date.now()
  for (const e of next.exceptions) {
    if (e.entityId !== itemId || e.type !== "overdue_approval" || e.status === "resolved") continue
    next.exceptions = replace(next.exceptions, {
      ...e,
      status: "resolved",
      resolution: `Review completed: item ${outcome}.`,
      history: [...e.history, { at: now, actorId: actor.id, action: "Resolved", detail: `Closed when the item was ${outcome}.` }],
    })
    addAudit(next, actor, corr, "exception.resolved", "exception", e.id, `Closed ${e.id} because ${itemId} was ${outcome}.`, { before: { status: e.status }, after: { status: "resolved" } })
  }
}

const isOfficer = (actor: StaffUser) => can(actor.role, "verification", "review")

/** Officers act on exceptions only once they hold them; this explains why not. */
function officerExceptionBlock(data: BankingDataset, actor: StaffUser, e: ExceptionCase): string | null {
  if (!isOfficer(actor)) return null
  const standing = exceptionStanding(e, actor.id)
  if (standing === "unassigned") return "Start the investigation first so the exception is assigned to you."
  if (standing === "other") return `This exception is assigned to ${data.users.find((u) => u.id === e.assignedTo)?.displayName ?? "another reviewer"}.`
  return null
}

type ActorCheck = { ok: true; actor: StaffUser; data: BankingDataset } | { ok: false; error: BankingError }

/**
 * Resolves the signed-in user (standing in for the server session) and checks
 * the role permission matrix. The UI never supplies the actor.
 */
function authorize(permission: Permission, ...levels: PermissionLevel[]): ActorCheck {
  const sessionUser = useAuthStore.getState().user
  if (!sessionUser) return fail("unauthenticated", "Your session has ended. Sign in again.")
  const data = current()
  const actor = data.users.find((u) => u.id === sessionUser.id)
  if (!actor) return fail("forbidden", "Your account is not active.")
  if (actor.status !== "active") {
    return deny(data, actor, `${permission}.inactive_account`, "user", actor.id, `Your staff record is ${actor.status}, so no changes can be made.`)
  }
  if (!can(actor.role, permission, ...levels)) {
    return deny(data, actor, `${permission}.access_denied`, "system", permission, "You do not have permission for this action.")
  }
  return { ok: true, actor, data }
}

const text = (value: string) => value.trim()
const required = (value: string, min: number) => text(value).length >= min

function diff<T extends object>(before: T, after: T, keys: (keyof T)[]) {
  const b: Record<string, string> = {}
  const a: Record<string, string> = {}
  for (const key of keys) {
    const prev = JSON.stringify(before[key] ?? null)
    const next = JSON.stringify(after[key] ?? null)
    if (prev !== next) {
      b[String(key)] = String(before[key] ?? "—")
      a[String(key)] = String(after[key] ?? "—")
    }
  }
  return { before: b, after: a }
}

/* -------------------------------------------------------- user helpers -- */

function validateUserFields(data: BankingDataset, input: UpdateUserInput & { username?: string }, role: UserRole, excludeId: string | null) {
  const fields: Record<string, string> = {}
  if (!required(input.displayName, 3)) fields.displayName = "Enter the full name (at least 3 characters)."
  if (input.username !== undefined) {
    if (!isValidUsername(input.username)) fields.username = "Use 3–32 lowercase letters, numbers, dots, dashes or underscores."
    else if (data.users.some((u) => u.id !== excludeId && u.username === normalizeIdentifier(input.username!))) fields.username = "This username is already in use."
  }
  if (!isValidEmail(input.email)) fields.email = "Enter a valid email address."
  else if (data.users.some((u) => u.id !== excludeId && u.email === normalizeIdentifier(input.email))) fields.email = "This email address is already in use."
  if (!isValidPhone(input.phone)) fields.phone = "Enter a valid phone number (9–15 digits)."
  if (!required(input.department, 2)) fields.department = "Enter a department."
  if (role === "collector" && !SERVICE_AREAS.includes(input.area as (typeof SERVICE_AREAS)[number])) fields.area = "Select a service area."
  if (role === "bank_officer" && !required(input.branch ?? "", 3)) fields.branch = "Enter the branch."
  return fields
}

function isActiveUser(data: BankingDataset, userId: string) {
  return data.users.some((u) => u.id === userId && u.status === "active")
}

function isActiveCollector(data: BankingDataset, collectorId: string) {
  const collector = data.collectors.find((c) => c.id === collectorId)
  return !!collector && isActiveUser(data, collector.userId)
}

/* --------------------------------------------------- approval helpers --- */

function findPendingItem(data: BankingDataset, itemType: ApprovalItemType, itemId: string) {
  if (itemType === "transaction") {
    const tx = data.transactions.find((t) => t.id === itemId)
    if (!tx || tx.status !== "pending_verification") return null
    return { maker: tx.initiatedBy, submittedAt: tx.createdAt, label: tx.id }
  }
  if (itemType === "loan") {
    const loan = data.loans.find((l) => l.id === itemId)
    if (!loan || loan.status !== "pending_review") return null
    return { maker: loan.recordedBy, submittedAt: loan.appliedAt, label: loan.id }
  }
  const batch = data.reconciliations.find((b) => b.id === itemId)
  if (!batch || (batch.status !== "discrepancy" && batch.status !== "under_review")) return null
  const collector = data.collectors.find((c) => c.id === batch.collectorId)
  return { maker: collector?.userId ?? "", submittedAt: batch.submittedAt, label: batch.id }
}

const SEVERITY_ORDER: ExceptionSeverity[] = ["low", "medium", "high", "critical"]

/* ------------------------------------------- reconciliation helper --- */

type BatchAction = "begin" | "match" | "flag" | "resolve"

const BATCH_ACTIONS: Record<BatchAction, { audit: string; verb: string; minText: number; textLabel: string }> = {
  begin: { audit: "reconciliation.review_started", verb: "Started review of", minText: 0, textLabel: "" },
  match: { audit: "reconciliation.matched", verb: "Marked as matched", minText: 0, textLabel: "Match note: " },
  flag: { audit: "reconciliation.discrepancy_flagged", verb: "Flagged a discrepancy in", minText: 10, textLabel: "Discrepancy: " },
  resolve: { audit: "reconciliation.resolved", verb: "Resolved", minText: 20, textLabel: "Findings: " },
}

/**
 * One reconciliation decision. The allowed actions come from the shared
 * workflow rules; amounts are only ever compared, never changed.
 */
async function reconcile(batchId: string, action: BatchAction, note: string, apply: (batch: ReconciliationBatch) => ReconciliationBatch): Promise<BankingResult<ReconciliationBatch>> {
  await delay()
  const check = authorize("reconciliation", "review")
  if (!check.ok) return check
  const { actor, data } = check
  const batch = data.reconciliations.find((b) => b.id === batchId)
  if (!batch) return fail("not_found", "Batch not found.")
  const spec = BATCH_ACTIONS[action]
  if (text(note).length > 500 || (spec.minText > 0 && !required(note, spec.minText))) {
    const message = spec.minText > 0 ? `Enter at least ${spec.minText} characters (up to 500).` : "Keep the note under 500 characters."
    return fail("validation_error", message, { note: message })
  }
  const blocked = batchActionState(data, batch, actor.id)[action]
  if (blocked) {
    const collectorUser = data.collectors.find((c) => c.id === batch.collectorId)?.userId
    const forbidden = collectorUser === actor.id || (batch.reviewerId !== null && batch.reviewerId !== actor.id)
    return refuse(data, actor, spec.audit, "reconciliation", batchId, forbidden ? "forbidden" : "invalid_transition", blocked)
  }
  const target = apply(batch)
  if (!canTransitionBatch(batch.status, target.status)) return refuse(data, actor, spec.audit, "reconciliation", batchId, "invalid_transition", `A ${batch.status.replace("_", " ")} batch cannot become ${target.status.replace("_", " ")}.`)
  const totals = batchTotals(data, batch)

  return atomically(data, actor, spec.audit, "reconciliation", batchId, (next, corr) => {
    const now = Date.now()
    const notes = text(note) ? [...batch.notes, { id: `${batchId}-N${batch.notes.length + 1}`, authorId: actor.id, at: now, text: `${spec.textLabel}${text(note)}` }] : batch.notes
    const updated: ReconciliationBatch = { ...target, reviewerId: actor.id, notes }
    next.reconciliations = replace(next.reconciliations, updated)

    if (action === "begin") {
      addApproval(next, { itemType: "reconciliation", itemId: batchId, action: "reviewer_assigned", actorId: actor.id, reason: `Review started by ${actor.displayName}` })
      // The officer reviewing the batch also takes its unassigned discrepancy cases.
      for (const e of next.exceptions) {
        if (e.entityId !== batchId || e.status === "resolved" || e.assignedTo) continue
        next.exceptions = replace(next.exceptions, { ...e, assignedTo: actor.id, status: e.status === "open" ? "investigating" : e.status, history: [...e.history, { at: now, actorId: actor.id, action: "Investigation started", detail: `Taken with the review of ${batchId}` }] })
      }
    } else if (action === "match" || action === "resolve") {
      addApproval(next, { itemType: "reconciliation", itemId: batchId, action: "approved", actorId: actor.id, reason: action === "match" ? "Declared cash equals approved postings." : text(note) })
    } else if (!next.exceptions.some((e) => e.entityId === batchId && e.status !== "resolved")) {
      next.exceptions = [
        ...next.exceptions,
        {
          id: nextId("DEMO-EXC-", next.exceptions, 4),
          type: "reconciliation_discrepancy",
          severity: Math.abs(totals.unexplained) > 0 ? "high" : "medium",
          status: "investigating",
          title: `Reconciliation difference in ${batchId}`,
          description: `Declared ${formatGhs(totals.declared)} against ${formatGhs(totals.approved)} approved (${formatGhs(totals.difference)} difference). ${text(note)}`,
          entityType: "reconciliation",
          entityId: batchId,
          financial: true,
          assignedTo: actor.id,
          createdAt: now,
          notes: [],
          history: [{ at: now, actorId: actor.id, action: "Opened", detail: `Flagged by ${actor.displayName}` }],
          resolution: null,
        },
      ]
    }
    if (action === "flag") {
      addNotification(next, { category: "reconciliation", title: "Collection discrepancy flagged", message: `${batchId}: declared cash differs from approved postings by ${formatGhs(totals.difference)}.`, link: `/admin/reconciliation?view=${batchId}`, audience: ["administrator", "bank_officer"] })
    }
    if (action !== "begin") {
      const outcome = action === "match" ? "matched: declared cash equals approved postings" : action === "flag" ? `flagged with a ${formatGhs(Math.abs(totals.difference))} difference for review` : "resolved after officer review"
      notifyCollector(next, batch.collectorId, { category: "reconciliation", title: "Reconciliation outcome", message: `Your collection batch ${batchId} for ${formatDate(batch.businessDate)} was ${outcome}.`, link: `/admin/reconciliation?view=${batchId}` })
    }
    addAudit(next, actor, corr, spec.audit, "reconciliation", batchId, `${spec.verb} ${batchId}: declared ${formatGhs(totals.declared)}, approved ${formatGhs(totals.approved)}, difference ${formatGhs(totals.difference)}.${text(note) ? ` ${spec.textLabel}${text(note)}` : ""}`, {
      before: { status: batch.status },
      after: { status: updated.status, reviewer: actor.id },
    })
    return updated
  })
}

/* --------------------------------------------------- collector helpers -- */

type CollectorCheck = { ok: true; actor: StaffUser; data: BankingDataset; collector: CollectorProfile } | { ok: false; error: BankingError }

/** The signed-in, active collector and their profile. Suspended collectors are refused and audited by `authorize`. */
function authorizeCollector(): CollectorCheck {
  const check = authorize("collections", "record")
  if (!check.ok) return check
  const collector = check.data.collectors.find((c) => c.userId === check.actor.id)
  if (!collector) return deny(check.data, check.actor, "collections.no_profile", "user", check.actor.id, "Your account is not linked to a collector profile.")
  return { ...check, collector }
}

/** Identical pending collections from the same collector inside this window are treated as duplicates. */
const DUPLICATE_WINDOW_MS = 2 * 60_000

/**
 * Refuses a collector's field record. Business-rule refusals are audited.
 * When the record came from the offline queue, plain validation failures are
 * audited too and the collector is told in-app, so a failed synchronization
 * is never silent.
 */
function refuseField(
  data: BankingDataset,
  actor: StaffUser,
  action: string,
  entityType: EntityType,
  entityId: string,
  code: BankingErrorCode,
  message: string,
  queuedAt: number | null,
  fields?: Record<string, string>
): { ok: false; error: BankingError } {
  const audited = code !== "validation_error" || queuedAt !== null
  if (audited) {
    const result: AuditResult = code === "forbidden" ? "denied" : "failed"
    const next: BankingDataset = { ...data, auditEvents: [...data.auditEvents, makeAudit(data, actor, action, entityType, entityId, `${queuedAt !== null ? "Offline record refused at synchronization: " : ""}${message}`, { result })] }
    if (queuedAt !== null) {
      addNotification(next, {
        category: "system",
        title: "Queued record needs attention",
        message: `A record queued offline at ${formatDateTime(queuedAt)} could not be synchronized: ${message}`,
        link: null,
        audience: ["collector"],
        recipientId: actor.id,
      })
    }
    commit(next)
  }
  return fail(code, message, fields)
}

/** Repayments already waiting for verification on a loan; they count against what may still be collected. */
function pendingRepayments(data: BankingDataset, loanId: string) {
  return data.transactions.filter((t) => t.loanId === loanId && t.type === "loan_repayment" && t.status === "pending_verification").reduce((n, t) => n + t.amount, 0)
}

/** Moves a field assignment along a path of centralized transitions, or throws (inside `atomically`). */
function advanceAssignment(next: BankingDataset, actor: StaffUser, corr: string, assignment: FieldAssignment, path: FieldAssignment["status"][], reason: string, patch: Partial<FieldAssignment> = {}) {
  const now = Date.now()
  let from = effectiveAssignmentStatus(assignment, now)
  for (const to of path) {
    if (!canTransitionAssignment(from, to)) throw new Error(`invalid assignment transition ${from} → ${to}`)
    addAudit(next, actor, corr, `assignment.${to === "in_progress" ? "started" : to}`, "assignment", assignment.id, `${to === "in_progress" ? "Started" : "Submitted"} field visit ${assignment.id}. ${reason}`, { before: { status: from }, after: { status: to } })
    from = to
  }
  const status = path.at(-1) as Exclude<FieldAssignment["status"], "overdue"> | undefined
  next.assignments = replace(next.assignments, { ...assignment, ...patch, ...(status ? { status } : {}), updatedAt: now })
}

/**
 * Submits a field collection (or a corrected resubmission) as one atomic
 * change: pending transaction, visit record, assignment progress, audit and
 * notifications. Balances never change here; only an independent officer's
 * approval posts the amount.
 */
function submitFieldCollection(data: BankingDataset, actor: StaffUser, collector: CollectorProfile, input: CollectionInput, original: Transaction | null): BankingResult<CollectionSubmission> {
  const action = original ? "transaction.correction_submit" : "transaction.collection_submit"
  const queuedAt = input.queuedAt ?? null
  const now = Date.now()

  // Idempotency: the same device key always returns the record it first created.
  const existing = data.transactions.find((t) => t.clientSubmissionId !== null && t.clientSubmissionId === input.clientSubmissionId)
  if (existing) {
    if (existing.initiatedBy !== actor.id || existing.correctionOf !== (original?.id ?? null)) {
      return refuseField(data, actor, action, "transaction", existing.id, "conflict", "This submission identifier already belongs to a different record.", queuedAt)
    }
    return ok({ transaction: existing, visit: data.visits.find((v) => v.transactionId === existing.id) ?? null, duplicate: true })
  }

  const { fields, scope } = validateCollection(data, collector.id, input, now, original ?? undefined)
  if (scope) return refuseField(data, actor, action, "customer", input.customerId, "forbidden", scope, queuedAt)
  if (!fields.amount && !fields.loanId && input.type === "loan_repayment" && input.loanId) {
    // Only the service holds the full repayment history needed for this check.
    const loan = data.loans.find((l) => l.id === input.loanId)!
    const owed = Math.max(0, loanPosition(data, loan, now).outstanding - pendingRepayments(data, loan.id))
    if (input.amount > owed) fields.amount = `This exceeds the ${formatGhs(owed)} still owed on ${loan.id} after repayments already awaiting verification.`
  }
  if (Object.keys(fields).length) {
    return refuseField(data, actor, action, "transaction", input.clientSubmissionId, "validation_error", queuedAt !== null ? Object.values(fields)[0] : "Check the highlighted fields.", queuedAt, fields)
  }
  const twin = data.transactions.find(
    (t) => t.initiatedBy === actor.id && t.status === "pending_verification" && t.customerId === input.customerId && t.accountId === input.accountId && t.type === input.type && t.amount === input.amount && now - t.createdAt < DUPLICATE_WINDOW_MS
  )
  if (twin) {
    return refuseField(data, actor, action, "transaction", twin.id, "conflict", `An identical collection (${twin.id}) was submitted moments ago and is awaiting verification. Duplicate submissions are blocked; check Collection History.`, queuedAt)
  }

  const assignment = input.assignmentId ? data.assignments.find((a) => a.id === input.assignmentId) : undefined
  const customer = data.customers.find((c) => c.id === input.customerId)!
  const account = data.accounts.find((a) => a.id === input.accountId)!
  return atomically(data, actor, action, "transaction", input.clientSubmissionId, (next, corr) => {
    const id = nextId("DEMO-TXN-", next.transactions, 6)
    if (next.transactions.some((t) => t.id === id)) throw new Error("reference collision")
    const tx: Transaction = {
      id,
      type: input.type,
      direction: "credit",
      amount: input.amount,
      accountId: input.accountId,
      customerId: input.customerId,
      loanId: input.type === "loan_repayment" ? input.loanId : null,
      collectorId: collector.id,
      assignmentId: assignment?.id ?? null,
      batchId: null,
      channel: "field",
      initiatedBy: actor.id,
      createdAt: now,
      status: "pending_verification",
      assignedReviewerId: null,
      escalated: false,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      reversalOf: null,
      reversedBy: null,
      notes: text(input.notes),
      collectedAt: input.collectedAt,
      collectionMethod: input.method,
      clientSubmissionId: input.clientSubmissionId,
      correctionOf: original?.id ?? null,
    }
    next.transactions = [...next.transactions, tx]
    const offline = queuedAt !== null ? ` Recorded offline at ${formatDateTime(queuedAt)} and synchronized.` : ""

    let visit: FieldVisit | null = null
    if (original) {
      if (assignment) next.assignments = replace(next.assignments, { ...assignment, transactionIds: [...assignment.transactionIds, id], updatedAt: now })
      addAudit(next, actor, corr, "transaction.correction_submitted", "transaction", id, `Submitted ${id} (${formatGhs(tx.amount)}) as a corrected resubmission of rejected ${original.id} (${formatGhs(original.amount)}). The original record and its rejection are unchanged; the correction awaits a new independent review.${offline}`, {
        after: { status: "pending_verification", correctionOf: original.id, amount: String(tx.amount) },
      })
    } else {
      if (assignment) {
        const from = effectiveAssignmentStatus(assignment, now)
        advanceAssignment(next, actor, corr, assignment, from === "assigned" ? ["in_progress", "submitted"] : ["submitted"], `Collection ${id} recorded; the visit completes only when the collection is approved.`, { transactionIds: [...assignment.transactionIds, id] })
      }
      visit = {
        id: nextId("DEMO-VIS-", next.visits, 4),
        collectorId: collector.id,
        customerId: input.customerId,
        assignmentId: assignment?.id ?? null,
        purpose: assignment?.purpose ?? (input.type === "loan_repayment" ? "loan_repayment" : "deposit_collection"),
        outcome: "collection_received",
        visitedAt: input.collectedAt,
        recordedAt: now,
        recordedBy: actor.id,
        transactionId: id,
        notes: text(input.notes),
        followUpOn: null,
        evidence: text(input.notes) ? "notes_only" : "none",
        evidenceNote: "",
        location: null,
        clientSubmissionId: input.clientSubmissionId,
      }
      next.visits = [...next.visits, visit]
      addAudit(next, actor, corr, "transaction.collection_submitted", "transaction", id, `Submitted ${TRANSACTION_TYPE[tx.type].toLowerCase()} ${id} of ${formatGhs(tx.amount)} for ${customer.fullName} (${maskAccountNumber(account.accountNumber)}). Pending independent verification; no balance changed.${offline}`, {
        after: { status: "pending_verification", amount: String(tx.amount), visit: visit.id, assignment: assignment?.id ?? "none" },
      })
    }
    const link = `/admin/transactions?view=${id}`
    addNotification(next, {
      category: "transaction",
      title: original ? "Corrected collection awaiting verification" : "Collection awaiting verification",
      message: `${id} (${formatGhs(tx.amount)}) from ${actor.displayName} for ${customer.fullName} needs independent verification.${original ? ` It corrects rejected ${original.id}.` : ""}`,
      link,
      audience: ["administrator", "bank_officer"],
    })
    addNotification(next, {
      category: "transaction",
      title: original ? "Corrected collection submitted" : "Collection submitted",
      message: `${id} (${formatGhs(tx.amount)}) is awaiting independent verification. It has not been approved yet.`,
      link,
      audience: ["collector"],
      recipientId: actor.id,
    })
    notifyCustomer(next, input.customerId, {
      category: "transaction",
      title: "Collection recorded",
      message: `${id} (${formatGhs(tx.amount)}) was recorded by your collector and is awaiting independent verification by the bank. It is not part of your approved balance yet.`,
      link,
    })
    return { transaction: tx, visit, duplicate: false }
  })
}

/* ------------------------------------------------------------- service -- */

export const demoBankingService: BankingService = {
  async load() {
    // Simulate network latency on the first read only; later reads are refreshes.
    if (!dataset) await delay()
    // Like the backend API, collectors receive only their own field work and customers only their own records.
    const session = useAuthStore.getState().user
    if (session?.role === "collector") return ok(scopeDatasetForCollector(current(), session.id))
    if (session?.role === "customer") return ok(scopeDatasetForCustomer(current(), session.id))
    return ok(current())
  },

  getStorageMode() {
    return storageMode
  },

  async resetDemoData() {
    await delay()
    const check = authorize("settings", "manage")
    if (!check.ok) return check
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Storage unavailable; the in-memory dataset is still replaced below.
    }
    const fresh = generateDemoDataset(Date.now(), DEMO_DATA_SEED)
    const actor = fresh.users.find((u) => u.id === check.actor.id) ?? check.actor
    commit({
      ...fresh,
      auditEvents: [...fresh.auditEvents, makeAudit(fresh, actor, "demo.reset", "system", "demo-dataset", "Reset all demo records to the original seed.")],
    })
    return ok(current())
  },

  /* --------------------------------------------------------- users ---- */

  async createUser(input) {
    await delay()
    const check = authorize("users", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    if (!["administrator", "bank_officer", "collector"].includes(input.role)) {
      return fail("validation_error", "Customer portal access is linked from customer records.", { role: "Select a staff role." })
    }
    const fields = validateUserFields(data, input, input.role, null)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)

    const now = Date.now()
    const user: StaffUser = {
      id: nextId("demo-usr-", data.users, 3),
      displayName: text(input.displayName),
      username: normalizeIdentifier(input.username),
      email: normalizeIdentifier(input.email),
      phone: text(input.phone),
      role: input.role,
      department: text(input.department),
      status: "active",
      createdAt: now,
      lastActiveAt: null,
    }
    const next: BankingDataset = { ...data, users: [...data.users, user] }
    let reference = user.id
    if (input.role === "collector") {
      const profile = { id: nextId("DEMO-COL-", data.collectors, 3), userId: user.id, area: input.area!, joinedAt: now }
      next.collectors = [...data.collectors, profile]
      reference = profile.id
    } else if (input.role === "bank_officer") {
      const profile = { id: nextId("DEMO-OFF-", data.officers, 3), userId: user.id, branch: text(input.branch!), joinedAt: now }
      next.officers = [...data.officers, profile]
      reference = profile.id
    }
    next.auditEvents = [
      ...data.auditEvents,
      makeAudit(data, actor, "user.created", "user", user.id, `Created ${input.role.replace("_", " ")} record ${user.displayName} (${reference}). No sign-in account was created.`, {
        after: { role: user.role, username: user.username, email: user.email, status: "active" },
      }),
    ]
    commit(next)
    return ok(user)
  },

  async updateUser(id, input) {
    await delay()
    const check = authorize("users", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.users.find((u) => u.id === id)
    if (!existing) return fail("not_found", "User not found.")
    if (existing.status === "archived") return fail("invalid_transition", "Archived users cannot be edited. Reactivate the user first.")
    const fields = validateUserFields(data, input, existing.role, id)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)

    const updated: StaffUser = {
      ...existing,
      displayName: text(input.displayName),
      email: normalizeIdentifier(input.email),
      phone: text(input.phone),
      department: text(input.department),
    }
    const next: BankingDataset = { ...data, users: replace(data.users, updated) }
    const changes = diff(existing, updated, ["displayName", "email", "phone", "department"])
    if (existing.role === "collector" && input.area) {
      const profile = data.collectors.find((c) => c.userId === id)
      if (profile && profile.area !== input.area) {
        next.collectors = replace(data.collectors, { ...profile, area: input.area })
        changes.before.area = profile.area
        changes.after.area = input.area
      }
    }
    if (existing.role === "bank_officer" && input.branch) {
      const profile = data.officers.find((o) => o.userId === id)
      if (profile && profile.branch !== text(input.branch)) {
        next.officers = replace(data.officers, { ...profile, branch: text(input.branch) })
        changes.before.branch = profile.branch
        changes.after.branch = text(input.branch)
      }
    }
    next.auditEvents = [...data.auditEvents, makeAudit(data, actor, "user.updated", "user", id, `Updated user ${updated.displayName}.`, changes)]
    commit(next)
    return ok(updated)
  },

  async setUserStatus(id, status, reason) {
    await delay()
    const check = authorize("users", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.users.find((u) => u.id === id)
    if (!existing) return fail("not_found", "User not found.")
    if (existing.status === status) return fail("invalid_transition", `This user is already ${status}.`)
    if (status !== "active" && !required(reason, 5)) {
      return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    }
    if (id === actor.id && status !== "active") {
      return deny(data, actor, `user.${status === "suspended" ? "suspend" : "archive"}`, "user", id, "You cannot suspend or archive your own account.")
    }
    if (existing.role === "administrator" && existing.status === "active" && status !== "active") {
      const otherAdmins = data.users.filter((u) => u.role === "administrator" && u.status === "active" && u.id !== id)
      if (otherAdmins.length === 0) {
        return deny(data, actor, `user.${status}`, "user", id, "At least one active administrator must remain.")
      }
    }
    const updated: StaffUser = { ...existing, status }
    const verb = status === "active" ? "Activated" : status === "suspended" ? "Suspended" : "Archived"
    commit({
      ...data,
      users: replace(data.users, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, `user.${status === "active" ? "activated" : status}`, "user", id, `${verb} ${existing.displayName}.${reason ? ` Reason: ${text(reason)}` : ""}`, {
          before: { status: existing.status },
          after: { status },
        }),
      ],
    })
    return ok(updated)
  },

  async updateProfile(input) {
    await delay()
    const sessionUser = useAuthStore.getState().user
    if (!sessionUser) return fail("unauthenticated", "Your session has ended. Sign in again.")
    const data = current()
    const existing = data.users.find((u) => u.id === sessionUser.id)
    if (!existing) return fail("not_found", "Profile not found.")
    if (existing.role === "customer") return deny(data, existing, "profile.update", "user", existing.id, "Customer names and contact details are verified by the bank and can only be changed by authorized staff.")
    const fields: Record<string, string> = {}
    if (!required(input.displayName, 3)) fields.displayName = "Enter your full name (at least 3 characters)."
    if (!isValidPhone(input.phone)) fields.phone = "Enter a valid phone number (9–15 digits)."
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const updated = { ...existing, displayName: text(input.displayName), phone: text(input.phone) }
    commit({
      ...data,
      users: replace(data.users, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, existing, "profile.updated", "user", existing.id, "Updated own profile details.", diff(existing, updated, ["displayName", "phone"]))],
    })
    return ok(updated)
  },

  async assignCustomersToCollector(collectorId, customerIds) {
    await delay()
    const check = authorize("customers", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    if (!isActiveCollector(data, collectorId)) return fail("validation_error", "Customers can only be assigned to an active collector.")
    if (!customerIds.length) return fail("validation_error", "Select at least one customer.")
    const ids = new Set(customerIds)
    if (data.customers.filter((c) => ids.has(c.id)).length !== ids.size) return fail("not_found", "One or more customers were not found.")
    const moved = data.customers.filter((c) => ids.has(c.id) && c.assignedCollectorId !== collectorId)
    commit({
      ...data,
      customers: data.customers.map((c) => (ids.has(c.id) ? { ...c, assignedCollectorId: collectorId } : c)),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "collector.customers_assigned", "user", collectorId, `Assigned ${moved.length} customer(s) to ${collectorId}: ${moved.map((c) => c.id).join(", ") || "no changes"}.`, {
          after: { customers: String(moved.length) },
        }),
      ],
    })
    return ok(moved.length)
  },

  /* ----------------------------------------------------- customers ---- */

  async createCustomer(input) {
    await delay()
    const check = authorize("customers", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const fields = validateCustomer(data, input, null)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const complete = Object.values(input.kyc).every(Boolean)
    const customer = {
      id: nextId("DEMO-CUS-", data.customers, 3),
      fullName: text(input.fullName),
      phone: text(input.phone),
      email: input.email.trim() ? normalizeIdentifier(input.email) : null,
      area: input.area,
      address: text(input.address),
      occupation: text(input.occupation),
      assignedCollectorId: input.assignedCollectorId,
      userId: null,
      kyc: { ...input.kyc },
      idDocumentReference: input.idDocumentReference.trim() || null,
      status: complete ? ("active" as const) : ("pending_kyc" as const),
      registeredAt: Date.now(),
      registeredBy: actor.id,
    }
    commit({
      ...data,
      customers: [...data.customers, customer],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "customer.registered", "customer", customer.id, `Registered customer ${customer.fullName}.`, {
          after: { status: customer.status, area: customer.area, collector: customer.assignedCollectorId },
        }),
      ],
      notifications: [
        ...data.notifications,
        makeNotification(data, {
          category: "customer",
          title: "New customer registered",
          message: `${customer.fullName} (${customer.id}) was registered${complete ? "" : " with KYC items outstanding"}.`,
          link: `/admin/customers?view=${customer.id}`,
          audience: ["administrator", "bank_officer"],
        }),
      ],
    })
    return ok(customer)
  },

  async updateCustomer(id, input) {
    await delay()
    const check = authorize("customers", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.customers.find((c) => c.id === id)
    if (!existing) return fail("not_found", "Customer not found.")
    const fields = validateCustomer(data, input, id)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const complete = Object.values(input.kyc).every(Boolean)
    const updated = {
      ...existing,
      fullName: text(input.fullName),
      phone: text(input.phone),
      email: input.email.trim() ? normalizeIdentifier(input.email) : null,
      area: input.area,
      address: text(input.address),
      occupation: text(input.occupation),
      assignedCollectorId: input.assignedCollectorId,
      kyc: { ...input.kyc },
      idDocumentReference: input.idDocumentReference.trim() || null,
      status: existing.status === "suspended" ? existing.status : complete ? ("active" as const) : ("pending_kyc" as const),
    }
    const changes = diff(existing, updated, ["fullName", "phone", "email", "area", "address", "occupation", "assignedCollectorId", "idDocumentReference", "status"])
    const kycBefore = Object.values(existing.kyc).filter(Boolean).length
    const kycAfter = Object.values(updated.kyc).filter(Boolean).length
    if (kycBefore !== kycAfter) {
      changes.before.kyc = `${kycBefore}/4`
      changes.after.kyc = `${kycAfter}/4`
    }
    commit({
      ...data,
      customers: replace(data.customers, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "customer.updated", "customer", id, `Updated customer ${updated.fullName}.`, changes)],
    })
    return ok(updated)
  },

  async setCustomerStatus(id, status, reason) {
    await delay()
    const check = authorize("customers", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.customers.find((c) => c.id === id)
    if (!existing) return fail("not_found", "Customer not found.")
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    const complete = Object.values(existing.kyc).every(Boolean)
    const target = status === "active" && !complete ? "pending_kyc" : status
    if (existing.status === target) return fail("invalid_transition", "The customer already has this status.")
    const updated = { ...existing, status: target }
    commit({
      ...data,
      customers: replace(data.customers, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, `customer.${target === "suspended" ? "suspended" : "activated"}`, "customer", id, `Changed status of ${existing.fullName}. Reason: ${text(reason)}`, {
          before: { status: existing.status },
          after: { status: target },
        }),
      ],
    })
    return ok(updated)
  },

  /* ------------------------------------------------------ accounts ---- */

  async createAccount(input) {
    await delay()
    const check = authorize("accounts", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const customer = data.customers.find((c) => c.id === input.customerId)
    const fields: Record<string, string> = {}
    if (!customer) fields.customerId = "Select a customer."
    else if (customer.status === "suspended") fields.customerId = "Accounts cannot be opened for a suspended customer."
    if (!["savings", "current", "susu"].includes(input.type)) fields.type = "Select an account type."
    if (!required(input.nickname, 2)) fields.nickname = "Enter an account name (at least 2 characters)."
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const id = nextId("DEMO-ACC-", data.accounts, 4)
    const account = {
      id,
      accountNumber: `NKB-DEMO-${100000 + Number(id.slice(-4))}`,
      customerId: input.customerId,
      type: input.type,
      nickname: text(input.nickname),
      status: "active" as const,
      openedAt: Date.now(),
      openedBy: actor.id,
      openingBalance: 0,
    }
    if (data.accounts.some((a) => a.accountNumber === account.accountNumber)) return fail("conflict", "Account number already exists. Try again.")
    commit({
      ...data,
      accounts: [...data.accounts, account],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "account.created", "account", id, `Opened ${input.type} account ${account.accountNumber} for ${customer!.fullName}. Opening balance GHS 0.00; funds arrive only through verified transactions.`, {
          after: { status: "active", type: input.type, customer: input.customerId },
        }),
      ],
    })
    return ok(account)
  },

  async updateAccountNickname(id, nickname) {
    await delay()
    const check = authorize("accounts", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.accounts.find((a) => a.id === id)
    if (!existing) return fail("not_found", "Account not found.")
    if (!required(nickname, 2)) return fail("validation_error", "Enter an account name.", { nickname: "Enter an account name (at least 2 characters)." })
    const updated = { ...existing, nickname: text(nickname) }
    commit({
      ...data,
      accounts: replace(data.accounts, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "account.updated", "account", id, `Renamed account ${existing.accountNumber}.`, diff(existing, updated, ["nickname"]))],
    })
    return ok(updated)
  },

  async setAccountStatus(id, status, reason) {
    await delay()
    const check = authorize("accounts", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.accounts.find((a) => a.id === id)
    if (!existing) return fail("not_found", "Account not found.")
    if (existing.status === status) return fail("invalid_transition", "The account already has this status.")
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    const customer = data.customers.find((c) => c.id === existing.customerId)
    if (status === "active" && customer?.status === "suspended") return fail("invalid_transition", "Reactivate the customer before reactivating the account.")
    const updated = { ...existing, status }
    commit({
      ...data,
      accounts: replace(data.accounts, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, `account.${status}`, "account", id, `Changed account ${existing.accountNumber} status. Reason: ${text(reason)}`, {
          before: { status: existing.status },
          after: { status },
        }),
      ],
    })
    return ok(updated)
  },

  /* --------------------------------------------------------- loans ---- */

  async createLoan(input) {
    await delay()
    const check = authorize("loans", "record", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const fields = validateLoan(data, input)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const loan = {
      id: nextId("DEMO-LN-", data.loans, 4),
      customerId: input.customerId,
      accountId: input.accountId,
      purpose: text(input.purpose),
      principal: input.principal,
      annualRateBps: input.annualRateBps,
      termMonths: input.termMonths,
      status: input.submit ? ("pending_review" as const) : ("draft" as const),
      appliedAt: Date.now(),
      recordedBy: actor.id,
      assignedReviewerId: null,
      escalated: false,
      decidedAt: null,
      decidedBy: null,
      disbursedAt: null,
      decisionReason: null,
      reviewNotes: [],
    }
    const next: BankingDataset = {
      ...data,
      loans: [...data.loans, loan],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, input.submit ? "loan.application_recorded" : "loan.draft_saved", "loan", loan.id, `${input.submit ? "Recorded and submitted" : "Saved draft"} loan application ${loan.id}.`, {
          after: { status: loan.status, principal: String(loan.principal), termMonths: String(loan.termMonths) },
        }),
      ],
    }
    if (input.submit) {
      next.notifications = [
        ...data.notifications,
        makeNotification(data, { category: "loan", title: "Loan application pending review", message: `${loan.id} was submitted for independent review.`, link: `/admin/loans?view=${loan.id}`, audience: ["administrator", "bank_officer"] }),
      ]
    }
    commit(next)
    return ok(loan)
  },

  async updateDraftLoan(id, input) {
    await delay()
    const check = authorize("loans", "record", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.loans.find((l) => l.id === id)
    if (!existing) return fail("not_found", "Loan not found.")
    if (!canEditLoan(existing)) return fail("invalid_transition", "Only draft applications can be edited.")
    const fields = validateLoan(data, input)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const updated = {
      ...existing,
      customerId: input.customerId,
      accountId: input.accountId,
      purpose: text(input.purpose),
      principal: input.principal,
      annualRateBps: input.annualRateBps,
      termMonths: input.termMonths,
      status: input.submit ? ("pending_review" as const) : ("draft" as const),
      appliedAt: input.submit ? Date.now() : existing.appliedAt,
    }
    const next: BankingDataset = {
      ...data,
      loans: replace(data.loans, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, input.submit ? "loan.submitted" : "loan.draft_updated", "loan", id, `${input.submit ? "Submitted" : "Updated draft"} loan application ${id}.`, diff(existing, updated, ["purpose", "principal", "annualRateBps", "termMonths", "status"])),
      ],
    }
    if (input.submit) {
      next.notifications = [
        ...data.notifications,
        makeNotification(data, { category: "loan", title: "Loan application pending review", message: `${id} was submitted for independent review.`, link: `/admin/loans?view=${id}`, audience: ["administrator", "bank_officer"] }),
      ]
    }
    commit(next)
    return ok(updated)
  },

  /* --------------------------------------------------- assignments ---- */

  async createAssignment(input) {
    await delay()
    const check = authorize("assignments", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const fields = validateAssignment(data, input)
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const customer = data.customers.find((c) => c.id === input.customerId)!
    const now = Date.now()
    const assignment = {
      id: nextId("DEMO-FA-", data.assignments, 4),
      collectorId: input.collectorId,
      customerId: input.customerId,
      area: customer.area,
      purpose: input.purpose,
      expectedAmount: input.expectedAmount,
      scheduledFor: input.scheduledFor,
      priority: input.priority,
      status: "assigned" as const,
      instructions: text(input.instructions),
      createdAt: now,
      createdBy: actor.id,
      updatedAt: now,
      cancellationReason: null,
      transactionIds: [],
      notes: [],
    }
    const next: BankingDataset = {
      ...data,
      assignments: [...data.assignments, assignment],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "assignment.created", "assignment", assignment.id, `Created field assignment ${assignment.id} for ${customer.fullName}.`, {
          after: { status: "assigned", collector: input.collectorId, priority: input.priority },
        }),
      ],
    }
    const link = `/admin/assignments?view=${assignment.id}`
    addNotification(next, { category: "assignment", title: "Field visit assigned", message: `${assignment.id}: visit ${customer.fullName} in ${customer.area}.`, link, audience: ["administrator"] })
    // Only the assigned collector is told; other collectors never see this visit.
    notifyCollector(next, input.collectorId, { category: "assignment", title: "New field visit assigned", message: `${assignment.id}: visit ${customer.fullName} in ${customer.area} on ${formatDate(input.scheduledFor)}.`, link })
    commit(next)
    return ok(assignment)
  },

  async updateAssignment(id, input) {
    await delay()
    const check = authorize("assignments", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.assignments.find((a) => a.id === id)
    if (!existing) return fail("not_found", "Assignment not found.")
    if (!canEditAssignment(effectiveAssignmentStatus(existing, Date.now()))) {
      return fail("invalid_transition", "Only assigned or overdue visits that have not started can be edited.")
    }
    const fields = validateAssignment(data, { ...input, collectorId: existing.collectorId })
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const customer = data.customers.find((c) => c.id === input.customerId)!
    const updated = {
      ...existing,
      customerId: input.customerId,
      area: customer.area,
      purpose: input.purpose,
      expectedAmount: input.expectedAmount,
      scheduledFor: input.scheduledFor,
      priority: input.priority,
      instructions: text(input.instructions),
      updatedAt: Date.now(),
    }
    const next: BankingDataset = {
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "assignment.updated", "assignment", id, `Updated field assignment ${id}.`, diff(existing, updated, ["customerId", "purpose", "expectedAmount", "scheduledFor", "priority", "instructions"]))],
    }
    notifyCollector(next, existing.collectorId, { category: "assignment", title: "Field visit updated", message: `${id}: details changed by ${actor.displayName}. Visit ${customer.fullName} on ${formatDate(updated.scheduledFor)}.`, link: `/admin/assignments?view=${id}` })
    commit(next)
    return ok(updated)
  },

  async reassignAssignment(id, collectorId, reason) {
    await delay()
    const check = authorize("assignments", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.assignments.find((a) => a.id === id)
    if (!existing) return fail("not_found", "Assignment not found.")
    if (!canReassignAssignment(effectiveAssignmentStatus(existing, Date.now()))) return fail("invalid_transition", "Submitted, completed or cancelled visits cannot be reassigned.")
    if (collectorId === existing.collectorId) return fail("validation_error", "Select a different collector.", { collectorId: "Select a different collector." })
    if (!isActiveCollector(data, collectorId)) return fail("validation_error", "Suspended or archived collectors cannot receive assignments.", { collectorId: "Select an active collector." })
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    const updated = { ...existing, collectorId, status: "assigned" as const, updatedAt: Date.now() }
    const next: BankingDataset = {
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "assignment.reassigned", "assignment", id, `Reassigned ${id}. Reason: ${text(reason)}`, { before: { collector: existing.collectorId }, after: { collector: collectorId } }),
      ],
    }
    const link = `/admin/assignments?view=${id}`
    addNotification(next, { category: "assignment", title: "Field visit reassigned", message: `${id} was reassigned to ${collectorId}.`, link, audience: ["administrator"] })
    // The previous collector loses access to the visit, so their notice carries no link.
    notifyCollector(next, existing.collectorId, { category: "assignment", title: "Field visit reassigned", message: `${id} was reassigned to another collector by ${actor.displayName} and is no longer in your workload.`, link: null })
    notifyCollector(next, collectorId, { category: "assignment", title: "New field visit assigned", message: `${id} was reassigned to you. Scheduled for ${formatDate(updated.scheduledFor)}.`, link })
    commit(next)
    return ok(updated)
  },

  async cancelAssignment(id, reason) {
    await delay()
    const check = authorize("assignments", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.assignments.find((a) => a.id === id)
    if (!existing) return fail("not_found", "Assignment not found.")
    const from = effectiveAssignmentStatus(existing, Date.now())
    if (!canTransitionAssignment(from, "cancelled")) return fail("invalid_transition", `A ${from.replace("_", " ")} visit cannot be cancelled.`)
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    const updated = { ...existing, status: "cancelled" as const, cancellationReason: text(reason), updatedAt: Date.now() }
    const next: BankingDataset = {
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "assignment.cancelled", "assignment", id, `Cancelled ${id}. Reason: ${text(reason)}`, { before: { status: from }, after: { status: "cancelled" } })],
    }
    notifyCollector(next, existing.collectorId, { category: "assignment", title: "Field visit cancelled", message: `${id} was cancelled by ${actor.displayName}: ${text(reason)}`, link: `/admin/assignments?view=${id}` })
    commit(next)
    return ok(updated)
  },

  /* -------------------------------------------------- transactions ---- */

  async requestReversal(transactionId, reason) {
    await delay()
    const check = authorize("accounts", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const original = data.transactions.find((t) => t.id === transactionId)
    if (!original) return fail("not_found", "Transaction not found.")
    if (!canRequestReversal(original, data.transactions)) {
      return fail("invalid_transition", "Only approved transactions without an existing reversal can be reversed.")
    }
    if (!required(reason, 10)) return fail("validation_error", "Give a reason of at least 10 characters.", { reason: "Give a reason of at least 10 characters." })
    const reversal = {
      id: nextId("DEMO-TXN-", data.transactions, 6),
      type: "reversal" as const,
      direction: original.direction === "credit" ? ("debit" as const) : ("credit" as const),
      amount: original.amount,
      accountId: original.accountId,
      customerId: original.customerId,
      loanId: original.loanId,
      collectorId: original.collectorId,
      assignmentId: null,
      batchId: null,
      channel: "system" as const,
      initiatedBy: actor.id,
      createdAt: Date.now(),
      status: "pending_verification" as const,
      assignedReviewerId: null,
      escalated: false,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      reversalOf: original.id,
      reversedBy: null,
      notes: text(reason),
      collectedAt: null,
      collectionMethod: null,
      clientSubmissionId: null,
      correctionOf: null,
    }
    commit({
      ...data,
      transactions: [...data.transactions, reversal],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "transaction.reversal_requested", "transaction", reversal.id, `Requested reversal ${reversal.id} of ${original.id}. The original stays unchanged until an officer approves the reversal.`, {
          after: { status: "pending_verification", reversalOf: original.id, amount: String(original.amount) },
        }),
      ],
      notifications: [
        ...data.notifications,
        makeNotification(data, { category: "transaction", title: "Reversal awaiting verification", message: `${reversal.id} would reverse ${original.id}. An officer must verify it.`, link: `/admin/transactions?view=${reversal.id}`, audience: ["administrator", "bank_officer"] }),
      ],
    })
    return ok(reversal)
  },

  async assignReviewer(itemType, itemId, reviewerId) {
    await delay()
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const item = findPendingItem(data, itemType, itemId)
    if (!item) return fail("invalid_transition", "This item is no longer awaiting review.")
    const reviewer = data.users.find((u) => u.id === reviewerId)
    if (!reviewer || reviewer.role !== "bank_officer" || reviewer.status !== "active") {
      return fail("validation_error", "Select an active bank officer.", { reviewerId: "Select an active bank officer." })
    }
    if (reviewer.id === item.maker) {
      return deny(data, actor, "approval.reviewer_assigned", itemType === "reconciliation" ? "reconciliation" : itemType, itemId, "The reviewer cannot be the user who submitted the item (maker-checker).")
    }
    const next: BankingDataset = { ...data }
    let before: string | null
    if (itemType === "transaction") {
      const tx = data.transactions.find((t) => t.id === itemId)!
      before = tx.assignedReviewerId
      next.transactions = replace(data.transactions, { ...tx, assignedReviewerId: reviewerId })
    } else if (itemType === "loan") {
      const loan = data.loans.find((l) => l.id === itemId)!
      before = loan.assignedReviewerId
      next.loans = replace(data.loans, { ...loan, assignedReviewerId: reviewerId })
    } else {
      const batch = data.reconciliations.find((b) => b.id === itemId)!
      before = batch.reviewerId
      next.reconciliations = replace(data.reconciliations, { ...batch, reviewerId, status: "under_review" })
    }
    next.approvals = [...data.approvals, makeApproval(data, { itemType, itemId, action: "reviewer_assigned", actorId: actor.id, reason: `Assigned to ${reviewer.displayName}` })]
    next.auditEvents = [
      ...data.auditEvents,
      makeAudit(data, actor, "approval.reviewer_assigned", itemType === "reconciliation" ? "reconciliation" : itemType, itemId, `Assigned ${reviewer.displayName} to review ${itemId}.`, {
        before: { reviewer: before ?? "Unassigned" },
        after: { reviewer: reviewer.id },
      }),
    ]
    const page = itemType === "transaction" ? "transactions" : itemType === "loan" ? "loans" : "reconciliation"
    addNotification(next, {
      category: itemType === "reconciliation" ? "reconciliation" : itemType,
      title: `${itemType === "transaction" ? "Transaction" : itemType === "loan" ? "Loan" : "Reconciliation"} review assigned to you`,
      message: `${itemId} was assigned to you by ${actor.displayName} for independent review.`,
      link: `/admin/${page}?view=${itemId}`,
      audience: ["bank_officer"],
      recipientId: reviewer.id,
    })
    commit(next)
    return ok(undefined)
  },

  async escalateApproval(itemType, itemId, reason, exceptionType) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const officer = isOfficer(actor)
    const item = findPendingItem(data, itemType, itemId)
    if (!item) return refuse(data, actor, "approval.escalate", itemType === "reconciliation" ? "reconciliation" : itemType, itemId, "invalid_transition", "This item is no longer awaiting review.")
    if (!officer && Date.now() - item.submittedAt < DAY_MS) return fail("invalid_transition", "Only items waiting more than 24 hours can be escalated.")
    if (officer && exceptionType && !(exceptionType in ESCALATION_CATEGORY)) return fail("validation_error", "Select an exception category.", { exceptionType: "Select an exception category." })
    if (!required(reason, officer ? 10 : 5)) {
      const message = `Give a reason of at least ${officer ? 10 : 5} characters.`
      return fail("validation_error", message, { reason: message })
    }
    const category: ExceptionType = officer ? (exceptionType ?? "validation_failure") : "overdue_approval"
    const next: BankingDataset = { ...data }
    if (itemType === "transaction") {
      const tx = data.transactions.find((t) => t.id === itemId)!
      if (tx.escalated) return fail("conflict", "This item is already escalated.")
      next.transactions = replace(data.transactions, { ...tx, escalated: true })
    } else if (itemType === "loan") {
      const loan = data.loans.find((l) => l.id === itemId)!
      if (loan.escalated) return fail("conflict", "This item is already escalated.")
      next.loans = replace(data.loans, { ...loan, escalated: true })
    } else {
      const batch = data.reconciliations.find((b) => b.id === itemId)!
      if (batch.escalated) return fail("conflict", "This item is already escalated.")
      next.reconciliations = replace(data.reconciliations, { ...batch, escalated: true })
    }
    const entityType: EntityType = itemType === "reconciliation" ? "reconciliation" : itemType
    const open = data.exceptions.find((e) => e.entityId === itemId && e.status !== "resolved")
    const now = Date.now()
    if (open) {
      // Escalate the existing case rather than opening a duplicate.
      next.exceptions = replace(data.exceptions, {
        ...open,
        status: "escalated",
        history: [...open.history, { at: now, actorId: actor.id, action: "Escalated", detail: text(reason) }],
      })
    } else {
      const exception: ExceptionCase = {
        id: nextId("DEMO-EXC-", data.exceptions, 4),
        type: category,
        severity: "high",
        status: "escalated",
        title: officer ? `${itemId} escalated during review: ${ESCALATION_CATEGORY[category as keyof typeof ESCALATION_CATEGORY].toLowerCase()}` : `${itemId} escalated for overdue review`,
        description: `Escalated by ${actor.displayName}: ${text(reason)}`,
        entityType,
        entityId: itemId,
        financial: true,
        assignedTo: null,
        createdAt: now,
        notes: [],
        history: [{ at: now, actorId: actor.id, action: "Escalated", detail: text(reason) }],
        resolution: null,
      }
      next.exceptions = [...data.exceptions, exception]
    }
    next.approvals = [...data.approvals, makeApproval(data, { itemType, itemId, action: "escalated", actorId: actor.id, reason: text(reason) })]
    next.auditEvents = [
      ...data.auditEvents,
      makeAudit(data, actor, "approval.escalated", entityType, itemId, `Escalated ${officer ? "" : "overdue "}review of ${itemId}. Reason: ${text(reason)}`, { after: { escalated: "true", category } }),
    ]
    next.notifications = [
      ...data.notifications,
      makeNotification(data, {
        category: "exception",
        title: "Approval escalated",
        message: officer ? `${actor.displayName} escalated ${itemId} during review.` : `${itemId} has waited over 24 hours and was escalated.`,
        link: `/admin/approvals`,
        audience: ["administrator", "bank_officer"],
      }),
    ]
    commit(next)
    return ok(undefined)
  },

  /* ------------------------------------------------ reconciliation ---- */

  async addReconciliationNote(batchId, noteText) {
    await delay()
    const check = authorize("reconciliation", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const batch = data.reconciliations.find((b) => b.id === batchId)
    if (!batch) return fail("not_found", "Batch not found.")
    if (!required(noteText, 3) || text(noteText).length > 500) return fail("validation_error", "Notes must be 3–500 characters.", { note: "Notes must be 3–500 characters." })
    const updated = { ...batch, notes: [...batch.notes, { id: `${batchId}-N${batch.notes.length + 1}`, authorId: actor.id, at: Date.now(), text: text(noteText) }] }
    commit({
      ...data,
      reconciliations: replace(data.reconciliations, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "reconciliation.note_added", "reconciliation", batchId, `Added a note to ${batchId}. Amounts were not changed.`)],
    })
    return ok(updated)
  },

  /* ---------------------------------------------------- exceptions ---- */

  async assignException(id, userId) {
    await delay()
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    if (existing.status === "resolved") return fail("invalid_transition", "Resolved exceptions cannot be reassigned.")
    const assignee = data.users.find((u) => u.id === userId)
    if (!assignee || assignee.status !== "active" || !["administrator", "bank_officer"].includes(assignee.role)) {
      return fail("validation_error", "Select an active administrator or bank officer.", { userId: "Select an active administrator or bank officer." })
    }
    const updated: ExceptionCase = {
      ...existing,
      assignedTo: userId,
      status: existing.status === "open" ? "investigating" : existing.status,
      history: [...existing.history, { at: Date.now(), actorId: actor.id, action: "Assigned", detail: `Assigned to ${assignee.displayName}` }],
    }
    const next: BankingDataset = {
      ...data,
      exceptions: replace(data.exceptions, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "exception.assigned", "exception", id, `Assigned ${id} to ${assignee.displayName}.`, { before: { assignedTo: existing.assignedTo ?? "Unassigned", status: existing.status }, after: { assignedTo: userId, status: updated.status } })],
    }
    if (assignee.id !== actor.id) {
      addNotification(next, { category: "exception", title: "Exception assigned to you", message: `${id}: ${existing.title}`, link: `/admin/exceptions?view=${id}`, audience: [assignee.role], recipientId: assignee.id })
    }
    commit(next)
    return ok(updated)
  },

  async addExceptionNote(id, noteText) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    const block = officerExceptionBlock(data, actor, existing)
    if (block) return deny(data, actor, "exception.note", "exception", id, block)
    if (!required(noteText, 3) || text(noteText).length > 500) return fail("validation_error", "Notes must be 3–500 characters.", { note: "Notes must be 3–500 characters." })
    const now = Date.now()
    const updated: ExceptionCase = {
      ...existing,
      notes: [...existing.notes, { id: `${id}-N${existing.notes.length + 1}`, authorId: actor.id, at: now, text: text(noteText) }],
      history: [...existing.history, { at: now, actorId: actor.id, action: "Note added", detail: text(noteText).slice(0, 80) }],
    }
    commit({
      ...data,
      exceptions: replace(data.exceptions, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "exception.note_added", "exception", id, `Added an investigation note to ${id}.`)],
    })
    return ok(updated)
  },

  async escalateException(id, reason) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    const block = officerExceptionBlock(data, actor, existing)
    if (block) return deny(data, actor, "exception.escalate", "exception", id, block)
    if (existing.status === "resolved" || existing.status === "escalated") return fail("invalid_transition", `This exception is already ${existing.status}.`)
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
    const severity = SEVERITY_ORDER[Math.min(SEVERITY_ORDER.indexOf(existing.severity) + 1, SEVERITY_ORDER.length - 1)]
    const updated: ExceptionCase = {
      ...existing,
      status: "escalated",
      severity,
      history: [...existing.history, { at: Date.now(), actorId: actor.id, action: "Escalated", detail: text(reason) }],
    }
    commit({
      ...data,
      exceptions: replace(data.exceptions, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "exception.escalated", "exception", id, `Escalated ${id}. Reason: ${text(reason)}`, { before: { status: existing.status, severity: existing.severity }, after: { status: "escalated", severity } })],
      notifications: [
        ...data.notifications,
        makeNotification(data, { category: "exception", title: "Exception escalated", message: `${id}: ${existing.title}`, link: `/admin/exceptions?view=${id}`, audience: ["administrator", "bank_officer"] }),
      ],
    })
    return ok(updated)
  },

  async resolveException(id, reason) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    if (existing.status === "resolved") return fail("invalid_transition", "This exception is already resolved.")
    const block = officerExceptionBlock(data, actor, existing)
    if (block) return deny(data, actor, "exception.resolve", "exception", id, block)
    if (existing.financial && !isOfficer(actor)) {
      return deny(data, actor, "exception.resolve", "exception", id, "Financial exceptions must be resolved through independent officer review.")
    }
    const blocker = exceptionResolutionBlocker(data, existing)
    if (blocker) return refuse(data, actor, "exception.resolve", "exception", id, "invalid_transition", blocker)
    if (!required(reason, 10)) return fail("validation_error", "Give a resolution reason of at least 10 characters.", { reason: "Give a resolution reason of at least 10 characters." })
    const updated: ExceptionCase = {
      ...existing,
      status: "resolved",
      resolution: text(reason),
      history: [...existing.history, { at: Date.now(), actorId: actor.id, action: "Resolved", detail: text(reason) }],
    }
    commit({
      ...data,
      exceptions: replace(data.exceptions, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "exception.resolved", "exception", id, `Resolved ${id}. Reason: ${text(reason)}`, { before: { status: existing.status }, after: { status: "resolved" } })],
    })
    return ok(updated)
  },

  /* ------------------------------------------- independent review ---- */

  async claimReview(itemType, itemId) {
    await delay()
    const check = authorize("verification", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const tx = itemType === "transaction" ? data.transactions.find((t) => t.id === itemId) : undefined
    const loan = itemType === "loan" ? data.loans.find((l) => l.id === itemId) : undefined
    if (!tx && !loan) return fail("not_found", "Item not found.")
    const pending = tx ? tx.status === "pending_verification" : loan!.status === "pending_review"
    if (!pending) return refuse(data, actor, "approval.review_claimed", itemType, itemId, "invalid_transition", "This item is no longer awaiting review.")
    const maker = tx ? tx.initiatedBy : loan!.recordedBy
    const reviewerId = tx ? tx.assignedReviewerId : loan!.assignedReviewerId
    const standing = reviewStanding(maker, reviewerId, actor.id)
    if (standing === "own_submission") return deny(data, actor, "approval.review_claimed", itemType, itemId, "You submitted this item, so you cannot review it (maker-checker).")
    if (standing === "assigned_to_other") return deny(data, actor, "approval.review_claimed", itemType, itemId, `This review is assigned to ${data.users.find((u) => u.id === reviewerId)?.displayName ?? "another officer"} and cannot be taken over.`)
    if (standing === "assigned_to_me") return fail("conflict", "This review is already assigned to you.")
    return atomically(data, actor, "approval.review_claimed", itemType, itemId, (next, corr) => {
      if (tx) next.transactions = replace(next.transactions, { ...tx, assignedReviewerId: actor.id })
      else next.loans = replace(next.loans, { ...loan!, assignedReviewerId: actor.id })
      addApproval(next, { itemType, itemId, action: "reviewer_assigned", actorId: actor.id, reason: `Claimed by ${actor.displayName}` })
      addAudit(next, actor, corr, "approval.review_claimed", itemType, itemId, `${actor.displayName} took the unassigned review of ${itemId}.`, { before: { reviewer: "Unassigned" }, after: { reviewer: actor.id } })
    })
  },

  async approveTransaction(id, note) {
    await delay()
    const check = authorize("verification", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const tx = data.transactions.find((t) => t.id === id)
    if (!tx) return fail("not_found", "Transaction not found.")
    if (text(note).length > 500) return fail("validation_error", "Keep the reviewer note under 500 characters.", { note: "Keep the reviewer note under 500 characters." })
    const now = Date.now()
    const blocker = firstFailure(transactionApprovalChecks(data, tx, actor.id, now))
    if (blocker) return refuseCheck(data, actor, "transaction.approve", "transaction", id, blocker)

    return atomically(data, actor, "transaction.approve", "transaction", id, (next, corr) => {
      const approved: Transaction = { ...tx, status: "approved", reviewedBy: actor.id, reviewedAt: now, reviewReason: text(note) || null, assignedReviewerId: actor.id }
      next.transactions = replace(next.transactions, approved)
      const effects: string[] = []

      if (tx.type === "reversal" && tx.reversalOf) {
        const original = next.transactions.find((t) => t.id === tx.reversalOf)!
        next.transactions = replace(next.transactions, { ...original, status: "reversed", reversedBy: tx.id })
        effects.push(`original ${original.id} preserved and marked reversed`)
      }

      if (tx.loanId) {
        const loan = next.loans.find((l) => l.id === tx.loanId)!
        const disbursing = tx.type === "loan_disbursement"
        const status = disbursing ? "disbursed" : loanStatusAfterSettlement(loan, computeLoanPosition(loan, settledAmount(next.transactions, loan.id), now))
        const disbursedAt = disbursing ? now : loan.disbursedAt
        if (status !== loan.status || disbursedAt !== loan.disbursedAt) {
          if (!canTransitionLoan(loan.status, status)) throw new Error("invalid loan transition")
          next.loans = replace(next.loans, { ...loan, status, disbursedAt })
          effects.push(`loan ${loan.id} ${loan.status.replace("_", " ")} → ${status.replace("_", " ")}`)
        }
      }

      if (tx.assignmentId) {
        const assignment = next.assignments.find((a) => a.id === tx.assignmentId)
        if (assignment?.status === "submitted") {
          const linked = next.transactions.filter((t) => assignment.transactionIds.includes(t.id))
          if (linked.every((t) => t.status !== "pending_verification") && linked.some((t) => affectsBalance(t.status))) {
            next.assignments = replace(next.assignments, { ...assignment, status: "completed", updatedAt: now })
            effects.push(`visit ${assignment.id} completed`)
          }
        }
      }

      let receiptId: string | null = null
      if (isReceiptEligible(approved) && !next.receipts.some((r) => r.transactionId === tx.id)) {
        const receipt = { id: nextId("DEMO-RCT-", next.receipts, 6), transactionId: tx.id, issuedAt: now }
        next.receipts = [...next.receipts, receipt]
        receiptId = receipt.id
        effects.push(`receipt ${receipt.id} issued`)
      }
      notifyCustomer(next, tx.customerId, customerApprovalNotice(tx))
      if (receiptId) notifyCustomer(next, tx.customerId, { category: "transaction", title: "Receipt available", message: `Receipt ${receiptId} for ${id} (${formatGhs(tx.amount)}) is ready to view and print.`, link: `/admin/receipts?view=${receiptId}` })

      addApproval(next, { itemType: "transaction", itemId: id, action: "approved", actorId: actor.id, reason: text(note) || null })
      addAudit(next, actor, corr, "transaction.approved", "transaction", id, `Approved ${tx.type.replace("_", " ")} ${id} for ${formatGhs(tx.amount)}${effects.length ? `; ${effects.join("; ")}` : ""}.`, {
        before: { status: "pending_verification" },
        after: { status: "approved", reviewer: actor.id },
      })
      closeOverdueReviewExceptions(next, actor, corr, id, "approved")
      notifyMaker(next, tx.initiatedBy, {
        category: "transaction",
        title: tx.type === "reversal" ? "Reversal approved" : "Submission approved",
        message: `${id} (${formatGhs(tx.amount)}) was approved by ${actor.displayName}.`,
        link: `/admin/transactions?view=${id}`,
      })
      return approved
    })
  },

  async rejectTransaction(id, reason, { requestCorrection }) {
    await delay()
    const check = authorize("verification", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const tx = data.transactions.find((t) => t.id === id)
    if (!tx) return fail("not_found", "Transaction not found.")
    if (!required(reason, 10) || text(reason).length > 500) return fail("validation_error", "Give a rejection reason of 10–500 characters.", { reason: "Give a rejection reason of 10–500 characters." })
    const blocker = firstFailure(transactionDecisionChecks(data, tx, actor.id))
    if (blocker) return refuseCheck(data, actor, "transaction.reject", "transaction", id, blocker)

    return atomically(data, actor, "transaction.reject", "transaction", id, (next, corr) => {
      const now = Date.now()
      const rejected: Transaction = { ...tx, status: "rejected", reviewedBy: actor.id, reviewedAt: now, reviewReason: text(reason), assignedReviewerId: actor.id }
      next.transactions = replace(next.transactions, rejected)
      addApproval(next, { itemType: "transaction", itemId: id, action: "rejected", actorId: actor.id, reason: text(reason) })
      if (requestCorrection) addApproval(next, { itemType: "transaction", itemId: id, action: "correction_requested", actorId: actor.id, reason: "A corrected, linked resubmission is requested from the maker." })
      const consequence =
        tx.type === "reversal" ? `The original ${tx.reversalOf} stays approved.` : tx.type === "loan_disbursement" ? `Loan ${tx.loanId} stays approved and undisbursed.` : "No balance was affected."
      addAudit(next, actor, corr, "transaction.rejected", "transaction", id, `Rejected ${id}. Reason: ${text(reason)}. ${consequence}${requestCorrection ? " Correction requested." : ""}`, {
        before: { status: "pending_verification" },
        after: { status: "rejected", reviewer: actor.id },
      })
      closeOverdueReviewExceptions(next, actor, corr, id, "rejected")
      if (tx.type !== "reversal" && tx.type !== "loan_disbursement") {
        notifyCustomer(next, tx.customerId, { category: "transaction", title: "Transaction not approved", message: `${id} (${formatGhs(tx.amount)}) was not approved after independent review. Your balance was not affected.${requestCorrection ? " A corrected record may be submitted." : ""}`, link: `/admin/transactions?view=${id}` })
      }
      notifyMaker(next, tx.initiatedBy, {
        category: "transaction",
        title: requestCorrection ? "Correction requested" : "Submission rejected",
        message: `${id} was rejected by ${actor.displayName}: ${text(reason)}`,
        link: `/admin/transactions?view=${id}`,
      })
      return rejected
    })
  },

  /* ------------------------------------------------- loan review ---- */

  async approveLoan(id, note) {
    await delay()
    const check = authorize("loans", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const loan = data.loans.find((l) => l.id === id)
    if (!loan) return fail("not_found", "Loan not found.")
    if (text(note).length > 500) return fail("validation_error", "Keep the decision note under 500 characters.", { note: "Keep the decision note under 500 characters." })
    const blocker = firstFailure(loanApprovalChecks(data, loan, actor.id, Date.now()))
    if (blocker) return refuseCheck(data, actor, "loan.approve", "loan", id, blocker)
    return atomically(data, actor, "loan.approve", "loan", id, (next, corr) => {
      const updated: Loan = { ...loan, status: "approved", decidedAt: Date.now(), decidedBy: actor.id, decisionReason: text(note) || "Approved after independent appraisal.", assignedReviewerId: actor.id }
      next.loans = replace(next.loans, updated)
      addApproval(next, { itemType: "loan", itemId: id, action: "approved", actorId: actor.id, reason: updated.decisionReason })
      addAudit(next, actor, corr, "loan.approved", "loan", id, `Approved loan ${id} for ${formatGhs(loan.principal)}. Funds move only after a separately verified disbursement.`, { before: { status: "pending_review" }, after: { status: "approved" } })
      closeOverdueReviewExceptions(next, actor, corr, id, "approved")
      notifyMaker(next, loan.recordedBy, { category: "loan", title: "Loan approved", message: `${id} was approved by ${actor.displayName}. Disbursement still needs a verified posting.`, link: `/admin/loans?view=${id}` })
      addNotification(next, { category: "loan", title: "Approved loan awaiting disbursement", message: `${id} is approved and ready for a disbursement request.`, link: `/admin/loans?view=${id}`, audience: ["bank_officer"] })
      notifyCustomer(next, loan.customerId, { category: "loan", title: "Loan application approved", message: `Your loan application ${id} for ${formatGhs(loan.principal)} was approved. Funds are released only after the disbursement is separately verified.`, link: `/admin/loans?view=${id}` })
      return updated
    })
  },

  async rejectLoan(id, reason) {
    await delay()
    const check = authorize("loans", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const loan = data.loans.find((l) => l.id === id)
    if (!loan) return fail("not_found", "Loan not found.")
    if (!required(reason, 10) || text(reason).length > 500) return fail("validation_error", "Give a rejection reason of 10–500 characters.", { reason: "Give a rejection reason of 10–500 characters." })
    const blocker = firstFailure(loanDecisionChecks(data, loan, actor.id))
    if (blocker) return refuseCheck(data, actor, "loan.reject", "loan", id, blocker)
    return atomically(data, actor, "loan.reject", "loan", id, (next, corr) => {
      const updated: Loan = { ...loan, status: "rejected", decidedAt: Date.now(), decidedBy: actor.id, decisionReason: text(reason), assignedReviewerId: actor.id }
      next.loans = replace(next.loans, updated)
      addApproval(next, { itemType: "loan", itemId: id, action: "rejected", actorId: actor.id, reason: text(reason) })
      addAudit(next, actor, corr, "loan.rejected", "loan", id, `Rejected loan application ${id}. Reason: ${text(reason)}`, { before: { status: "pending_review" }, after: { status: "rejected" } })
      closeOverdueReviewExceptions(next, actor, corr, id, "rejected")
      notifyMaker(next, loan.recordedBy, { category: "loan", title: "Loan application rejected", message: `${id} was rejected by ${actor.displayName}: ${text(reason)}`, link: `/admin/loans?view=${id}` })
      notifyCustomer(next, loan.customerId, { category: "loan", title: "Loan application not approved", message: `Your loan application ${id} was not approved. Please contact the bank for details.`, link: `/admin/loans?view=${id}` })
      return updated
    })
  },

  async returnLoanForCorrection(id, reason) {
    await delay()
    const check = authorize("loans", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const loan = data.loans.find((l) => l.id === id)
    if (!loan) return fail("not_found", "Loan not found.")
    if (!required(reason, 10) || text(reason).length > 500) return fail("validation_error", "Explain what must be corrected (10–500 characters).", { reason: "Explain what must be corrected (10–500 characters)." })
    const blocker = firstFailure(loanDecisionChecks(data, loan, actor.id))
    if (blocker) return refuseCheck(data, actor, "loan.return", "loan", id, blocker)
    if (!canTransitionLoan(loan.status, "draft")) return refuse(data, actor, "loan.return", "loan", id, "invalid_transition", "This application cannot be returned.")
    return atomically(data, actor, "loan.return", "loan", id, (next, corr) => {
      const updated: Loan = { ...loan, status: "draft", decisionReason: `Returned for correction: ${text(reason)}`, assignedReviewerId: null, escalated: false }
      next.loans = replace(next.loans, updated)
      addApproval(next, { itemType: "loan", itemId: id, action: "correction_requested", actorId: actor.id, reason: text(reason) })
      addAudit(next, actor, corr, "loan.returned_for_correction", "loan", id, `Returned ${id} to draft for correction. Reason: ${text(reason)}`, { before: { status: "pending_review" }, after: { status: "draft" } })
      closeOverdueReviewExceptions(next, actor, corr, id, "returned for correction")
      notifyMaker(next, loan.recordedBy, { category: "loan", title: "Loan returned for correction", message: `${id}: ${text(reason)}`, link: `/admin/loans?view=${id}` })
      return updated
    })
  },

  async addLoanNote(id, noteText) {
    await delay()
    const check = authorize("loans", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const loan = data.loans.find((l) => l.id === id)
    if (!loan) return fail("not_found", "Loan not found.")
    if (!required(noteText, 3) || text(noteText).length > 500) return fail("validation_error", "Notes must be 3–500 characters.", { note: "Notes must be 3–500 characters." })
    return atomically(data, actor, "loan.note", "loan", id, (next, corr) => {
      const updated: Loan = { ...loan, reviewNotes: [...loan.reviewNotes, { id: `${id}-N${loan.reviewNotes.length + 1}`, authorId: actor.id, at: Date.now(), text: text(noteText) }] }
      next.loans = replace(next.loans, updated)
      addAudit(next, actor, corr, "loan.note_added", "loan", id, `Added a review note to ${id}. Loan terms were not changed.`)
      return updated
    })
  },

  async requestLoanDisbursement(id, note) {
    await delay()
    const check = authorize("loans", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const loan = data.loans.find((l) => l.id === id)
    if (!loan) return fail("not_found", "Loan not found.")
    if (text(note).length > 500) return fail("validation_error", "Keep the note under 500 characters.", { note: "Keep the note under 500 characters." })
    const blocker = firstFailure(disbursementRequestChecks(data, loan))
    if (blocker) return refuseCheck(data, actor, "loan.disbursement_request", "loan", id, blocker)
    return atomically(data, actor, "loan.disbursement_request", "loan", id, (next, corr) => {
      const tx: Transaction = {
        id: nextId("DEMO-TXN-", next.transactions, 6),
        type: "loan_disbursement",
        direction: "credit",
        amount: loan.principal,
        accountId: loan.accountId,
        customerId: loan.customerId,
        loanId: loan.id,
        collectorId: null,
        assignmentId: null,
        batchId: null,
        channel: "branch",
        initiatedBy: actor.id,
        createdAt: Date.now(),
        status: "pending_verification",
        assignedReviewerId: null,
        escalated: false,
        reviewedBy: null,
        reviewedAt: null,
        reviewReason: null,
        reversalOf: null,
        reversedBy: null,
        notes: text(note) || `Disbursement of approved loan ${loan.id}.`,
        collectedAt: null,
        collectionMethod: null,
        clientSubmissionId: null,
        correctionOf: null,
      }
      next.transactions = [...next.transactions, tx]
      addAudit(next, actor, corr, "loan.disbursement_requested", "transaction", tx.id, `Recorded disbursement ${tx.id} of ${formatGhs(loan.principal)} for loan ${loan.id}. It posts only after another officer verifies it.`, {
        after: { status: "pending_verification", loan: loan.id, amount: String(loan.principal) },
      })
      addNotification(next, { category: "transaction", title: "Disbursement awaiting verification", message: `${tx.id} would disburse ${formatGhs(loan.principal)} for ${loan.id}. A different officer must verify it.`, link: `/admin/transactions?view=${tx.id}`, audience: ["administrator", "bank_officer"] })
      return tx
    })
  },

  /* --------------------------------------- reconciliation review ---- */

  async beginReconciliationReview(batchId) {
    return reconcile(batchId, "begin", "", (batch) => ({ ...batch, status: "under_review" }))
  },

  async markBatchMatched(batchId, note) {
    return reconcile(batchId, "match", note, (batch) => ({ ...batch, status: "matched" }))
  },

  async flagBatchDiscrepancy(batchId, reason) {
    return reconcile(batchId, "flag", reason, (batch) => ({ ...batch, status: "discrepancy" }))
  },

  async resolveBatchDiscrepancy(batchId, findings) {
    return reconcile(batchId, "resolve", findings, (batch) => ({ ...batch, status: "resolved" }))
  },

  /* ---------------------------------------------- field operations ---- */

  async startFieldVisit(assignmentId) {
    await delay()
    const check = authorizeCollector()
    if (!check.ok) return check
    const { actor, data, collector } = check
    const assignment = data.assignments.find((a) => a.id === assignmentId)
    if (!assignment) return fail("not_found", "Assignment not found.")
    if (assignment.collectorId !== collector.id) return deny(data, actor, "assignment.start", "assignment", assignmentId, "This field assignment belongs to another collector.")
    const now = Date.now()
    const from = effectiveAssignmentStatus(assignment, now)
    if (assignment.status === "in_progress") return fail("conflict", "This visit is already in progress.")
    const blocker = assignmentWorkBlocker(assignment, now)
    if (blocker || !canTransitionAssignment(from, "in_progress")) return refuse(data, actor, "assignment.start", "assignment", assignmentId, "invalid_transition", blocker ?? `A ${from.replace("_", " ")} visit cannot be started.`)
    return atomically(data, actor, "assignment.start", "assignment", assignmentId, (next, corr) => {
      advanceAssignment(next, actor, corr, assignment, ["in_progress"], "The collector is on the way to the customer.")
      return next.assignments.find((a) => a.id === assignmentId)!
    })
  },

  async recordFieldVisit(input) {
    await delay()
    const check = authorizeCollector()
    if (!check.ok) return check
    const { actor, data, collector } = check
    const queuedAt = input.queuedAt ?? null
    const existing = data.visits.find((v) => v.clientSubmissionId !== null && v.clientSubmissionId === input.clientSubmissionId)
    if (existing) {
      if (existing.recordedBy !== actor.id) return refuseField(data, actor, "visit.record", "assignment", existing.id, "conflict", "This submission identifier already belongs to a different record.", queuedAt)
      return ok({ visit: existing, duplicate: true })
    }
    const now = Date.now()
    const { fields, scope } = validateVisit(data, collector.id, input, now)
    if (scope) return refuseField(data, actor, "visit.record", "customer", input.customerId, "forbidden", scope, queuedAt)
    if (Object.keys(fields).length) {
      return refuseField(data, actor, "visit.record", "assignment", input.assignmentId ?? input.customerId, "validation_error", queuedAt !== null ? Object.values(fields)[0] : "Check the highlighted fields.", queuedAt, fields)
    }
    const assignment = input.assignmentId ? data.assignments.find((a) => a.id === input.assignmentId) : undefined
    const customer = data.customers.find((c) => c.id === input.customerId)!
    return atomically(data, actor, "visit.record", "assignment", input.assignmentId ?? input.customerId, (next, corr) => {
      const visit: FieldVisit = {
        id: nextId("DEMO-VIS-", next.visits, 4),
        collectorId: collector.id,
        customerId: input.customerId,
        assignmentId: assignment?.id ?? null,
        purpose: assignment?.purpose ?? input.purpose,
        outcome: input.outcome,
        visitedAt: input.visitedAt,
        recordedAt: now,
        recordedBy: actor.id,
        transactionId: null,
        notes: text(input.notes),
        followUpOn: input.followUpOn,
        evidence: input.evidence,
        evidenceNote: text(input.evidenceNote),
        location: input.location ? { source: input.location.source, description: text(input.location.description) } : null,
        clientSubmissionId: input.clientSubmissionId,
      }
      next.visits = [...next.visits, visit]
      if (assignment) {
        const from = effectiveAssignmentStatus(assignment, now)
        // A completed follow-up visit is submitted for supervisor review; any other outcome keeps the visit open.
        const path: FieldAssignment["status"][] =
          input.outcome === "customer_visited" ? (from === "assigned" ? ["in_progress", "submitted"] : ["submitted"]) : assignment.status === "in_progress" ? [] : ["in_progress"]
        advanceAssignment(next, actor, corr, assignment, path, `Visit outcome: ${VISIT_OUTCOME[input.outcome].label.toLowerCase()}.`)
      }
      const offline = queuedAt !== null ? ` Recorded offline at ${formatDateTime(queuedAt)} and synchronized.` : ""
      addAudit(next, actor, corr, "visit.recorded", "assignment", assignment?.id ?? visit.id, `Recorded field visit ${visit.id} to ${customer.fullName}: ${VISIT_OUTCOME[input.outcome].label.toLowerCase()}. No money was recorded.${input.followUpOn ? ` Follow-up on ${formatDate(input.followUpOn)}.` : ""}${offline}`, {
        after: { visit: visit.id, outcome: input.outcome, location: input.location ? input.location.source : "none" },
      })
      if (assignment && input.outcome !== "customer_visited") {
        addNotification(next, { category: "assignment", title: "Field visit not completed", message: `${assignment.id}: ${VISIT_OUTCOME[input.outcome].label} (${customer.fullName}). The visit stays open.`, link: `/admin/assignments?view=${assignment.id}`, audience: ["administrator", "bank_officer"] })
      }
      return { visit, duplicate: false }
    })
  },

  async submitCollection(input) {
    await delay()
    const check = authorizeCollector()
    if (!check.ok) return check
    return submitFieldCollection(check.data, check.actor, check.collector, input, null)
  },

  async submitCorrectedCollection(originalId, input) {
    await delay()
    const check = authorizeCollector()
    if (!check.ok) return check
    const { actor, data, collector } = check
    const original = data.transactions.find((t) => t.id === originalId)
    if (!original) return fail("not_found", "Transaction not found.")
    const replay = data.transactions.find((t) => t.clientSubmissionId !== null && t.clientSubmissionId === input.clientSubmissionId)
    if (!replay) {
      const blocker = correctionBlocker(data, original, actor.id)
      if (blocker) return refuse(data, actor, "transaction.correction_submit", "transaction", originalId, original.initiatedBy !== actor.id ? "forbidden" : "invalid_transition", blocker)
      if (input.customerId !== original.customerId || input.type !== original.type || input.loanId !== original.loanId || input.assignmentId !== original.assignmentId) {
        return fail("validation_error", "A correction keeps the original customer, collection type, loan and visit. Only the amount, account, date, method and notes can change.")
      }
    }
    return submitFieldCollection(data, actor, collector, input, original)
  },

  async submitCollectionDeclaration(input) {
    await delay()
    const check = authorizeCollector()
    if (!check.ok) return check
    const { actor, data, collector } = check
    const now = Date.now()
    const day = startOfDay(input.businessDate)
    const fields: Record<string, string> = {}
    if (!Number.isFinite(day) || day > startOfDay(now) || day < startOfDay(now) - 14 * DAY_MS) fields.businessDate = "Choose a business date within the last 14 days."
    if (!Number.isInteger(input.declaredTotal) || input.declaredTotal < 0 || input.declaredTotal > 100 * 10_000_000) fields.declaredTotal = "Enter the cash total you are handing over."
    if (text(input.note).length > 500) fields.note = "Keep the note under 500 characters."
    const ids = [...new Set(input.transactionIds)]
    if (!ids.length) fields.transactionIds = "Select at least one collection to declare."
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const eligible = new Set(declarableCollections(data, collector.id, actor.id, day).map((t) => t.id))
    for (const id of ids) {
      if (eligible.has(id)) continue
      const tx = data.transactions.find((t) => t.id === id)
      if (!tx) return fail("not_found", `Collection ${id} was not found.`)
      if (tx.collectorId !== collector.id && tx.initiatedBy !== actor.id) return deny(data, actor, "reconciliation.declare", "transaction", id, `${id} is not one of your collections.`)
      const batch = data.reconciliations.find((b) => b.transactionIds.includes(id))
      if (tx.batchId || batch) return refuse(data, actor, "reconciliation.declare", "transaction", id, "conflict", `${id} is already counted in batch ${tx.batchId ?? batch!.id}. A collection can be declared only once.`)
      return fail("validation_error", `${id} does not belong to the selected business date.`, { transactionIds: `${id} does not belong to the selected business date.` })
    }
    return atomically(data, actor, "reconciliation.declare", "reconciliation", collector.id, (next, corr) => {
      const id = nextId("DEMO-REC-", next.reconciliations, 4)
      const batch: ReconciliationBatch = {
        id,
        collectorId: collector.id,
        businessDate: day,
        declaredTotal: input.declaredTotal,
        transactionIds: ids,
        reviewerId: null,
        status: "pending",
        escalated: false,
        submittedAt: now,
        notes: text(input.note) ? [{ id: `${id}-N1`, authorId: actor.id, at: now, text: `Collector declaration: ${text(input.note)}` }] : [],
      }
      next.reconciliations = [...next.reconciliations, batch]
      // Only the batch link is recorded; amounts, statuses and decisions stay exactly as they were.
      const included = new Set(ids)
      next.transactions = next.transactions.map((t) => (included.has(t.id) ? { ...t, batchId: id } : t))
      const totals = computeBatchTotals(batch, new Map(next.transactions.map((t) => [t.id, t])))
      addAudit(next, actor, corr, "reconciliation.declared", "reconciliation", id, `Declared ${formatGhs(batch.declaredTotal)} cash for ${formatDate(day)} covering ${ids.length} collection(s): ${formatGhs(totals.approved)} approved, ${formatGhs(totals.pending)} pending, ${formatGhs(totals.rejected)} rejected. The declaration is reconciled independently by a bank officer.`, {
        after: { status: "pending", declared: String(batch.declaredTotal), collections: String(ids.length) },
      })
      addNotification(next, { category: "reconciliation", title: "Collection declaration submitted", message: `${id}: ${actor.displayName} declared ${formatGhs(batch.declaredTotal)} for ${formatDate(day)} (${ids.length} collections).`, link: `/admin/reconciliation?view=${id}`, audience: ["administrator", "bank_officer"] })
      return batch
    })
  },

  /* ---------------------------------------------- field supervision ---- */

  async addAssignmentNote(id, noteText) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const assignment = data.assignments.find((a) => a.id === id)
    if (!assignment) return fail("not_found", "Assignment not found.")
    if (!required(noteText, 3) || text(noteText).length > 500) return fail("validation_error", "Notes must be 3–500 characters.", { note: "Notes must be 3–500 characters." })
    return atomically(data, actor, "assignment.note", "assignment", id, (next, corr) => {
      const updated: FieldAssignment = { ...assignment, notes: [...assignment.notes, { id: `${id}-N${assignment.notes.length + 1}`, authorId: actor.id, at: Date.now(), text: text(noteText) }] }
      next.assignments = replace(next.assignments, updated)
      addAudit(next, actor, corr, "assignment.note_added", "assignment", id, `Added a supervisor note to ${id}. The visit status was not changed.`)
      return updated
    })
  },

  async reviewAssignment(id, decision, reviewNote) {
    await delay()
    const check = authorize("verification", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const assignment = data.assignments.find((a) => a.id === id)
    if (!assignment) return fail("not_found", "Assignment not found.")
    if (decision !== "complete" && decision !== "follow_up") return fail("validation_error", "Choose a review decision.")
    if (!required(reviewNote, 10) || text(reviewNote).length > 500) return fail("validation_error", "Give review notes of 10–500 characters.", { note: "Give review notes of 10–500 characters." })
    const now = Date.now()
    const { blocker, canComplete } = assignmentReviewState(data, assignment, now)
    if (blocker) return refuse(data, actor, "assignment.review", "assignment", id, "invalid_transition", blocker)
    if (decision === "complete" && !canComplete) {
      return refuse(data, actor, "assignment.review", "assignment", id, "invalid_transition", "A collection visit without an approved collection cannot be completed. Return it for follow-up instead.")
    }
    const to = decision === "complete" ? "completed" : "in_progress"
    return atomically(data, actor, "assignment.review", "assignment", id, (next, corr) => {
      if (!canTransitionAssignment("submitted", to)) throw new Error(`invalid assignment transition submitted → ${to}`)
      const label = decision === "complete" ? "Review: completed" : "Review: returned for follow-up"
      const updated: FieldAssignment = {
        ...assignment,
        status: to,
        updatedAt: now,
        notes: [...assignment.notes, { id: `${id}-N${assignment.notes.length + 1}`, authorId: actor.id, at: now, text: `${label}. ${text(reviewNote)}` }],
      }
      next.assignments = replace(next.assignments, updated)
      const rejected = next.transactions.filter((t) => assignment.transactionIds.includes(t.id) && t.status === "rejected").map((t) => t.id)
      addAudit(
        next,
        actor,
        corr,
        decision === "complete" ? "assignment.completed" : "assignment.returned",
        "assignment",
        id,
        `${decision === "complete" ? "Completed" : "Returned for follow-up"} field visit ${id} after review. Notes: ${text(reviewNote)}${rejected.length ? ` Rejected collections ${rejected.join(", ")} stay rejected; no balance was affected.` : " No money was recorded."}`,
        { before: { status: "submitted" }, after: { status: to, reviewer: actor.id } }
      )
      notifyCollector(next, assignment.collectorId, {
        category: "assignment",
        title: decision === "complete" ? "Field visit completed" : "Follow-up required",
        message: `${id} was ${decision === "complete" ? "completed" : "returned for follow-up"} by ${actor.displayName}: ${text(reviewNote)}`,
        link: `/admin/assignments?view=${id}`,
      })
      if (decision === "follow_up") {
        addNotification(next, { category: "assignment", title: "Field visit returned for follow-up", message: `${id}: ${text(reviewNote)} It can be revisited, reassigned or cancelled.`, link: `/admin/assignments?view=${id}`, audience: ["administrator"] })
      }
      return updated
    })
  },

  async escalateAssignment(id, reason) {
    await delay()
    const check = authorize("verification", "oversee", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const assignment = data.assignments.find((a) => a.id === id)
    if (!assignment) return fail("not_found", "Assignment not found.")
    const status = effectiveAssignmentStatus(assignment, Date.now())
    if (status === "completed" || status === "cancelled") return refuse(data, actor, "assignment.escalate", "assignment", id, "invalid_transition", `A ${status} visit has nothing left to escalate.`)
    if (!required(reason, 10) || text(reason).length > 500) return fail("validation_error", "Give a reason of 10–500 characters.", { reason: "Give a reason of 10–500 characters." })
    return atomically(data, actor, "assignment.escalate", "assignment", id, (next, corr) => {
      const now = Date.now()
      const open = next.exceptions.find((e) => e.entityId === id && e.status !== "resolved")
      let exception: ExceptionCase
      if (open) {
        const severity = SEVERITY_ORDER[Math.min(SEVERITY_ORDER.indexOf(open.severity) + 1, SEVERITY_ORDER.length - 1)]
        exception = { ...open, status: "escalated", severity, history: [...open.history, { at: now, actorId: actor.id, action: "Escalated", detail: text(reason) }] }
        next.exceptions = replace(next.exceptions, exception)
      } else {
        exception = {
          id: nextId("DEMO-EXC-", next.exceptions, 4),
          type: status === "overdue" ? "overdue_assignment" : "missing_data",
          severity: "high",
          status: "escalated",
          title: `Field visit ${id} escalated`,
          description: `Escalated by ${actor.displayName} (visit ${status.replace("_", " ")}): ${text(reason)}`,
          entityType: "assignment",
          entityId: id,
          financial: false,
          assignedTo: null,
          createdAt: now,
          notes: [],
          history: [{ at: now, actorId: actor.id, action: "Escalated", detail: text(reason) }],
          resolution: null,
        }
        next.exceptions = [...next.exceptions, exception]
      }
      addAudit(next, actor, corr, "assignment.escalated", "assignment", id, `Escalated field visit ${id} as ${exception.id}. Reason: ${text(reason)}`, { after: { exception: exception.id } })
      addNotification(next, { category: "assignment", title: "Field assignment issue escalated", message: `${id}: ${text(reason)}`, link: `/admin/assignments?view=${id}`, audience: ["administrator", "bank_officer"] })
      return exception
    })
  },

  async claimException(id) {
    await delay()
    const check = authorize("verification", "review")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    const standing = exceptionStanding(existing, actor.id)
    if (standing === "closed") return refuse(data, actor, "exception.claim", "exception", id, "invalid_transition", "This exception is already resolved.")
    if (standing === "other") return deny(data, actor, "exception.claim", "exception", id, `This exception is assigned to ${data.users.find((u) => u.id === existing.assignedTo)?.displayName ?? "another reviewer"} and cannot be taken over.`)
    if (standing === "mine") return fail("conflict", "You are already investigating this exception.")
    return atomically(data, actor, "exception.claim", "exception", id, (next, corr) => {
      const updated: ExceptionCase = {
        ...existing,
        assignedTo: actor.id,
        status: existing.status === "open" ? "investigating" : existing.status,
        history: [...existing.history, { at: Date.now(), actorId: actor.id, action: "Investigation started", detail: `Taken by ${actor.displayName}` }],
      }
      next.exceptions = replace(next.exceptions, updated)
      addAudit(next, actor, corr, "exception.investigation_started", "exception", id, `${actor.displayName} started investigating ${id}.`, { before: { assignedTo: "Unassigned", status: existing.status }, after: { assignedTo: actor.id, status: updated.status } })
      return updated
    })
  },

  /* ------------------------------------------ notifications/settings ---- */

  async markNotificationsRead(ids) {
    const sessionUser = useAuthStore.getState().user
    if (!sessionUser) return fail("unauthenticated", "Your session has ended. Sign in again.")
    const data = current()
    let changed = 0
    const collector = sessionUser.role === "collector" ? data.collectors.find((c) => c.userId === sessionUser.id) : undefined
    const owned = collector ? collectorOwnedIds(data, collector.id, sessionUser.id) : null
    const visible = (n: AppNotification) =>
      sessionUser.role === "customer" ? customerSeesNotification(n, sessionUser.id) : owned ? collectorSeesNotification(n, sessionUser.id, owned) : isNotificationFor(n, sessionUser.role, sessionUser.id)
    const notifications = data.notifications.map((n) => {
      if (!visible(n)) return n
      const target = ids === "all" || ids.includes(n.id)
      if (!target || n.readBy.includes(sessionUser.id)) return n
      changed += 1
      return { ...n, readBy: [...n.readBy, sessionUser.id] }
    })
    if (changed) commit({ ...data, notifications })
    return ok(changed)
  },

  async updateSettings(settings) {
    await delay()
    const check = authorize("settings", "manage")
    if (!check.ok) return check
    const { actor, data } = check
    const fields: Record<string, string> = {}
    if (!required(settings.applicationName, 3) || settings.applicationName.length > 80) fields.applicationName = "Enter 3–80 characters."
    if (!required(settings.institutionDisplayName, 3) || settings.institutionDisplayName.length > 80) fields.institutionDisplayName = "Enter 3–80 characters."
    if (![7, 30, 90, 180].includes(settings.reportPeriodDays)) fields.reportPeriodDays = "Select a report period."
    if (![10, 20, 50].includes(settings.pageSize)) fields.pageSize = "Select a page size."
    if (Object.keys(fields).length) return fail("validation_error", "Check the highlighted fields.", fields)
    const updated: SystemSettings = {
      ...settings,
      applicationName: text(settings.applicationName),
      institutionDisplayName: text(settings.institutionDisplayName),
    }
    const keys = Object.keys(updated) as (keyof SystemSettings)[]
    commit({
      ...data,
      settings: updated,
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "settings.updated", "settings", "system-settings", "Updated local system settings.", diff(data.settings, updated, keys))],
    })
    return ok(updated)
  },

  async recordExport(entityType, description, rowCount) {
    const check = authorize("reporting", "manage", "view", "own")
    if (!check.ok) return check
    const { actor, data } = check
    commit({
      ...data,
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "data.exported", entityType, "csv-export", `${description} (${rowCount} rows).`, { after: { rows: String(rowCount) } })],
    })
    return ok(undefined)
  },
}

/* ---------------------------------------------------------- validation -- */

function validateCustomer(data: BankingDataset, input: CustomerInput, excludeId: string | null) {
  const fields: Record<string, string> = {}
  if (!required(input.fullName, 3)) fields.fullName = "Enter the customer's full name."
  if (!isValidPhone(input.phone)) fields.phone = "Enter a valid phone number (9–15 digits)."
  if (input.email.trim()) {
    if (!isValidEmail(input.email)) fields.email = "Enter a valid email address or leave it blank."
    else if (data.customers.some((c) => c.id !== excludeId && c.email === normalizeIdentifier(input.email))) fields.email = "Another customer already uses this email."
  }
  const digits = input.phone.replace(/\D/g, "")
  if (!fields.phone && data.customers.some((c) => c.id !== excludeId && c.phone.replace(/\D/g, "") === digits)) {
    fields.phone = "Another customer already uses this phone number."
  }
  if (!SERVICE_AREAS.includes(input.area as (typeof SERVICE_AREAS)[number])) fields.area = "Select a residential area."
  if (!required(input.address, 5)) fields.address = "Enter a residential address."
  if (!required(input.occupation, 2)) fields.occupation = "Enter an occupation."
  if (!isActiveCollector(data, input.assignedCollectorId)) fields.assignedCollectorId = "Select an active collector."
  if (input.kyc.idDocumentRecorded && !required(input.idDocumentReference, 4)) {
    fields.idDocumentReference = "Enter the fictional document reference, or untick the ID item."
  }
  return fields
}

function validateLoan(data: BankingDataset, input: LoanInput) {
  const fields: Record<string, string> = {}
  const customer = data.customers.find((c) => c.id === input.customerId)
  if (!customer) fields.customerId = "Select a customer."
  else if (customer.status !== "active") fields.customerId = "Loans can only be recorded for active customers with complete KYC."
  const account = data.accounts.find((a) => a.id === input.accountId)
  if (!account || account.customerId !== input.customerId) fields.accountId = "Select one of this customer's accounts."
  else if (account.status !== "active") fields.accountId = "Select an active account."
  if (!required(input.purpose, 3)) fields.purpose = "Enter the loan purpose."
  if (!Number.isInteger(input.principal) || input.principal < 10_000 || input.principal > 10_000_000) fields.principal = "Enter a principal between GHS 100.00 and GHS 100,000.00."
  if (!Number.isInteger(input.annualRateBps) || input.annualRateBps < 0 || input.annualRateBps > 6000) fields.annualRateBps = "Enter a rate between 0% and 60%."
  if (!Number.isInteger(input.termMonths) || input.termMonths < 1 || input.termMonths > 36) fields.termMonths = "Enter a term between 1 and 36 months."
  return fields
}

function validateAssignment(data: BankingDataset, input: AssignmentInput) {
  const fields: Record<string, string> = {}
  if (!isActiveCollector(data, input.collectorId)) fields.collectorId = "Select an active collector."
  const customer = data.customers.find((c) => c.id === input.customerId)
  if (!customer) fields.customerId = "Select a customer."
  else if (customer.status === "suspended") fields.customerId = "Suspended customers cannot be visited."
  if (!["deposit_collection", "loan_repayment", "kyc_follow_up", "account_follow_up"].includes(input.purpose)) fields.purpose = "Select a visit purpose."
  if (!["low", "normal", "high", "urgent"].includes(input.priority)) fields.priority = "Select a priority."
  if (!Number.isFinite(input.scheduledFor) || input.scheduledFor < startOfDay(Date.now())) fields.scheduledFor = "Choose today or a future date."
  if (!Number.isInteger(input.expectedAmount) || input.expectedAmount < 0 || input.expectedAmount > 10_000_000) fields.expectedAmount = "Enter an expected amount up to GHS 100,000.00."
  if (["deposit_collection", "loan_repayment"].includes(input.purpose) && input.expectedAmount <= 0) fields.expectedAmount = "Collections need an expected amount."
  if (text(input.instructions).length > 500) fields.instructions = "Keep instructions under 500 characters."
  return fields
}
