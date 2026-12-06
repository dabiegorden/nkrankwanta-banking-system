import { useEffect, type ComponentType } from "react"
import { createBrowserRouter, Navigate, Outlet, ScrollRestoration, useLocation } from "react-router"
import { RouterProvider } from "react-router/dom"

import { AuthStageRoute, ProtectedRoute, PublicOnlyRoute } from "@/components/auth/ProtectedRoute"
import { Spinner } from "@/components/ui/spinner"
import { APP_MODE, IS_LIVE } from "@/src/services/app-mode"
import { useAuthStore } from "@/src/stores/authStore"

function RootLayout() {
  const { pathname } = useLocation()
  const initialize = useAuthStore((state) => state.initialize)
  const refreshSession = useAuthStore((state) => state.refreshSession)

  useEffect(() => {
    void initialize()
  }, [initialize])

  // Live: revalidate the server session when the tab becomes visible again,
  // so revocations, suspensions and expiry are reflected promptly.
  useEffect(() => {
    if (!IS_LIVE) return
    const onVisible = () => {
      const { status } = useAuthStore.getState()
      if (document.visibilityState === "visible" && status === "authenticated") void refreshSession()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [refreshSession])

  if (APP_MODE === "misconfigured" && pathname !== "/") return <MisconfiguredApp />
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  )
}

function MisconfiguredApp() {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <div role="alert" className="max-w-md rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm">
        <h1 className="text-base font-bold text-foreground">Application configuration error</h1>
        <p className="mt-2 text-subtle-foreground">
          The portal is not configured correctly, so sign-in has been disabled. Demo authentication and demo data must
          be enabled together, or both disabled with an API address set. Contact the system administrator.
        </p>
      </div>
    </main>
  )
}

type PageLoader = () => Promise<ComponentType>
/*
 * Routes connected to the live API pick `{ Component: LIVE_PAGES ? live : demo }`
 * at each route. LIVE_PAGES equals IS_LIVE but is read from the build-time
 * variables in this module, so the unused branch and its import() are removed
 * before chunking: live builds contain no demo page chunks, demo builds no live ones.
 */
const LIVE_PAGES = import.meta.env.VITE_ENABLE_DEMO_AUTH !== "true" && import.meta.env.VITE_ENABLE_DEMO_DATA !== "true"

const accountProfile: PageLoader = async () => (await import("./pages/AccountProfilePage")).AccountProfilePage
const liveCustomers: PageLoader = async () => (await import("./pages/admin/LiveCustomersPage")).LiveCustomersPage
const liveAccounts: PageLoader = async () => (await import("./pages/admin/LiveAccountsPage")).LiveAccountsPage
const liveOperations: PageLoader = async () => (await import("./pages/admin/LiveOperationsDashboardPage")).LiveOperationsDashboardPage
const liveCollectors: PageLoader = async () => (await import("./pages/admin/LiveCollectorsPage")).LiveCollectorsPage
const liveAssignments: PageLoader = async () => (await import("./pages/admin/LiveAssignmentsPage")).LiveAssignmentsPage
const liveTransactions: PageLoader = async () => (await import("./pages/admin/LiveTransactionsPage")).LiveTransactionsPage
const liveReceipts: PageLoader = async () => (await import("./pages/admin/LiveTransactionsPage")).LiveReceiptsPage
const liveLoans: PageLoader = async () => (await import("./pages/admin/LiveLoansPage")).LiveLoansPage
const liveReconciliation: PageLoader = async () => (await import("./pages/admin/LiveReconciliationPages")).LiveReconciliationPage
const liveExceptions: PageLoader = async () => (await import("./pages/admin/LiveReconciliationPages")).LiveExceptionsPage
const liveReports: PageLoader = async () => (await import("./pages/LiveReportsPage")).LiveReportsPage
const liveNotifications: PageLoader = async () => (await import("./pages/LiveNotificationsPage")).LiveNotificationsPage
const liveSystem = (name: "LiveAuditLogsPage" | "LiveSettingsPage" | "LiveAdminNotificationsPage"): PageLoader => async () => (await import("./pages/admin/LiveSystemPages"))[name]
const customerFinance = (name: "LiveCustomerTransactionsPage" | "LiveVerifyTransactionPage" | "LiveCustomerReceiptsPage" | "LiveStatementsPage" | "LiveMyLoansPage" | "LiveCustomerRepaymentsPage"): PageLoader => async () =>
  (await import("./pages/customer/LiveCustomerFinancePages"))[name]

