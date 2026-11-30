/** Readable names for backend authentication security events. */
const EVENT_LABELS: Record<string, string> = {
  "login.password": "Password sign-in",
  "login.two_factor": "Two-factor sign-in challenge",
  "two_factor.enrollment_started": "Authenticator enrollment started",
  "two_factor.enrollment": "Authenticator enrollment",
  "two_factor.recovery_codes_regenerated": "Backup codes regenerated",
  "password.change": "Password changed",
  "password.reset": "Password reset completed",
  "password_recovery.request": "Password recovery requested",
  "password_recovery.verify": "Recovery code check",
  "password_recovery.delivery": "Recovery email delivery",
  "email.verify": "Email verification",
  "email.verification_delivery": "Verification email delivery",
  "session.sign_out": "Signed out",
  "session.revoke": "Own session revoked",
  "access.denied": "Access denied",
  "account.provisioned": "Account provisioned",
  "admin.bootstrap": "Administrator bootstrap",
  "admin.user_provision": "User provisioning",
  "admin.onboarding_email": "Onboarding email",
  "admin.user_update": "User details updated",
  "admin.user_status": "Account status change",
  "admin.sessions_revoke": "User sessions revoked by administrator",
  "rate_limit.account": "Per-account rate limit",
}

export function describeEvent(event: string): string {
  return EVENT_LABELS[event] ?? event
}

export const EVENT_CATEGORIES = [
  { value: "login", label: "Sign-in" },
  { value: "two_factor", label: "Two-factor" },
  { value: "password", label: "Password" },
  { value: "password_recovery", label: "Password recovery" },
  { value: "email", label: "Email verification" },
  { value: "session", label: "Sessions" },
  { value: "access", label: "Access denied" },
  { value: "account", label: "Provisioning" },
  { value: "admin", label: "Administration" },
]
