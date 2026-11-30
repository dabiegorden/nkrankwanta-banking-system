import { useEffect } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { useShallow } from "zustand/react/shallow"

import { Spinner } from "@/components/ui/spinner"
import { resolvePostLoginPath } from "@/lib/roles"
import { useAuthStore, type AuthStatus } from "@/src/stores/authStore"
import type { UserRole } from "@/src/types/auth.types"

type LoginLocationState = { from?: unknown } | null

/** Where each incomplete authentication stage continues. */
const STAGE_PATHS: Partial<Record<AuthStatus, string>> = {
  verify_email: "/verify-email",
  enroll_two_factor: "/setup-two-factor",
  two_factor_challenge: "/two-factor",
  expired: "/session-expired",
  restricted: "/access-denied",
}

export function SessionLoading() {
  return (
    <div role="status" className="flex min-h-svh items-center justify-center bg-background text-muted-foreground">
      <Spinner aria-hidden="true" className="size-6 text-primary" />
      <span className="sr-only">Checking your session…</span>
    </div>
  )
}

/**
 * Client-side route guard. It improves navigation only and is NOT a security
 * boundary: in live mode every protected resource is authorized by the
 * server, which rejects password-only, restricted and wrong-role sessions.
 */
export function ProtectedRoute({ allowedRoles }: { allowedRoles: readonly UserRole[] }) {
  const location = useLocation()
  const { user, status, expiresAt, restoreSession } = useAuthStore(
    useShallow((state) => ({
      user: state.user,
      status: state.status,
      expiresAt: state.expiresAt,
      restoreSession: state.restoreSession,
    }))
  )

  // Demo: expire the session as soon as its time is up, even while idle.
  useEffect(() => {
    if (expiresAt === null) return
    restoreSession()
    const timer = window.setTimeout(restoreSession, Math.max(0, expiresAt - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [expiresAt, restoreSession])

  if (status === "loading") return <SessionLoading />
  const stagePath = STAGE_PATHS[status]
  if (stagePath) return <Navigate to={stagePath} replace />
  if (status !== "authenticated" || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  if (!allowedRoles.includes(user.role)) {
    return <Navigate to="/access-denied" replace />
  }
  return <Outlet />
}

/** Sends signed-in users away from sign-in and recovery pages to their own portal. */
export function PublicOnlyRoute() {
  const location = useLocation()
  const status = useAuthStore((state) => state.status)
  const user = useAuthStore((state) => (state.status === "authenticated" ? state.user : null))

  if (status === "loading") return <SessionLoading />
  if (user) {
    const from = (location.state as LoginLocationState)?.from
    return <Navigate to={resolvePostLoginPath(user.role, from)} replace />
  }
  // A password-only session can only continue to authenticator enrollment.
  if (status === "enroll_two_factor") return <Navigate to="/setup-two-factor" replace />
  return <Outlet />
}

/** Renders an intermediate authentication step only while the user is at that stage. */
export function AuthStageRoute({ stage }: { stage: AuthStatus }) {
  const status = useAuthStore((state) => state.status)
  const user = useAuthStore((state) => (state.status === "authenticated" ? state.user : null))

  if (status === "loading") return <SessionLoading />
  if (status === stage) return <Outlet />
  if (user) return <Navigate to={resolvePostLoginPath(user.role, null)} replace />
  return <Navigate to={STAGE_PATHS[status] ?? "/login"} replace />
}