function RouteFallback() {
  return (
    <div role="status" className="flex min-h-svh items-center justify-center bg-background text-muted-foreground">
      <Spinner aria-hidden="true" className="size-6 text-primary" />
      <span className="sr-only">Loading…</span>
    </div>
  )
}

/*
 * Every page is code-split so public visitors never download dashboard
 * charts, tables or the demo dataset.
 */
const router = createBrowserRouter([
  {
    element: <RootLayout />,
    hydrateFallbackElement: <RouteFallback />,
    children: [
      { path: "/", lazy: { Component: async () => (await import("./pages/LandingPage")).LandingPage } },
      {
        element: <PublicOnlyRoute />,
        children: [
          { path: "/login", lazy: { Component: async () => (await import("./pages/auth/LoginPage")).LoginPage } },
          { path: "/forgot-password", lazy: { Component: async () => (await import("./pages/auth/ForgotPasswordPage")).ForgotPasswordPage } },
          { path: "/verify-code", lazy: { Component: async () => (await import("./pages/auth/VerifyCodePage")).VerifyCodePage } },
          { path: "/reset-password", lazy: { Component: async () => (await import("./pages/auth/ResetPasswordPage")).ResetPasswordPage } },
          { path: "/reset-success", lazy: { Component: async () => (await import("./pages/auth/ResetSuccessPage")).ResetSuccessPage } },
        ],
      },
      // Live authentication steps, each reachable only at its own stage.
      {
        element: <AuthStageRoute stage="verify_email" />,
        children: [{ path: "/verify-email", lazy: { Component: async () => (await import("./pages/auth/VerifyEmailPage")).VerifyEmailPage } }],
      },
      {
        element: <AuthStageRoute stage="enroll_two_factor" />,
        children: [{ path: "/setup-two-factor", lazy: { Component: async () => (await import("./pages/auth/TwoFactorSetupPage")).TwoFactorSetupPage } }],
      },
      {
        element: <AuthStageRoute stage="two_factor_challenge" />,
        children: [{ path: "/two-factor", lazy: { Component: async () => (await import("./pages/auth/TwoFactorChallengePage")).TwoFactorChallengePage } }],
      },
      { path: "/access-denied", lazy: { Component: async () => (await import("./pages/auth/AccessDeniedPage")).AccessDeniedPage } },
      { path: "/session-expired", lazy: { Component: async () => (await import("./pages/auth/SessionExpiredPage")).SessionExpiredPage } },

      // Administrator portal (Phase 3): one shared layout, eighteen pages.
      {
        element: <ProtectedRoute allowedRoles={["administrator"]} />,
        children: [
          {
            path: "/admin",
            lazy: { Component: async () => (await import("./pages/admin/AdminPortal")).AdminPortal },
            children: [
              { index: true, element: <Navigate to="/admin/dashboard" replace /> },
              { path: "dashboard", lazy: { Component: LIVE_PAGES ? liveOperations : async () => (await import("./pages/admin/AdminDashboardPage")).AdminDashboardPage } },
              { path: "users", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/UserAccountsPage")).UserAccountsPage : async () => (await import("./pages/admin/UsersPage")).UsersPage } },
              { path: "roles", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/EnforcedPermissionsPage")).EnforcedPermissionsPage : async () => (await import("./pages/admin/RolesPage")).RolesPage } },
              { path: "collectors", lazy: { Component: LIVE_PAGES ? liveCollectors : async () => (await import("./pages/admin/CollectorsPage")).CollectorsPage } },
              { path: "officers", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/UserAccountsPage")).OfficerAccountsPage : async () => (await import("./pages/admin/OfficersPage")).OfficersPage } },
              { path: "customers", lazy: { Component: LIVE_PAGES ? liveCustomers : async () => (await import("./pages/admin/CustomersPage")).CustomersPage } },
              { path: "accounts", lazy: { Component: LIVE_PAGES ? liveAccounts : async () => (await import("./pages/admin/AccountsPage")).AccountsPage } },
              { path: "loans", lazy: { Component: LIVE_PAGES ? liveLoans : async () => (await import("./pages/admin/LoansPage")).LoansPage } },
              { path: "assignments", lazy: { Component: LIVE_PAGES ? liveAssignments : async () => (await import("./pages/admin/AssignmentsPage")).AssignmentsPage } },
              { path: "transactions", lazy: { Component: LIVE_PAGES ? liveTransactions : async () => (await import("./pages/admin/TransactionsPage")).TransactionsPage } },
              { path: "approvals", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/LiveTransactionsPage")).LiveApprovalsPage : async () => (await import("./pages/admin/ApprovalsPage")).ApprovalsPage } },
              { path: "reconciliation", lazy: { Component: LIVE_PAGES ? liveReconciliation : async () => (await import("./pages/admin/ReconciliationPage")).ReconciliationPage } },
              { path: "exceptions", lazy: { Component: LIVE_PAGES ? liveExceptions : async () => (await import("./pages/admin/ExceptionsPage")).ExceptionsPage } },
              { path: "reports", lazy: { Component: LIVE_PAGES ? liveReports : async () => (await import("./pages/admin/ReportsPage")).ReportsPage } },
              { path: "audit-logs", lazy: { Component: LIVE_PAGES ? liveSystem("LiveAuditLogsPage") : async () => (await import("./pages/admin/AuditLogsPage")).AuditLogsPage } },
              { path: "notifications", lazy: { Component: LIVE_PAGES ? liveSystem("LiveAdminNotificationsPage") : async () => (await import("./pages/admin/NotificationsPage")).NotificationsPage } },
              { path: "settings", lazy: { Component: LIVE_PAGES ? liveSystem("LiveSettingsPage") : async () => (await import("./pages/admin/SettingsPage")).SettingsPage } },
              { path: "profile", lazy: { Component: LIVE_PAGES ? accountProfile : async () => (await import("./pages/admin/ProfilePage")).ProfilePage } },
              { path: "*", lazy: { Component: async () => (await import("./pages/NotFoundPage")).NotFoundPage } },
            ],
          },
        ],
      },

      // Bank Officer portal (Phase 4): the same shared layout, fifteen pages.
      {
        element: <ProtectedRoute allowedRoles={["bank_officer"]} />,
        children: [
          {
            path: "/officer",
            lazy: { Component: async () => (await import("./pages/officer/OfficerPortal")).OfficerPortal },
            children: [
              { index: true, element: <Navigate to="/officer/dashboard" replace /> },
              { path: "dashboard", lazy: { Component: LIVE_PAGES ? liveOperations : async () => (await import("./pages/officer/OfficerDashboardPage")).OfficerDashboardPage } },
              { path: "verification", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/LiveTransactionsPage")).LiveVerificationPage : async () => (await import("./pages/officer/VerificationPage")).VerificationPage } },
              { path: "transactions", lazy: { Component: LIVE_PAGES ? liveTransactions : async () => (await import("./pages/officer/TransactionHistoryPage")).TransactionHistoryPage } },
              { path: "accounts", lazy: { Component: LIVE_PAGES ? liveAccounts : async () => (await import("./pages/officer/CustomerAccountsPage")).CustomerAccountsPage } },
              { path: "customers", lazy: { Component: LIVE_PAGES ? liveCustomers : async () => (await import("./pages/officer/CustomerRecordsPage")).CustomerRecordsPage } },
              { path: "loans", lazy: { Component: LIVE_PAGES ? liveLoans : async () => (await import("./pages/officer/LoanApplicationsPage")).LoanApplicationsPage } },
              { path: "repayments", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/LiveLoansPage")).LiveLoanRepaymentsPage : async () => (await import("./pages/officer/LoanRepaymentsPage")).LoanRepaymentsPage } },
              { path: "collectors", lazy: { Component: LIVE_PAGES ? liveCollectors : async () => (await import("./pages/officer/CollectorMonitoringPage")).CollectorMonitoringPage } },
              { path: "assignments", lazy: { Component: LIVE_PAGES ? liveAssignments : async () => (await import("./pages/officer/FieldAssignmentsPage")).FieldAssignmentsPage } },
              { path: "reconciliation", lazy: { Component: LIVE_PAGES ? liveReconciliation : async () => (await import("./pages/officer/CollectionReconciliationPage")).CollectionReconciliationPage } },
              { path: "exceptions", lazy: { Component: LIVE_PAGES ? liveExceptions : async () => (await import("./pages/officer/OfficerExceptionsPage")).OfficerExceptionsPage } },
              { path: "receipts", lazy: { Component: LIVE_PAGES ? liveReceipts : async () => (await import("./pages/officer/ReceiptsPage")).ReceiptsPage } },
              { path: "reports", lazy: { Component: LIVE_PAGES ? liveReports : async () => (await import("./pages/officer/OfficerReportsPage")).OfficerReportsPage } },
              { path: "notifications", lazy: { Component: LIVE_PAGES ? liveNotifications : async () => (await import("./pages/officer/OfficerNotificationsPage")).OfficerNotificationsPage } },
              { path: "profile", lazy: { Component: LIVE_PAGES ? accountProfile : async () => (await import("./pages/officer/OfficerProfilePage")).OfficerProfilePage } },
              { path: "*", lazy: { Component: async () => (await import("./pages/NotFoundPage")).NotFoundPage } },
            ],
          },
        ],
      },

      // Collector portal (Phase 5): the same shared layout, thirteen mobile-first field pages.
      {
        element: <ProtectedRoute allowedRoles={["collector"]} />,
        children: [
          {
            path: "/collector",
            lazy: { Component: async () => (await import("./pages/collector/CollectorPortal")).CollectorPortal },
            children: [
              { index: true, element: <Navigate to="/collector/dashboard" replace /> },
              { path: "dashboard", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/collector/LiveCollectorPages")).LiveCollectorDashboardPage : async () => (await import("./pages/collector/CollectorDashboardPage")).CollectorDashboardPage } },
              { path: "assignments", lazy: { Component: LIVE_PAGES ? liveAssignments : async () => (await import("./pages/collector/MyAssignmentsPage")).MyAssignmentsPage } },
              { path: "customers", lazy: { Component: LIVE_PAGES ? liveCustomers : async () => (await import("./pages/collector/AssignedCustomersPage")).AssignedCustomersPage } },
              { path: "customer-search", lazy: { Component: LIVE_PAGES ? liveCustomers : async () => (await import("./pages/collector/CustomerSearchPage")).CustomerSearchPage } },
              { path: "visits", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/collector/LiveCollectorPages")).LiveFieldVisitsPage : async () => (await import("./pages/collector/FieldVisitsPage")).FieldVisitsPage } },
              { path: "collections/new", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/collector/LiveCollectorPages")).LiveNewCollectionPage : async () => (await import("./pages/collector/NewCollectionPage")).NewCollectionPage } },
              { path: "collections", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/LiveCollectionsPage")).LiveCollectionHistoryPage : async () => (await import("./pages/collector/CollectionHistoryPage")).CollectionHistoryPage } },
              { path: "transactions", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/admin/LiveCollectionsPage")).LiveTransactionStatusPage : async () => (await import("./pages/collector/TransactionStatusPage")).TransactionStatusPage } },
              { path: "receipts", lazy: { Component: LIVE_PAGES ? liveReceipts : async () => (await import("./pages/collector/CollectorReceiptsPage")).CollectorReceiptsPage } },
              { path: "daily-summary", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/collector/LiveCollectorPages")).LiveDailySummaryPage : async () => (await import("./pages/collector/DailySummaryPage")).DailySummaryPage } },
              { path: "sync", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/collector/LiveCollectorPages")).LiveSyncPage : async () => (await import("./pages/collector/SyncPage")).SyncPage } },
              { path: "notifications", lazy: { Component: LIVE_PAGES ? liveNotifications : async () => (await import("./pages/collector/CollectorNotificationsPage")).CollectorNotificationsPage } },
              // Collector reports exist only in live mode (own field work, enforced by the server).
              ...(IS_LIVE ? [{ path: "reports", lazy: { Component: async () => (await import("./pages/LiveReportsPage")).LiveCollectorReportsPage } }] : []),
              { path: "profile", lazy: { Component: LIVE_PAGES ? accountProfile : async () => (await import("./pages/collector/CollectorProfilePage")).CollectorProfilePage } },
              { path: "*", lazy: { Component: async () => (await import("./pages/NotFoundPage")).NotFoundPage } },
            ],
          },
        ],
      },

      // Customer portal (Phase 6): the same shared layout, eleven read-only personal banking pages.
      {
        element: <ProtectedRoute allowedRoles={["customer"]} />,
        children: [
          {
            path: "/customer",
            lazy: { Component: async () => (await import("./pages/customer/CustomerPortal")).CustomerPortal },
            children: [
              { index: true, element: <Navigate to="/customer/dashboard" replace /> },
              { path: "dashboard", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/customer/LiveCustomerPages")).LiveCustomerDashboardPage : async () => (await import("./pages/customer/CustomerDashboardPage")).CustomerDashboardPage } },
              { path: "accounts", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/customer/LiveCustomerPages")).LiveMyAccountsPage : async () => (await import("./pages/customer/MyAccountsPage")).MyAccountsPage } },
              { path: "transactions", lazy: { Component: LIVE_PAGES ? customerFinance("LiveCustomerTransactionsPage") : async () => (await import("./pages/customer/CustomerTransactionsPage")).CustomerTransactionsPage } },
              { path: "verification", lazy: { Component: LIVE_PAGES ? customerFinance("LiveVerifyTransactionPage") : async () => (await import("./pages/customer/VerifyTransactionPage")).VerifyTransactionPage } },
              { path: "collections", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/customer/LiveCustomerPages")).LiveCustomerCollectionsPage : async () => (await import("./pages/customer/CustomerCollectionsPage")).CustomerCollectionsPage } },
              { path: "loans", lazy: { Component: LIVE_PAGES ? customerFinance("LiveMyLoansPage") : async () => (await import("./pages/customer/MyLoansPage")).MyLoansPage } },
              { path: "repayments", lazy: { Component: LIVE_PAGES ? customerFinance("LiveCustomerRepaymentsPage") : async () => (await import("./pages/customer/CustomerRepaymentsPage")).CustomerRepaymentsPage } },
              { path: "receipts", lazy: { Component: LIVE_PAGES ? customerFinance("LiveCustomerReceiptsPage") : async () => (await import("./pages/customer/CustomerReceiptsPage")).CustomerReceiptsPage } },
              { path: "statements", lazy: { Component: LIVE_PAGES ? customerFinance("LiveStatementsPage") : async () => (await import("./pages/customer/AccountStatementsPage")).AccountStatementsPage } },
              { path: "notifications", lazy: { Component: LIVE_PAGES ? liveNotifications : async () => (await import("./pages/customer/CustomerNotificationsPage")).CustomerNotificationsPage } },
              { path: "profile", lazy: { Component: LIVE_PAGES ? async () => (await import("./pages/customer/LiveCustomerPages")).LiveCustomerProfilePage : async () => (await import("./pages/customer/CustomerProfilePage")).CustomerProfilePage } },
              { path: "*", lazy: { Component: async () => (await import("./pages/NotFoundPage")).NotFoundPage } },
            ],
          },
        ],
      },
      { path: "*", lazy: { Component: async () => (await import("./pages/NotFoundPage")).NotFoundPage } },
    ],
  },
])

const App = () => <RouterProvider router={router} />

export default App
