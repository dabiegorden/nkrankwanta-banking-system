import { APP_MODE, IS_DEMO } from "@/src/services/app-mode"
import { demoAuthService } from "@/src/services/demo-auth.service"
import { httpAuthService } from "@/src/services/http-auth.service"
import type { AuthService } from "@/src/types/auth.types"

/**
 * Demo authentication runs only in explicitly selected demo mode
 * (VITE_ENABLE_DEMO_AUTH=true with VITE_ENABLE_DEMO_DATA=true). Live mode
 * uses Better Auth over HTTP and never falls back to demo credentials.
 */
export const DEMO_AUTH_ENABLED: boolean = IS_DEMO

const unavailable = {
  ok: false,
  error: {
    code: "service_unavailable",
    message: "Sign-in is unavailable because the application is misconfigured. Contact the system administrator.",
  },
} as const

/** Used for an invalid mode configuration: every operation fails safely. */
const misconfiguredAuthService: AuthService = {
  login: async () => unavailable,
  getSession: async () => unavailable,
  logout: async () => unavailable,
  requestPasswordReset: async () => unavailable,
  resendResetCode: async () => unavailable,
  verifyResetCode: async () => unavailable,
  resetPassword: async () => unavailable,
  getRecoveryStatus: () => ({ stage: "none", maskedEmail: null, codeExpiresAt: null, resendAvailableAt: null }),
  clearRecovery: () => {},
}

/** The single auth entry point used by pages and the store. */
export const authService: AuthService = IS_DEMO
  ? demoAuthService
  : APP_MODE === "live"
    ? httpAuthService
    : misconfiguredAuthService
