/**
 * Shared authentication contracts. The demo service implements these today;
 * the Express API client will implement the same contract in the backend phase.
 */

export type UserRole = "administrator" | "bank_officer" | "collector" | "customer"

export type AccountStatus = "active" | "suspended" | "locked"

/** Public profile of a signed-in user. Never contains credentials. */
export interface AuthUser {
  id: string
  role: UserRole
  displayName: string
  username: string
  email: string
  status: AccountStatus
  /** Staff department, where applicable. */
  department?: string
  /** Collector or customer reference, where applicable. */
  reference?: string
}

export interface LoginCredentials {
  /** Username or email address. */
  identifier: string
  password: string
}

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
  | "resend_cooldown"
  | "recovery_not_started"
  | "service_unavailable"

export interface AuthError {
  code: AuthErrorCode
  message: string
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
  login(credentials: LoginCredentials): Promise<AuthResult<AuthUser>>
  logout(): Promise<void>
  requestPasswordReset(request: PasswordResetRequest): Promise<AuthResult<RecoveryStatus>>
  resendResetCode(): Promise<AuthResult<RecoveryStatus>>
  verifyResetCode(payload: VerifyResetCodePayload): Promise<AuthResult>
  resetPassword(payload: ResetPasswordPayload): Promise<AuthResult>
  getRecoveryStatus(): RecoveryStatus
  clearRecovery(): void
}
