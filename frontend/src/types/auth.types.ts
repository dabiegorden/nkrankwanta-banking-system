/**
 * Shared authentication contracts, implemented by the demo service (browser
 * only) and the live Better Auth HTTP service. The server is always the
 * authority for identity, role and status in live mode.
 */

export type UserRole = "administrator" | "bank_officer" | "collector" | "customer"

/** Matches the backend account statuses (src/libs/access.js). */
export type AccountStatus = "active" | "inactive" | "suspended" | "archived"

/** Public profile of a signed-in user. Never contains credentials. */
export interface AuthUser {
  id: string
  role: UserRole
  displayName: string
  username: string
  email: string
  status: AccountStatus
  /** Live mode: verification and 2FA state reported by the server. */
  emailVerified?: boolean
  twoFactorEnabled?: boolean
  /** Masked phone number, when the server has one. */
  phoneNumber?: string | null
  /** Staff department, where applicable (demo). */
  department?: string
  /** Collector or customer reference, where applicable (demo). */
  reference?: string
}

/**
 * Where the user is in the authentication journey. Only "authenticated"
 * grants access to a portal.
 */
export type AuthStage =
  | "loading"
  | "anonymous"
  | "verify_email"
  | "enroll_two_factor"
  | "two_factor_challenge"
  | "authenticated"
  | "expired"
  | "restricted"

export interface SessionInfo {
  user: AuthUser
  /** Next required step reported by the server, or null when fully authenticated. */
  nextStep: "verify_email" | "enroll_two_factor" | null
  fullAccess: boolean
  expiresAt: string | null
  createdAt: string | null
}

export interface LoginCredentials {
  /** Username or email address. */
  identifier: string
  password: string
  /** Live: keep the session after the browser closes (up to 7 days of use). */
  remember?: boolean
}

/** What a password sign-in leads to. Only "authenticated" is a full session. */
export type LoginOutcome =
  | { next: "authenticated"; user: AuthUser }
  | { next: "enroll_two_factor"; user: AuthUser }
  | { next: "two_factor_challenge" }
  | { next: "verify_email"; email: string }

export interface PasswordResetRequest {
  email: string
}

export interface VerifyResetCodePayload {
  code: string
}

export interface ResetPasswordPayload {
  newPassword: string
  confirmPassword: string
}

export type AuthErrorCode =
  | "invalid_credentials"
  | "account_inactive"
  | "validation_error"
  | "invalid_code"
  | "code_expired"
  | "too_many_attempts"
  | "resend_cooldown"
  | "recovery_not_started"
  | "rate_limited"
  | "challenge_expired"
  | "reauthentication_required"
  | "unauthenticated"
  | "network_error"
  | "service_unavailable"

export interface AuthError {
  code: AuthErrorCode
  message: string
  /** Seconds until a rate limit resets, when the server says. */
  retryAfter?: number
}

/** Consistent success/error envelope for every auth operation. */
export type AuthResult<T = void> = { ok: true; data: T } | { ok: false; error: AuthError }

export type RecoveryStage = "none" | "code_sent" | "verified" | "completed"

/** Non-sensitive view of the password-recovery flow. Never includes the code. */
export interface RecoveryStatus {
  stage: RecoveryStage
  maskedEmail: string | null
  codeExpiresAt: number | null
  resendAvailableAt: number | null
}

export interface AuthService {
  login(credentials: LoginCredentials): Promise<AuthResult<LoginOutcome>>
  /** Live: the server session (null when signed out). Demo: always null. */
  getSession(): Promise<AuthResult<SessionInfo | null>>
  /** Resolves ok only when the server confirmed the sign-out. */
  logout(): Promise<AuthResult>
  requestPasswordReset(request: PasswordResetRequest): Promise<AuthResult<RecoveryStatus>>
  resendResetCode(): Promise<AuthResult<RecoveryStatus>>
  verifyResetCode(payload: VerifyResetCodePayload): Promise<AuthResult>
  resetPassword(payload: ResetPasswordPayload): Promise<AuthResult>
  getRecoveryStatus(): RecoveryStatus
  clearRecovery(): void
}

/** Live-only account security operations (Better Auth native endpoints). */
export interface TwoFactorEnrollment {
  totpURI: string
  backupCodes: string[]
}

export interface ActiveSession {
  id: string
  /** Opaque handle used only to revoke the session; never stored. */
  token: string
  createdAt: string
  expiresAt: string
  userAgent: string | null
  ipAddress: string | null
  current: boolean
}
