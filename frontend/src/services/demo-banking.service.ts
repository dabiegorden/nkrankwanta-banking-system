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
  canEditAssignment,
  canEditLoan,
  canReassignAssignment,
  canRequestReversal,
  canTransitionAssignment,
  DAY_MS,
  effectiveAssignmentStatus,
  nextId,
  startOfDay,
} from "@/lib/banking-rules"
import { can, type Permission, type PermissionLevel } from "@/lib/permissions"
import { isUserRole } from "@/lib/roles"
import { isValidEmail, isValidPhone, isValidUsername, normalizeIdentifier } from "@/lib/validation"
import { SERVICE_AREAS } from "@/lib/banking-labels"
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
  BankingService,
  CustomerInput,
  EntityType,
  ExceptionCase,
  ExceptionSeverity,
  LoanInput,
  StaffUser,
  SystemSettings,
  UpdateUserInput,
} from "@/src/types/banking.types"

const STORAGE_KEY = "nkrankwanta-demo-banking"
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

/** Structural check of stored data. Anything unexpected is discarded and re-seeded. */
function isValidDataset(value: unknown): value is BankingDataset {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<BankingDataset>
  if (candidate.meta?.schemaVersion !== DATASET_SCHEMA_VERSION || typeof candidate.meta.generatedAt !== "number") return false
  if (!candidate.settings || typeof candidate.settings !== "object") return false
  if (!ARRAY_KEYS.every((key) => Array.isArray(candidate[key]))) return false
  return candidate.users!.every((u) => typeof u?.id === "string" && isUserRole(u.role))
}

