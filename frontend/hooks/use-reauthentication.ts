import { useCallback, useState } from "react"
import { useLocation, useNavigate } from "react-router"

import type { ApiError } from "@/src/services/api-client"
import { useAuthStore } from "@/src/stores/authStore"

/**
 * Handles the server's step-up refusal (REAUTHENTICATION_REQUIRED) for
 * sensitive administrative actions. `handleError` returns true when it dealt
 * with the error; the caller shows any other error itself.
 */
export function useReauthentication() {
  const [required, setRequired] = useState(false)
  const signOut = useAuthStore((s) => s.signOut)
  const navigate = useNavigate()
  const { pathname } = useLocation()

  const handleError = useCallback((error: ApiError) => {
    if (error.code !== "REAUTHENTICATION_REQUIRED") return false
    setRequired(true)
    return true
  }, [])

  const reauthenticate = useCallback(async () => {
    await signOut()
    navigate("/login", { replace: true, state: { from: pathname } })
  }, [navigate, pathname, signOut])

  return { required, handleError, reauthenticate }
}
