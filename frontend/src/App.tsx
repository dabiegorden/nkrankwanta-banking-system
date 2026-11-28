import { createBrowserRouter, Outlet, ScrollRestoration } from "react-router"
import { RouterProvider } from "react-router/dom"

import { ProtectedRoute, PublicOnlyRoute } from "@/components/auth/ProtectedRoute"
import { ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { AccessDeniedPage } from "./pages/auth/AccessDeniedPage"
import { ForgotPasswordPage } from "./pages/auth/ForgotPasswordPage"
import { LoginPage } from "./pages/auth/LoginPage"
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage"
import { ResetSuccessPage } from "./pages/auth/ResetSuccessPage"
import { SessionExpiredPage } from "./pages/auth/SessionExpiredPage"
import { VerifyCodePage } from "./pages/auth/VerifyCodePage"
import { LandingPage } from "./pages/LandingPage"
import { NotFoundPage } from "./pages/NotFoundPage"
import { RolePortalPage } from "./pages/RolePortalPage"

function RootLayout() {
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  )
}

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      { path: "/", element: <LandingPage /> },
      {
        element: <PublicOnlyRoute />,
        children: [
          { path: "/login", element: <LoginPage /> },
          { path: "/forgot-password", element: <ForgotPasswordPage /> },
          { path: "/verify-code", element: <VerifyCodePage /> },
          { path: "/reset-password", element: <ResetPasswordPage /> },
          { path: "/reset-success", element: <ResetSuccessPage /> },
        ],
      },
      { path: "/access-denied", element: <AccessDeniedPage /> },
      { path: "/session-expired", element: <SessionExpiredPage /> },
      // One guarded branch per role; Phase 3+ dashboards nest beneath these.
      ...USER_ROLES.map((role) => ({
        element: <ProtectedRoute allowedRoles={[role]} />,
        children: [{ path: ROLE_CONFIG[role].homePath, element: <RolePortalPage role={role} /> }],
      })),
      { path: "*", element: <NotFoundPage /> },
    ],
  },
])

const App = () => <RouterProvider router={router} />

export default App
