import { demoAuthService } from "@/src/services/demo-auth.service"
import type { AuthService } from "@/src/types/auth.types"

/**
 * Demo authentication is on by default for this frontend-only phase. Build
 * with VITE_ENABLE_DEMO_AUTH=false to exclude it (the demo module and its
 * fixtures are then tree-shaken out of the bundle).
 */
export const DEMO_AUTH_ENABLED: boolean = import.meta.env.VITE_ENABLE_DEMO_AUTH !== "false"

const unavailable = {
  ok: false,
  error: {
    code: "service_unavailable",
    message: "Sign-in is not available yet. The authentication service has not been connected.",
  },
} as const

/**
 * Used when demo auth is disabled and no real API client exists yet. It never
 * falls back to demo credentials. Replaced by the Express API client later.
 */
const unconnectedAuthService: AuthService = {
  login: async () => unavailable,
  logout: async () => {},
  requestPasswordReset: async () => unavailable,
  resendResetCode: async () => unavailable,
  verifyResetCode: async () => unavailable,
  resetPassword: async () => unavailable,
  getRecoveryStatus: () => ({
    stage: "none",
    maskedEmail: null,
    codeExpiresAt: null,
    resendAvailableAt: null,
  }),
  clearRecovery: () => {},
}

/** The single auth entry point used by pages and the store. */
export const authService: AuthService = DEMO_AUTH_ENABLED ? demoAuthService : unconnectedAuthService
