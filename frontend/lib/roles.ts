import { Landmark, ShieldCheck, UserRound, Wallet, type LucideIcon } from "lucide-react"

import type { LabelTone } from "@/lib/banking-labels"
import type { AccountStatus, UserRole } from "@/src/types/auth.types"

export const USER_ROLES: readonly UserRole[] = [
  "administrator",
  "bank_officer",
  "collector",
  "customer",
]

export type RoleConfig = {
  label: string
  /** Every route owned by this role lives under this prefix. */
  basePath: string
  homePath: string
  icon: LucideIcon
  accent: "primary" | "violet"
  description: string
}

/** Single source of truth for role labels, destinations and descriptions. */
export const ROLE_CONFIG: Record<UserRole, RoleConfig> = {
  administrator: {
    label: "Administrator",
    basePath: "/admin",
    homePath: "/admin/dashboard",
    icon: ShieldCheck,
    accent: "primary",
    description: "Oversee users, records, reports and audit activity.",
  },
  bank_officer: {
    label: "Bank Officer",
    basePath: "/officer",
    homePath: "/officer/dashboard",
    icon: Landmark,
    accent: "violet",
    description: "Verify transactions, review accounts and reconcile collections.",
  },
  collector: {
    label: "Collector",
    basePath: "/collector",
    homePath: "/collector/dashboard",
    icon: Wallet,
    accent: "primary",
    description: "Record field visits and collections from assigned customers.",
  },
  customer: {
    label: "Customer",
    basePath: "/customer",
    homePath: "/customer/dashboard",
    icon: UserRound,
    accent: "violet",
    description: "View your own account, transactions and receipts.",
  },
}

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value)
}

export function isPathAllowedForRole(role: UserRole, path: string): boolean {
  const { basePath } = ROLE_CONFIG[role]
  return path === basePath || path.startsWith(`${basePath}/`)
}

/**
 * Where to send a user after sign-in. A requested destination is honoured only
 * if it is an internal path inside the user's own portal; anything else falls
 * back to the role home, so redirects cannot leave the app or cross roles.
 */
export function resolvePostLoginPath(role: UserRole, requested: unknown): string {
  if (
    typeof requested === "string" &&
    requested.startsWith("/") &&
    !requested.startsWith("//") &&
    isPathAllowedForRole(role, requested)
  ) {
    return requested
  }
  return ROLE_CONFIG[role].homePath
}

/** Server account statuses (live mode) with badge tones. */
export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, LabelTone> = {
  active: { label: "Active", tone: "success" },
  inactive: { label: "Inactive", tone: "neutral" },
  suspended: { label: "Suspended", tone: "warning" },
  archived: { label: "Archived", tone: "danger" },
}
