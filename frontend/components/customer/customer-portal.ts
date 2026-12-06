import {
  ArrowLeftRight,
  Bell,
  CalendarClock,
  FileText,
  HandCoins,
  History,
  LayoutDashboard,
  ReceiptText,
  ShieldCheck,
  UserRound,
  WalletCards,
} from "lucide-react"

import { linkResolver, type PortalConfig } from "@/components/dashboard/portal"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { getIndex, unreadCount } from "@/lib/banking-selectors"
import type { BankingDataset, Transaction, TransactionStatus } from "@/src/types/banking.types"

/** What each status means for the customer. Viewing or verifying a record never changes its status. */
export const STATUS_MEANING: Record<TransactionStatus, string> = {
  pending_verification: "Awaiting independent Bank Officer review. It is not part of your approved balance yet.",
  approved: "Independently approved in the demonstration system and included in your approved records.",
  rejected: "Not approved after independent review. Nothing was posted and your balance was not affected.",
  reversed: "Approved, then subsequently reversed by a separate, independently approved entry. Both records are kept.",
}

/** The date a customer recognises: when the money was collected, or when the entry was recorded. */
export function transactionDate(tx: Transaction): number {
  return tx.collectedAt ?? tx.createdAt
}

export function maskedAccount(data: BankingDataset, accountId: string): string {
  return maskAccountNumber(getIndex(data).accountsById.get(accountId)?.accountNumber ?? "")
}

/** Statement line description, keeping the link between a reversal and its original. */
export function statementDescription(tx: Transaction): string {
  const base = TRANSACTION_TYPE[tx.type]
  if (tx.reversalOf) return `${base} of ${tx.reversalOf}`
  if (tx.status === "reversed" && tx.reversedBy) return `${base} (later reversed by ${tx.reversedBy})`
  return base
}

/**
 * Customer portal navigation (Phase 6). The banking records this portal
 * receives are already limited to the signed-in customer's own records (see
 * scopeDatasetForCustomer); badges and search are computed from that view
 * only. Customers have read-only access: no approvals, edits or transfers.
 */
export const CUSTOMER_PORTAL: PortalConfig = {
  role: "customer",
  label: "Customer Portal",
  icon: UserRound,
  homePath: "/customer/dashboard",
  profilePath: "/customer/profile",
  notificationsPath: "/customer/notifications",
  nav: [
    { label: "Overview", items: [{ title: "Dashboard", to: "/customer/dashboard", icon: LayoutDashboard }] },
    {
      label: "My Banking",
      items: [
        { title: "My Accounts", to: "/customer/accounts", icon: WalletCards },
        { title: "Transaction History", to: "/customer/transactions", icon: ArrowLeftRight },
        { title: "Verify Transaction", to: "/customer/verification", icon: ShieldCheck },
        { title: "Collection History", to: "/customer/collections", icon: History },
      ],
    },
    {
      label: "Loans",
      items: [
        { title: "My Loans", to: "/customer/loans", icon: HandCoins },
        { title: "Loan Repayments", to: "/customer/repayments", icon: CalendarClock },
      ],
    },
    {
      label: "Documents",
      items: [
        { title: "My Receipts", to: "/customer/receipts", icon: ReceiptText },
        { title: "Account Statements", to: "/customer/statements", icon: FileText },
      ],
    },
    {
      label: "Account",
      items: [
        { title: "Notifications", to: "/customer/notifications", icon: Bell, badge: (data, _now, userId) => unreadCount(data, "customer", userId) || null, serverBadge: "unreadNotifications", badgeLabel: "unread notifications" },
        { title: "My Profile", to: "/customer/profile", icon: UserRound },
      ],
    },
  ],
  // Only the customer's own record types. No customer, staff, assignment, exception or audit pages.
  recordRoutes: {
    account: "/customer/accounts",
    transaction: "/customer/transactions",
    loan: "/customer/loans",
    receipt: "/customer/receipts",
  },
  searchPlaceholder: "Search your accounts, transactions and loans…",
  resolveLink: linkResolver({
    transactions: "/customer/transactions",
    accounts: "/customer/accounts",
    loans: "/customer/loans",
    receipts: "/customer/receipts",
  }),
}
