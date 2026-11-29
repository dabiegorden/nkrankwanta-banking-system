import type { LucideIcon } from "lucide-react"

import type { UserRole } from "@/src/types/auth.types"
import type { BankingDataset } from "@/src/types/banking.types"

/** A sidebar link. `badge` returns a live count (or null to hide it). */
export type NavItem = {
  title: string
  to: string
  icon: LucideIcon
  badge?: (data: BankingDataset, now: number, userId: string) => number | null
  badgeLabel?: string
}

export type NavGroup = { label: string; items: NavItem[] }

/** Record types the global search can open, mapped to the page that shows them. */
export type SearchEntity = "customer" | "user" | "collector" | "officer" | "account" | "transaction" | "loan" | "assignment"

/**
 * Everything that differs between the four role portals. The shared
 * DashboardLayout renders any portal from one of these configurations.
 */
export type PortalConfig = {
  role: UserRole
  label: string
  icon: LucideIcon
  homePath: string
  profilePath: string
  settingsPath?: string
  notificationsPath?: string
  nav: NavGroup[]
  /** Pages that open each searchable record type via `?view=<id>`. */
  searchRoutes: Partial<Record<SearchEntity, string>>
}

export function isNavActive(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`)
}

/** The nav item for the current path, used for breadcrumbs and titles. */
export function findNavItem(portal: PortalConfig, pathname: string): { group: NavGroup; item: NavItem } | null {
  for (const group of portal.nav) {
    for (const item of group.items) if (isNavActive(pathname, item.to)) return { group, item }
  }
  return null
}
