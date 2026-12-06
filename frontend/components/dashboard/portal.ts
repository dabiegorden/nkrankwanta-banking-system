import { createContext, useContext } from "react"
import type { LucideIcon } from "lucide-react"

import type { NavigationCount } from "@/src/services/notifications.service"
import type { UserRole } from "@/src/types/auth.types"
import type { BankingDataset, EntityType } from "@/src/types/banking.types"

/** A sidebar link. `badge` returns a live count (or null to hide it). */
export type NavItem = {
  title: string
  to: string
  icon: LucideIcon
  /** Demo mode only: a count derived from the demo dataset. */
  badge?: (data: BankingDataset, now: number, userId: string) => number | null
  /** Live mode: the server count from GET /navigation/summary. */
  serverBadge?: NavigationCount
  /** A count kept outside the banking records, such as this device's offline queue. */
  liveBadge?: { subscribe: (onChange: () => void) => () => void; getCount: (userId: string) => number }
  badgeLabel?: string
}

export type NavGroup = { label: string; items: NavItem[] }

/** Record types the global search can open, mapped to the page that shows them. */
export type SearchEntity = "customer" | "user" | "collector" | "officer" | "account" | "transaction" | "loan" | "assignment"

/** Every record type a portal page can open via `?view=<id>`. */
export type RecordEntity = SearchEntity | "reconciliation" | "exception" | "receipt"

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
  /**
   * Pages that open each record type via `?view=<id>`. Record types without a
   * route are shown as plain text: the role has no page for them. Global
   * search offers only the searchable types listed here.
   */
  recordRoutes: Partial<Record<RecordEntity, string>>
  /** Placeholder for the header search box. */
  searchPlaceholder: string
  /** Narrows global search beyond the loaded records, e.g. to customers a collector currently serves. */
  isSearchable?: (entity: SearchEntity, id: string, data: BankingDataset, userId: string) => boolean
  /**
   * Maps a notification's canonical record path to this portal's page, or
   * null when the role has no page for that record.
   */
  resolveLink: (link: string) => string | null
}

export function isNavActive(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`)
}

/**
 * The nav item for the current path, used for highlighting, breadcrumbs and
 * titles. The most specific match wins, so "/collections/new" does not also
 * highlight "/collections".
 */
export function findNavItem(portal: PortalConfig, pathname: string): { group: NavGroup; item: NavItem } | null {
  let best: { group: NavGroup; item: NavItem } | null = null
  for (const group of portal.nav) {
    for (const item of group.items) {
      if (isNavActive(pathname, item.to) && (!best || item.to.length > best.item.to.length)) best = { group, item }
    }
  }
  return best
}

/**
 * Builds a resolver for canonical record paths ("/admin/<page>?view=<id>").
 * `pages` maps each canonical page segment to this portal's route.
 */
export function linkResolver(pages: Record<string, string>): (link: string) => string | null {
  return (link) => {
    const match = /^\/admin\/([a-z-]+)(\?.*)?$/.exec(link)
    if (!match) return null
    const route = pages[match[1]]
    return route ? `${route}${match[2] ?? ""}` : null
  }
}

export const PortalContext = createContext<PortalConfig | null>(null)

/**
 * Demo mode only: the loaded demo dataset, provided by the demo dashboard
 * layout so shared shell parts (sidebar badges, account menu) never import the
 * demo store. Always null in live mode.
 */
export const DemoDataContext = createContext<BankingDataset | null>(null)

/** The portal the current page is rendered in. Available beneath DashboardLayout. */
export function usePortal(): PortalConfig {
  const portal = useContext(PortalContext)
  if (!portal) throw new Error("usePortal must be used inside DashboardLayout.")
  return portal
}

/** Route for a record type in the current portal, or undefined when the role has no page for it. */
export function useRecordRoute(entity: RecordEntity): string | undefined {
  return usePortal().recordRoutes[entity]
}

const ENTITY_RECORD: Partial<Record<EntityType, RecordEntity>> = {
  customer: "customer",
  account: "account",
  loan: "loan",
  assignment: "assignment",
  transaction: "transaction",
  reconciliation: "reconciliation",
  exception: "exception",
  user: "user",
}

/** Route for an audited or exception-linked entity type in a portal, if the role has a page for it. */
export function recordRouteFor(portal: PortalConfig, entityType: EntityType): string | undefined {
  const entity = ENTITY_RECORD[entityType]
  return entity ? portal.recordRoutes[entity] : undefined
}

export function useEntityRoute(entityType: EntityType): string | undefined {
  return recordRouteFor(usePortal(), entityType)
}