function readStorage(): BankingDataset | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isValidDataset(parsed) ? parsed : null
  } catch {
    return null
  }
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
  input: Pick<AppNotification, "category" | "title" | "message" | "link"> & { audience?: UserRole[] }
): AppNotification {
  return {
    id: nextId("DEMO-NTF-", data.notifications, 4),
    category: input.category,
    title: input.title,
    message: input.message,
    link: input.link,
    audience: input.audience ?? ["administrator"],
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
  commit({ ...data, auditEvents: [...data.auditEvents, makeAudit(data, actor, action, entityType, entityId, message, { result: "denied" })] })
  return fail("forbidden", message)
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
  if (!actor || actor.status !== "active") return fail("forbidden", "Your account is not active.")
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

/* ------------------------------------------------------------- service -- */

export const demoBankingService: BankingService = {
  async load() {
    // Simulate network latency on the first read only; later reads are refreshes.
    if (!dataset) await delay()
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
    }
    commit({
      ...data,
      assignments: [...data.assignments, assignment],
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "assignment.created", "assignment", assignment.id, `Created field assignment ${assignment.id} for ${customer.fullName}.`, {
          after: { status: "assigned", collector: input.collectorId, priority: input.priority },
        }),
      ],
      notifications: [
        ...data.notifications,
        makeNotification(data, { category: "assignment", title: "Field visit assigned", message: `${assignment.id}: visit ${customer.fullName} in ${customer.area}.`, link: `/admin/assignments?view=${assignment.id}`, audience: ["administrator", "collector"] }),
      ],
    })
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
    commit({
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "assignment.updated", "assignment", id, `Updated field assignment ${id}.`, diff(existing, updated, ["customerId", "purpose", "expectedAmount", "scheduledFor", "priority", "instructions"]))],
    })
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
    commit({
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [
        ...data.auditEvents,
        makeAudit(data, actor, "assignment.reassigned", "assignment", id, `Reassigned ${id}. Reason: ${text(reason)}`, { before: { collector: existing.collectorId }, after: { collector: collectorId } }),
      ],
      notifications: [
        ...data.notifications,
        makeNotification(data, { category: "assignment", title: "Field visit reassigned", message: `${id} was reassigned to ${collectorId}.`, link: `/admin/assignments?view=${id}`, audience: ["administrator", "collector"] }),
      ],
    })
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
    commit({
      ...data,
      assignments: replace(data.assignments, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "assignment.cancelled", "assignment", id, `Cancelled ${id}. Reason: ${text(reason)}`, { before: { status: from }, after: { status: "cancelled" } })],
    })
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
    commit(next)
    return ok(undefined)
  },

  async escalateApproval(itemType, itemId, reason) {
    await delay()
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const item = findPendingItem(data, itemType, itemId)
    if (!item) return fail("invalid_transition", "This item is no longer awaiting review.")
    if (Date.now() - item.submittedAt < DAY_MS) return fail("invalid_transition", "Only items waiting more than 24 hours can be escalated.")
    if (!required(reason, 5)) return fail("validation_error", "Give a reason of at least 5 characters.", { reason: "Give a reason of at least 5 characters." })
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
    const hasOpen = data.exceptions.some((e) => e.entityId === itemId && e.status !== "resolved")
    if (!hasOpen) {
      const now = Date.now()
      const exception: ExceptionCase = {
        id: nextId("DEMO-EXC-", data.exceptions, 4),
        type: "overdue_approval",
        severity: "high",
        status: "escalated",
        title: `${itemId} escalated for overdue review`,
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
    next.auditEvents = [...data.auditEvents, makeAudit(data, actor, "approval.escalated", entityType, itemId, `Escalated overdue review of ${itemId}. Reason: ${text(reason)}`, { after: { escalated: "true" } })]
    next.notifications = [
      ...data.notifications,
      makeNotification(data, { category: "exception", title: "Approval escalated", message: `${itemId} has waited over 24 hours and was escalated.`, link: `/admin/approvals`, audience: ["administrator", "bank_officer"] }),
    ]
    commit(next)
    return ok(undefined)
  },

  /* ------------------------------------------------ reconciliation ---- */

  async addReconciliationNote(batchId, noteText) {
    await delay()
    const check = authorize("reconciliation", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const batch = data.reconciliations.find((b) => b.id === batchId)
    if (!batch) return fail("not_found", "Batch not found.")
    if (!required(noteText, 3) || text(noteText).length > 500) return fail("validation_error", "Notes must be 3–500 characters.", { note: "Notes must be 3–500 characters." })
    const updated = { ...batch, notes: [...batch.notes, { id: `${batchId}-N${batch.notes.length + 1}`, authorId: actor.id, at: Date.now(), text: text(noteText) }] }
    commit({
      ...data,
      reconciliations: replace(data.reconciliations, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "reconciliation.note_added", "reconciliation", batchId, `Added an administrative note to ${batchId}. Amounts were not changed.`)],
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
    commit({
      ...data,
      exceptions: replace(data.exceptions, updated),
      auditEvents: [...data.auditEvents, makeAudit(data, actor, "exception.assigned", "exception", id, `Assigned ${id} to ${assignee.displayName}.`, { before: { assignedTo: existing.assignedTo ?? "Unassigned", status: existing.status }, after: { assignedTo: userId, status: updated.status } })],
    })
    return ok(updated)
  },

  async addExceptionNote(id, noteText) {
    await delay()
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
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
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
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
    const check = authorize("verification", "oversee")
    if (!check.ok) return check
    const { actor, data } = check
    const existing = data.exceptions.find((e) => e.id === id)
    if (!existing) return fail("not_found", "Exception not found.")
    if (existing.status === "resolved") return fail("invalid_transition", "This exception is already resolved.")
    if (existing.financial) {
      return deny(data, actor, "exception.resolve", "exception", id, "Financial exceptions must be resolved through independent officer review.")
    }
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

  /* ------------------------------------------ notifications/settings ---- */

  async markNotificationsRead(ids) {
    const sessionUser = useAuthStore.getState().user
    if (!sessionUser) return fail("unauthenticated", "Your session has ended. Sign in again.")
    const data = current()
    let changed = 0
    const notifications = data.notifications.map((n) => {
      const target = ids === "all" ? n.audience.includes(sessionUser.role) : ids.includes(n.id)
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
    const check = authorize("reporting", "manage", "view")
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
