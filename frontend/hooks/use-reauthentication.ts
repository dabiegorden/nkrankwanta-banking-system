import { useCallback } from "react"

import type { ApiError } from "@/src/services/api-client"

/**
 * Handles the server's step-up refusal (REAUTHENTICATION_REQUIRED) for
 * sensitive actions. The API client opens the authenticator-code dialog
 * (StepUpDialog), so callers only need to suppress their own error message.
 * `handleError` returns true when it dealt with the error.
 */
export function useReauthentication() {
  const handleError = useCallback((error: ApiError) => error.code === "REAUTHENTICATION_REQUIRED", [])
  return { handleError }
}
