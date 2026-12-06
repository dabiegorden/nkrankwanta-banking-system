import {
  ArrowLeftRight,
  Bell,
  BookUser,
  ClipboardCheck,
  FileBarChart2,
  HandCoins,
  KeyRound,
  Landmark,
  LayoutDashboard,
  MapPinned,
  Scale,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react"

import type { PortalConfig } from "@/components/dashboard/portal"
import { pendingItems, unreadCount } from "@/lib/banking-selectors"

/** Administrator portal navigation, matching the approved Phase 3 page list. */
export const ADMIN_PORTAL: PortalConfig = {
  role: "administrator",
  label: "Administrator Portal",
  icon: ShieldCheck,
  homePath: "/admin/dashboard",
  profilePath: "/admin/profile",
  settingsPath: "/admin/settings",
  notificationsPath: "/admin/notifications",
  nav: [
    { label: "Overview", items: [{ title: "Dashboard", to: "/admin/dashboard", icon: LayoutDashboard }] },
    {
      label: "User Management",
      items: [
        { title: "Users", to: "/admin/users", icon: Users },
        { title: "Roles & Permissions", to: "/admin/roles", icon: KeyRound },
        { title: "Collectors", to: "/admin/collectors", icon: Wallet },
        { title: "Bank Officers", to: "/admin/officers", icon: Landmark },
        { title: "Customers", to: "/admin/customers", icon: BookUser },
      ],
    },
    {
      label: "Banking Operations",
      items: [
        { title: "Bank Accounts", to: "/admin/accounts", icon: WalletCards },
        { title: "Loans", to: "/admin/loans", icon: HandCoins, serverBadge: "pendingLoans", badgeLabel: "loans awaiting review or disbursement" },
        { title: "Field Assignments", to: "/admin/assignments", icon: MapPinned },
        { title: "Transactions", to: "/admin/transactions", icon: ArrowLeftRight },
        {
          title: "Pending Approvals",
          to: "/admin/approvals",
          icon: ClipboardCheck,
          badge: (data, now) => pendingItems(data, now).length || null,
          badgeLabel: "items awaiting review",
          serverBadge: "pendingVerifications",
        },
        { title: "Reconciliation", to: "/admin/reconciliation", icon: Scale, serverBadge: "awaitingReconciliation", badgeLabel: "cash declarations awaiting reconciliation" },
        {
          title: "Exceptions",
          to: "/admin/exceptions",
          icon: ShieldAlert,
          badge: (data) => data.exceptions.filter((e) => e.status !== "resolved").length || null,
          badgeLabel: "open exceptions",
          serverBadge: "openExceptions",
        },
      ],
    },
    {
      label: "Reports & Audit",
      items: [
        { title: "Reports & Analytics", to: "/admin/reports", icon: FileBarChart2 },
        { title: "Audit Logs", to: "/admin/audit-logs", icon: ScrollText },
      ],
    },
    {
      label: "System",
      items: [
        {
          title: "Notifications",
          to: "/admin/notifications",
          icon: Bell,
          badge: (data, _now, userId) => unreadCount(data, "administrator", userId) || null,
          badgeLabel: "unread notifications",
          serverBadge: "unreadNotifications",
        },
        { title: "System Settings", to: "/admin/settings", icon: Settings },
      ],
    },
    { label: "Account", items: [{ title: "My Profile", to: "/admin/profile", icon: UserRound }] },
  ],
  recordRoutes: {
    customer: "/admin/customers",
    user: "/admin/users",
    collector: "/admin/collectors",
    officer: "/admin/officers",
    account: "/admin/accounts",
    transaction: "/admin/transactions",
    loan: "/admin/loans",
    assignment: "/admin/assignments",
    reconciliation: "/admin/reconciliation",
    exception: "/admin/exceptions",
  },
  searchPlaceholder: "Search customers, accounts, transactions…",
  // Notification links are canonical administrator paths already.
  resolveLink: (link) => link,
}
