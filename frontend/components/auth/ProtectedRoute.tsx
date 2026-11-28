import { useEffect } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { useShallow } from "zustand/react/shallow"

import { resolvePostLoginPath } from "@/lib/roles"
import { useAuthStore } from "@/src/stores/authStore"
import type { UserRole } from "@/src/types/auth.types"

type LoginLocationState = { from?: unknown } | null

/**
 * Client-side route guard for the demo. It improves navigation only and is NOT
 * a security boundary: every protected resource must be authorized by the
 * server once the backend exists.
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

  // Expire the session as soon as its time is up, even while the page is idle.
  useEffect(() => {
    if (expiresAt === null) return
    restoreSession()
    const timer = window.setTimeout(restoreSession, Math.max(0, expiresAt - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [expiresAt, restoreSession])

  if (status === "expired") {
    return <Navigate to="/session-expired" replace />
  }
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
  const user = useAuthStore((state) => (state.status === "authenticated" ? state.user : null))

  if (user) {
    const from = (location.state as LoginLocationState)?.from
    return <Navigate to={resolvePostLoginPath(user.role, from)} replace />
  }
  return <Outlet />
}
