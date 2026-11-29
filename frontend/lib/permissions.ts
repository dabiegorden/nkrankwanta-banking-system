import type { UserRole } from "@/src/types/auth.types"

/**
 * Role permission matrix. The demo banking service checks this matrix before
 * every mutation, so what the Roles page shows is what the demo enforces. The
 * backend will enforce its own equivalent server-side; the browser copy is
 * never a security boundary.
 */
export const PERMISSIONS = [
  "users",
  "customers",
  "accounts",
  "loans",
  "collections",
  "assignments",
  "verification",
  "reconciliation",
  "reporting",
  "auditing",
  "settings",
] as const

export type Permission = (typeof PERMISSIONS)[number]

export type PermissionLevel = "none" | "own" | "view" | "record" | "review" | "oversee" | "manage"

export const PERMISSION_LABELS: Record<Permission, { label: string; description: string }> = {
  users: { label: "Users", description: "Staff and portal user records, status and roles" },
  customers: { label: "Customers", description: "Customer profiles and KYC checklist" },
  accounts: { label: "Accounts", description: "Customer accounts and non-financial details" },
  loans: { label: "Loans", description: "Loan applications, schedules and repayments" },
  collections: { label: "Collections", description: "Field collections and deposits" },
  assignments: { label: "Field assignments", description: "Visit scheduling and collector routing" },
  verification: { label: "Verification", description: "Independent approval of submitted items" },
  reconciliation: { label: "Reconciliation", description: "Collection batch matching and discrepancies" },
  reporting: { label: "Reporting", description: "Reports, analytics and CSV export" },
  auditing: { label: "Audit logs", description: "Read-only audit trail" },
  settings: { label: "System settings", description: "Application and demo environment settings" },
}

export const LEVEL_LABELS: Record<PermissionLevel, { label: string; description: string }> = {
  none: { label: "No access", description: "Not available to this role." },
  own: { label: "Own / assigned", description: "Only the user's own or assigned records." },
  view: { label: "View", description: "Read-only access." },
  record: { label: "Record", description: "Can create entries that someone else must verify." },
  review: { label: "Review", description: "Independent approve / reject, never on own submissions." },
  oversee: { label: "Oversee", description: "Monitor, assign reviewers, add notes and escalate; no approval decisions." },
  manage: { label: "Manage", description: "Create, edit and change status." },
}

export const PERMISSION_MATRIX: Record<UserRole, Record<Permission, PermissionLevel>> = {
  administrator: {
    users: "manage",
    customers: "manage",
    accounts: "manage",
    loans: "record",
    collections: "view",
    assignments: "manage",
    verification: "oversee",
    reconciliation: "oversee",
    reporting: "manage",
    auditing: "view",
    settings: "manage",
  },
  bank_officer: {
    users: "none",
    customers: "view",
    accounts: "view",
    loans: "review",
    collections: "review",
    assignments: "view",
    verification: "review",
    reconciliation: "review",
    reporting: "view",
    auditing: "none",
    settings: "none",
  },
  collector: {
    users: "none",
    customers: "own",
    accounts: "own",
    loans: "none",
    collections: "record",
    assignments: "own",
    verification: "none",
    reconciliation: "own",
    reporting: "own",
    auditing: "none",
    settings: "none",
  },
  customer: {
    users: "none",
    customers: "own",
    accounts: "own",
    loans: "own",
    collections: "own",
    assignments: "none",
    verification: "own",
    reconciliation: "none",
    reporting: "own",
    auditing: "none",
    settings: "none",
  },
}

/** True when the role holds one of the given levels for the permission. */
export function can(role: UserRole, permission: Permission, ...levels: PermissionLevel[]): boolean {
  return levels.includes(PERMISSION_MATRIX[role][permission])
}

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  administrator:
    "Manages users, customers, accounts and field operations; oversees approvals without deciding them.",
  bank_officer:
    "Independently verifies transactions, reviews loans and reconciles collections. Cannot approve own submissions.",
  collector:
    "Visits assigned customers and records collections, which stay pending until an officer verifies them.",
  customer: "Views only their own accounts, transactions, receipts and repayment schedules.",
}
