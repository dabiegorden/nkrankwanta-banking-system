import {
  Bell,
  BookUser,
  CalendarCheck,
  CirclePlus,
  ClipboardList,
  FileBarChart,
  History,
  LayoutDashboard,
  ListChecks,
  MapPinned,
  ReceiptText,
  RefreshCw,
  UserRound,
  UserSearch,
  Wallet,
} from "lucide-react"

import { linkResolver, type PortalConfig } from "@/components/dashboard/portal"
import { assignmentStatus, collectorCustomerIds, getIndex, unreadCount } from "@/lib/banking-selectors"
import { IS_LIVE } from "@/src/services/app-mode"
import { unsynchronizedLiveCount, useLiveFieldQueueStore } from "@/src/stores/liveFieldQueueStore"
import { unsynchronizedCount, useOfflineQueueStore } from "@/src/stores/offlineQueueStore"
import type { BankingDataset } from "@/src/types/banking.types"

/** The signed-in collector's profile id, or null when the account has no collector profile. */
export function collectorIdFor(data: BankingDataset, userId: string): string | null {
  return getIndex(data).collectorByUserId.get(userId)?.id ?? null
}

/** Open visits the collector still has to work on. */
function openAssignments(data: BankingDataset, now: number, userId: string) {
  const collectorId = collectorIdFor(data, userId)
  return data.assignments.filter((a) => a.collectorId === collectorId && ["assigned", "in_progress", "overdue"].includes(assignmentStatus(a, now))).length
}

/**
 * Collector portal navigation (Phase 5). The banking records this portal
 * receives are already limited to the collector's own field work; the badges
 * and search below are computed from that scoped view only.
 */
export const COLLECTOR_PORTAL: PortalConfig = {
  role: "collector",
  label: "Collector Portal",
  icon: Wallet,
  homePath: "/collector/dashboard",
  profilePath: "/collector/profile",
  notificationsPath: "/collector/notifications",
  nav: [
    { label: "Overview", items: [{ title: "Dashboard", to: "/collector/dashboard", icon: LayoutDashboard }] },
    {
      label: "Field Operations",
      items: [
        { title: "My Assignments", to: "/collector/assignments", icon: ClipboardList, badge: (data, now, userId) => openAssignments(data, now, userId) || null, serverBadge: "openAssignments", badgeLabel: "open field visits" },
        { title: "Assigned Customers", to: "/collector/customers", icon: BookUser },
        { title: "Search Customer", to: "/collector/customer-search", icon: UserSearch },
        { title: "Field Visits", to: "/collector/visits", icon: MapPinned },
      ],
    },
    {
      label: "Collections",
      items: [
        { title: "New Collection", to: "/collector/collections/new", icon: CirclePlus },
        { title: "Collection History", to: "/collector/collections", icon: History },
        {
          title: "Transaction Status",
          to: "/collector/transactions",
          icon: ListChecks,
          badge: (data) => data.transactions.filter((t) => t.status === "pending_verification" && t.type !== "reversal").length || null,
          badgeLabel: "collections awaiting verification",
          serverBadge: "pendingCollections",
        },
        { title: "Receipts", to: "/collector/receipts", icon: ReceiptText },
        { title: "Daily Summary", to: "/collector/daily-summary", icon: CalendarCheck },
        // Server-calculated reports of the Collector's own field work (live API only).
        ...(IS_LIVE ? [{ title: "My Reports", to: "/collector/reports", icon: FileBarChart }] : []),
      ],
    },
    {
      label: "Synchronization",
      items: [
        {
          title: "Offline Queue & Sync",
          to: "/collector/sync",
          icon: RefreshCw,
          // Live: this device's queue for the signed-in Collector; demo: the demonstration queue.
          liveBadge: IS_LIVE
            ? { subscribe: useLiveFieldQueueStore.subscribe, getCount: (userId) => unsynchronizedLiveCount(useLiveFieldQueueStore.getState().records, userId) }
            : { subscribe: useOfflineQueueStore.subscribe, getCount: (userId) => unsynchronizedCount(useOfflineQueueStore.getState().records, userId) },
          badgeLabel: "records not yet synchronized",
        },
      ],
    },
    {
      label: "Account",
      items: [
        { title: "Notifications", to: "/collector/notifications", icon: Bell, badge: (data, _now, userId) => unreadCount(data, "collector", userId) || null, serverBadge: "unreadNotifications", badgeLabel: "unread notifications" },
        { title: "My Profile", to: "/collector/profile", icon: UserRound },
      ],
    },
  ],
  // No account, loan, staff, exception or audit pages: collectors see only their own field work.
  recordRoutes: {
    customer: "/collector/customers",
    transaction: "/collector/transactions",
    assignment: "/collector/assignments",
    receipt: "/collector/receipts",
    reconciliation: "/collector/daily-summary",
  },
  searchPlaceholder: "Search your customers, visits and collections…",
  // Customers known only from history (since reassigned) are not offered.
  isSearchable: (entity, id, data, userId) => entity !== "customer" || collectorCustomerIds(data, collectorIdFor(data, userId) ?? "").has(id),
  resolveLink: linkResolver({
    transactions: "/collector/transactions",
    assignments: "/collector/assignments",
    customers: "/collector/customers",
    reconciliation: "/collector/daily-summary",
  }),
}
