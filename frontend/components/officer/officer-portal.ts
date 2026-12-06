import {
  ArrowLeftRight,
  Bell,
  BookUser,
  CalendarClock,
  ClipboardCheck,
  FileBarChart2,
  HandCoins,
  Landmark,
  LayoutDashboard,
  MapPinned,
  ReceiptText,
  Scale,
  ShieldAlert,
  UserRound,
  Wallet,
  WalletCards,
} from "lucide-react"

import { linkResolver, type PortalConfig } from "@/components/dashboard/portal"
import { unreadCount } from "@/lib/banking-selectors"
import { exceptionStanding, reviewStanding } from "@/lib/banking-workflow"
import type { BankingDataset } from "@/src/types/banking.types"

/** Pending transactions this officer may decide now: assigned to them, or unassigned and not their own. */
function actionableTransactions(data: BankingDataset, userId: string) {
  return data.transactions.filter((t) => {
    if (t.status !== "pending_verification") return false
    const standing = reviewStanding(t.initiatedBy, t.assignedReviewerId, userId)
    return standing === "assigned_to_me" || standing === "unassigned"
  }).length
}

/** Bank Officer portal navigation, matching the approved Phase 4 page list. */
export const OFFICER_PORTAL: PortalConfig = {
  role: "bank_officer",
  label: "Bank Officer Portal",
  icon: Landmark,
  homePath: "/officer/dashboard",
  profilePath: "/officer/profile",
  notificationsPath: "/officer/notifications",
  nav: [
    { label: "Overview", items: [{ title: "Dashboard", to: "/officer/dashboard", icon: LayoutDashboard }] },
    {
      label: "Transactions & Verification",
      items: [
        {
          title: "Verify Transactions",
          to: "/officer/verification",
          icon: ClipboardCheck,
          badge: (data, _now, userId) => actionableTransactions(data, userId) || null,
          badgeLabel: "transactions you can verify",
          serverBadge: "pendingVerifications",
        },
        { title: "Transaction History", to: "/officer/transactions", icon: ArrowLeftRight },
        { title: "Receipts", to: "/officer/receipts", icon: ReceiptText },
      ],
    },
    {
      label: "Customer & Loan Services",
      items: [
        { title: "Customer Accounts", to: "/officer/accounts", icon: WalletCards },
        { title: "Customer Records", to: "/officer/customers", icon: BookUser },
        {
          title: "Loan Applications",
          to: "/officer/loans",
          icon: HandCoins,
          badge: (data, _now, userId) =>
            data.loans.filter((l) => {
              if (l.status !== "pending_review") return false
              const standing = reviewStanding(l.recordedBy, l.assignedReviewerId, userId)
              return standing === "assigned_to_me" || standing === "unassigned"
            }).length || null,
          badgeLabel: "loan applications you can review",
          serverBadge: "pendingLoans",
        },
        { title: "Loan Repayments", to: "/officer/repayments", icon: CalendarClock },
      ],
    },
    {
      label: "Field Operations",
      items: [
        { title: "Collector Monitoring", to: "/officer/collectors", icon: Wallet },
        { title: "Field Assignments", to: "/officer/assignments", icon: MapPinned },
        { title: "Reconciliation", to: "/officer/reconciliation", icon: Scale, serverBadge: "awaitingReconciliation", badgeLabel: "cash declarations you can reconcile" },
        {
          title: "Exceptions",
          to: "/officer/exceptions",
          icon: ShieldAlert,
          badge: (data, _now, userId) => data.exceptions.filter((e) => exceptionStanding(e, userId) === "mine").length || null,
          badgeLabel: "exceptions assigned to you",
          serverBadge: "openExceptions",
        },
      ],
    },
    { label: "Reporting", items: [{ title: "Reports & Analytics", to: "/officer/reports", icon: FileBarChart2 }] },
    {
      label: "Account",
      items: [
        {
          title: "Notifications",
          to: "/officer/notifications",
          icon: Bell,
          badge: (data, _now, userId) => unreadCount(data, "bank_officer", userId) || null,
          badgeLabel: "unread notifications",
          serverBadge: "unreadNotifications",
        },
        { title: "My Profile", to: "/officer/profile", icon: UserRound },
      ],
    },
  ],
  // No user, officer or audit pages: those are administrator-only.
  recordRoutes: {
    customer: "/officer/customers",
    collector: "/officer/collectors",
    account: "/officer/accounts",
    transaction: "/officer/transactions",
    loan: "/officer/loans",
    assignment: "/officer/assignments",
    reconciliation: "/officer/reconciliation",
    exception: "/officer/exceptions",
    receipt: "/officer/receipts",
  },
  searchPlaceholder: "Search customers, transactions, loans…",
  resolveLink: linkResolver({
    transactions: "/officer/verification",
    approvals: "/officer/verification",
    loans: "/officer/loans",
    customers: "/officer/customers",
    accounts: "/officer/accounts",
    collectors: "/officer/collectors",
    assignments: "/officer/assignments",
    reconciliation: "/officer/reconciliation",
    exceptions: "/officer/exceptions",
  }),
}
