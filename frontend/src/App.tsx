import { createBrowserRouter, Navigate, Outlet, ScrollRestoration } from "react-router"
import { RouterProvider } from "react-router/dom"

import { ProtectedRoute, PublicOnlyRoute } from "@/components/auth/ProtectedRoute"
import { Spinner } from "@/components/ui/spinner"

function RootLayout() {
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  )
}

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
              { path: "dashboard", lazy: { Component: async () => (await import("./pages/admin/AdminDashboardPage")).AdminDashboardPage } },
              { path: "users", lazy: { Component: async () => (await import("./pages/admin/UsersPage")).UsersPage } },
              { path: "roles", lazy: { Component: async () => (await import("./pages/admin/RolesPage")).RolesPage } },
              { path: "collectors", lazy: { Component: async () => (await import("./pages/admin/CollectorsPage")).CollectorsPage } },
              { path: "officers", lazy: { Component: async () => (await import("./pages/admin/OfficersPage")).OfficersPage } },
              { path: "customers", lazy: { Component: async () => (await import("./pages/admin/CustomersPage")).CustomersPage } },
              { path: "accounts", lazy: { Component: async () => (await import("./pages/admin/AccountsPage")).AccountsPage } },
              { path: "loans", lazy: { Component: async () => (await import("./pages/admin/LoansPage")).LoansPage } },
              { path: "assignments", lazy: { Component: async () => (await import("./pages/admin/AssignmentsPage")).AssignmentsPage } },
              { path: "transactions", lazy: { Component: async () => (await import("./pages/admin/TransactionsPage")).TransactionsPage } },
              { path: "approvals", lazy: { Component: async () => (await import("./pages/admin/ApprovalsPage")).ApprovalsPage } },
              { path: "reconciliation", lazy: { Component: async () => (await import("./pages/admin/ReconciliationPage")).ReconciliationPage } },
              { path: "exceptions", lazy: { Component: async () => (await import("./pages/admin/ExceptionsPage")).ExceptionsPage } },
              { path: "reports", lazy: { Component: async () => (await import("./pages/admin/ReportsPage")).ReportsPage } },
              { path: "audit-logs", lazy: { Component: async () => (await import("./pages/admin/AuditLogsPage")).AuditLogsPage } },
              { path: "notifications", lazy: { Component: async () => (await import("./pages/admin/NotificationsPage")).NotificationsPage } },
              { path: "settings", lazy: { Component: async () => (await import("./pages/admin/SettingsPage")).SettingsPage } },
              { path: "profile", lazy: { Component: async () => (await import("./pages/admin/ProfilePage")).ProfilePage } },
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
              { path: "dashboard", lazy: { Component: async () => (await import("./pages/officer/OfficerDashboardPage")).OfficerDashboardPage } },
              { path: "verification", lazy: { Component: async () => (await import("./pages/officer/VerificationPage")).VerificationPage } },
              { path: "transactions", lazy: { Component: async () => (await import("./pages/officer/TransactionHistoryPage")).TransactionHistoryPage } },
              { path: "accounts", lazy: { Component: async () => (await import("./pages/officer/CustomerAccountsPage")).CustomerAccountsPage } },
              { path: "customers", lazy: { Component: async () => (await import("./pages/officer/CustomerRecordsPage")).CustomerRecordsPage } },
              { path: "loans", lazy: { Component: async () => (await import("./pages/officer/LoanApplicationsPage")).LoanApplicationsPage } },
              { path: "repayments", lazy: { Component: async () => (await import("./pages/officer/LoanRepaymentsPage")).LoanRepaymentsPage } },
              { path: "collectors", lazy: { Component: async () => (await import("./pages/officer/CollectorMonitoringPage")).CollectorMonitoringPage } },
              { path: "assignments", lazy: { Component: async () => (await import("./pages/officer/FieldAssignmentsPage")).FieldAssignmentsPage } },
              { path: "reconciliation", lazy: { Component: async () => (await import("./pages/officer/CollectionReconciliationPage")).CollectionReconciliationPage } },
              { path: "exceptions", lazy: { Component: async () => (await import("./pages/officer/OfficerExceptionsPage")).OfficerExceptionsPage } },
              { path: "receipts", lazy: { Component: async () => (await import("./pages/officer/ReceiptsPage")).ReceiptsPage } },
              { path: "reports", lazy: { Component: async () => (await import("./pages/officer/OfficerReportsPage")).OfficerReportsPage } },
              { path: "notifications", lazy: { Component: async () => (await import("./pages/officer/OfficerNotificationsPage")).OfficerNotificationsPage } },
              { path: "profile", lazy: { Component: async () => (await import("./pages/officer/OfficerProfilePage")).OfficerProfilePage } },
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
              { path: "dashboard", lazy: { Component: async () => (await import("./pages/collector/CollectorDashboardPage")).CollectorDashboardPage } },
              { path: "assignments", lazy: { Component: async () => (await import("./pages/collector/MyAssignmentsPage")).MyAssignmentsPage } },
              { path: "customers", lazy: { Component: async () => (await import("./pages/collector/AssignedCustomersPage")).AssignedCustomersPage } },
              { path: "customer-search", lazy: { Component: async () => (await import("./pages/collector/CustomerSearchPage")).CustomerSearchPage } },
              { path: "visits", lazy: { Component: async () => (await import("./pages/collector/FieldVisitsPage")).FieldVisitsPage } },
              { path: "collections/new", lazy: { Component: async () => (await import("./pages/collector/NewCollectionPage")).NewCollectionPage } },
              { path: "collections", lazy: { Component: async () => (await import("./pages/collector/CollectionHistoryPage")).CollectionHistoryPage } },
              { path: "transactions", lazy: { Component: async () => (await import("./pages/collector/TransactionStatusPage")).TransactionStatusPage } },
              { path: "receipts", lazy: { Component: async () => (await import("./pages/collector/CollectorReceiptsPage")).CollectorReceiptsPage } },
              { path: "daily-summary", lazy: { Component: async () => (await import("./pages/collector/DailySummaryPage")).DailySummaryPage } },
              { path: "sync", lazy: { Component: async () => (await import("./pages/collector/SyncPage")).SyncPage } },
              { path: "notifications", lazy: { Component: async () => (await import("./pages/collector/CollectorNotificationsPage")).CollectorNotificationsPage } },
              { path: "profile", lazy: { Component: async () => (await import("./pages/collector/CollectorProfilePage")).CollectorProfilePage } },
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
              { path: "dashboard", lazy: { Component: async () => (await import("./pages/customer/CustomerDashboardPage")).CustomerDashboardPage } },
              { path: "accounts", lazy: { Component: async () => (await import("./pages/customer/MyAccountsPage")).MyAccountsPage } },
              { path: "transactions", lazy: { Component: async () => (await import("./pages/customer/CustomerTransactionsPage")).CustomerTransactionsPage } },
              { path: "verification", lazy: { Component: async () => (await import("./pages/customer/VerifyTransactionPage")).VerifyTransactionPage } },
              { path: "collections", lazy: { Component: async () => (await import("./pages/customer/CustomerCollectionsPage")).CustomerCollectionsPage } },
              { path: "loans", lazy: { Component: async () => (await import("./pages/customer/MyLoansPage")).MyLoansPage } },
              { path: "repayments", lazy: { Component: async () => (await import("./pages/customer/CustomerRepaymentsPage")).CustomerRepaymentsPage } },
              { path: "receipts", lazy: { Component: async () => (await import("./pages/customer/CustomerReceiptsPage")).CustomerReceiptsPage } },
              { path: "statements", lazy: { Component: async () => (await import("./pages/customer/AccountStatementsPage")).AccountStatementsPage } },
              { path: "notifications", lazy: { Component: async () => (await import("./pages/customer/CustomerNotificationsPage")).CustomerNotificationsPage } },
              { path: "profile", lazy: { Component: async () => (await import("./pages/customer/CustomerProfilePage")).CustomerProfilePage } },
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
