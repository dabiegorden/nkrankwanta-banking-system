/**
 * LIVE AUTHENTICATION — Better Auth React client against the Express backend.
 *
 * The HttpOnly session cookie set by the server is the only credential. This
 * module never writes passwords, codes, TOTP secrets, backup codes or tokens
 * to browser storage; the in-progress recovery code is held in module memory
 * only until the reset completes or is abandoned.
 */
import { createAuthClient } from "better-auth/react";
import {
  emailOTPClient,
  twoFactorClient,
  usernameClient,
} from "better-auth/client/plugins";

import { isUserRole } from "@/lib/roles";
import { isValidEmail, normalizeIdentifier } from "@/lib/validation";
import { apiRequest, retryAfterSeconds } from "@/src/services/api-client";
import { API_BASE_URL } from "@/src/services/app-mode";
import type {
  AccountStatus,
  ActiveSession,
  AuthError,
  AuthErrorCode,
  AuthResult,
  AuthService,
  AuthUser,
  LoginOutcome,
  RecoveryStatus,
  SessionInfo,
  TwoFactorEnrollment,
} from "@/src/types/auth.types";

export const authClient = createAuthClient({
  baseURL: API_BASE_URL,
  basePath: "/api/auth",
  fetchOptions: { credentials: "include" },
  // No automatic redirect: the sign-in result is inspected explicitly.
  plugins: [usernameClient(), emailOTPClient(), twoFactorClient()],
});

/** Server code lifetime (10 minutes) and resend cooldown (60 seconds). */
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

type ClientError = {
  status: number;
  code?: string;
  message?: string;
  /** Express envelope: { ok: false, error: { code, message } } */
  error?: { code?: string; message?: string };
};
type ClientResponse<T> = { data: T | null; error: ClientError | null };
type FetchHooks = { onError: (context: { response: Response }) => void };

const GENERIC_CREDENTIALS = "Invalid Credentials.";

const MESSAGES: Partial<Record<AuthErrorCode, string>> = {
  account_inactive:
    "This account is not active. Contact the bank administrator.",
  invalid_code: "The code is incorrect. Check it and try again.",
  code_expired: "This code has expired. Request a new code.",
  too_many_attempts:
    "Too many incorrect attempts. Request a new code and try again.",
  challenge_expired:
    "Your verification step has expired. Sign in again to continue.",
  network_error:
    "The bank server could not be reached. Check your connection and try again.",
  service_unavailable:
    "The service is temporarily unavailable. Please try again later.",
};

function toAuthError(error: ClientError, retryAfter?: number): AuthError {
  const code = error.code ?? error.error?.code ?? "";
  const fail = (
    c: AuthErrorCode,
    message = MESSAGES[c] ?? "Something went wrong. Please try again.",
  ): AuthError => ({
    code: c,
    message,
    retryAfter,
  });
  if (error.status === 429 || code === "RATE_LIMITED") {
    const wait = retryAfter ? ` (about ${Math.ceil(retryAfter / 60)} min)` : "";
    return fail(
      "rate_limited",
      `Too many attempts. Please wait${wait} before trying again.`,
    );
  }
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "INVALID_USERNAME_OR_PASSWORD":
      return fail("invalid_credentials", GENERIC_CREDENTIALS);
    case "INVALID_PASSWORD":
      return fail(
        "invalid_credentials",
        "The password you entered is incorrect.",
      );
    case "ACCOUNT_INACTIVE":
      return fail("account_inactive");
    case "INVALID_OTP":
    case "INVALID_CODE":
      return fail("invalid_code");
    case "INVALID_BACKUP_CODE":
      return fail(
        "invalid_code",
        "That backup code is not valid or has already been used.",
      );
    case "OTP_EXPIRED":
    case "OTP_HAS_EXPIRED":
      return fail("code_expired");
    case "TOO_MANY_ATTEMPTS":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return fail("too_many_attempts");
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return fail(
        "too_many_attempts",
        "Too many failed verification attempts. Wait a while, then sign in again.",
      );
    case "INVALID_TWO_FACTOR_COOKIE":
      return fail("challenge_expired");
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG":
      return fail(
        "validation_error",
        "Use a password of 12 to 128 characters.",
      );
    case "INVALID_ORIGIN":
    case "MISSING_OR_NULL_ORIGIN":
      return fail(
        "service_unavailable",
        "This request was refused by the server's origin protection.",
      );
    case "TWO_FACTOR_ENROLLMENT_REQUIRED":
      return fail(
        "unauthenticated",
        "Set up two-factor authentication before continuing.",
      );
  }
  if (error.status === 401)
    return fail("unauthenticated", "Your session has ended. Sign in again.");
  if (error.status === 0 || error.status >= 500)
    return fail(error.status === 0 ? "network_error" : "service_unavailable");
  return fail(
    "validation_error",
    error.message ??
      error.error?.message ??
      "The request could not be completed.",
  );
}

/** Runs a Better Auth client call, capturing Retry-After and network failures. */
async function call<T>(
  invoke: (hooks: FetchHooks) => Promise<unknown>,
): Promise<AuthResult<T>> {
  let retryAfter: number | undefined;
  try {
    const result = (await invoke({
      onError: ({ response }) => {
        retryAfter = retryAfterSeconds(response);
      },
    })) as ClientResponse<T>;
    if (result.error)
      return { ok: false, error: toAuthError(result.error, retryAfter) };
    return { ok: true, data: result.data as T };
  } catch {
    return { ok: false, error: toAuthError({ status: 0 }) };
  }
}

type MePayload = {
  user: {
    id: string;
    name: string;
    username: string | null;
    email: string;
    role: string;
    status: AccountStatus;
    phoneNumber: string | null;
  };
  security: {
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    fullAccess: boolean;
    nextStep: SessionInfo["nextStep"];
  };
  session: { expiresAt: string | null; createdAt: string | null };
};

function toSessionInfo(me: MePayload): SessionInfo | null {
  if (!isUserRole(me.user.role)) return null;
  const user: AuthUser = {
    id: me.user.id,
    role: me.user.role,
    displayName: me.user.name,
    username: me.user.username ?? "",
    email: me.user.email,
    status: me.user.status,
    emailVerified: me.security.emailVerified,
    twoFactorEnabled: me.security.twoFactorEnabled,
    phoneNumber: me.user.phoneNumber,
  };
  return {
    user,
    nextStep: me.security.nextStep,
    fullAccess: me.security.fullAccess,
    expiresAt: me.session.expiresAt,
    createdAt: me.session.createdAt,
  };
}

async function fetchSession(): Promise<AuthResult<SessionInfo | null>> {
  const result = await apiRequest<MePayload>("/me");
  if (result.ok) {
    const info = toSessionInfo(result.data);
    return info
      ? { ok: true, data: info }
      : {
          ok: false,
          error: {
            code: "service_unavailable",
            message: "Unknown account role.",
          },
        };
  }
  if (result.error.status === 401) return { ok: true, data: null };
  if (result.error.code === "ACCOUNT_INACTIVE")
    return {
      ok: false,
      error: { code: "account_inactive", message: result.error.message },
    };
  return {
    ok: false,
    error: {
      code: result.error.status === 0 ? "network_error" : "service_unavailable",
      message: result.error.message,
    },
  };
}

// --- password recovery (module memory only) ------------------------------

type RecoveryFlow = {
  email: string;
  stage: Exclude<RecoveryStatus["stage"], "none">;
  codeExpiresAt: number;
  resendAvailableAt: number;
  /** Held only between the code check and the reset call, which re-validates it. */
  code: string | null;
};

let recovery: RecoveryFlow | null = null;

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}${"•".repeat(Math.max(local.length - 1, 3))}@${domain}`;
}

function recoveryStatus(): RecoveryStatus {
  if (!recovery)
    return {
      stage: "none",
      maskedEmail: null,
      codeExpiresAt: null,
      resendAvailableAt: null,
    };
  return {
    stage: recovery.stage,
    maskedEmail: maskEmail(recovery.email),
    codeExpiresAt: recovery.codeExpiresAt,
    resendAvailableAt: recovery.resendAvailableAt,
  };
}

function startRecovery(email: string) {
  const now = Date.now();
  recovery = {
    email,
    stage: "code_sent",
    codeExpiresAt: now + CODE_TTL_MS,
    resendAvailableAt: now + RESEND_COOLDOWN_MS,
    code: null,
  };
}

const notStarted: AuthResult<never> = {
  ok: false,
  error: {
    code: "recovery_not_started",
    message: "Start password recovery again to request a new code.",
  },
};

export const httpAuthService: AuthService = {
  async login({ identifier, password, remember = false }) {
    const key = normalizeIdentifier(identifier);
    const byEmail = isValidEmail(key);
    let verifyEmail = false;
    const result = await call<{ twoFactorRedirect?: boolean }>((hooks) => {
      const options = {
        ...hooks,
        onError: (context: { response: Response; error?: ClientError }) => {
          hooks.onError(context);
          if (context.error?.code === "EMAIL_NOT_VERIFIED") verifyEmail = true;
        },
      };
      return byEmail
        ? authClient.signIn.email(
            { email: key, password, rememberMe: remember },
            options,
          )
        : authClient.signIn.username(
            { username: key, password, rememberMe: remember },
            options,
          );
    });

    if (!result.ok) {
      // Only reached with a correct password; the server has emailed a code.
      if (verifyEmail && byEmail)
        return { ok: true, data: { next: "verify_email", email: key } };
      if (verifyEmail) {
        return {
          ok: false,
          error: {
            code: "validation_error",
            message:
              "Verify your email address first: sign in with your email address to receive a verification code.",
          },
        };
      }
      return result;
    }
    if (result.data?.twoFactorRedirect)
      return { ok: true, data: { next: "two_factor_challenge" } };

    // Password-only session: allowed solely for first-time authenticator enrollment.
    const session = await fetchSession();
    if (!session.ok) return session;
    if (!session.data)
      return {
        ok: false,
        error: {
          code: "service_unavailable",
          message: MESSAGES.service_unavailable!,
        },
      };
    const outcome: LoginOutcome = session.data.fullAccess
      ? { next: "authenticated", user: session.data.user }
      : { next: "enroll_two_factor", user: session.data.user };
    return { ok: true, data: outcome };
  },

  getSession: fetchSession,

  async logout() {
    const result = await call<unknown>((hooks) =>
      authClient.signOut({ fetchOptions: hooks }),
    );
    return result.ok
      ? { ok: true, data: undefined }
      : { ok: false, error: result.error };
  },

  async requestPasswordReset({ email }) {
    if (!isValidEmail(email))
      return {
        ok: false,
        error: {
          code: "validation_error",
          message: "Enter a valid email address.",
        },
      };
    const normalized = normalizeIdentifier(email);
    const result = await call<unknown>((hooks) =>
      authClient.emailOtp.requestPasswordReset({ email: normalized }, hooks),
    );
    if (!result.ok) return result;
    startRecovery(normalized);
    return { ok: true, data: recoveryStatus() };
  },

  async resendResetCode() {
    if (!recovery || recovery.stage !== "code_sent") return notStarted;
    if (Date.now() < recovery.resendAvailableAt) {
      return {
        ok: false,
        error: {
          code: "resend_cooldown",
          message: "Please wait before requesting another code.",
        },
      };
    }
    const email = recovery.email;
    const result = await call<unknown>((hooks) =>
      authClient.emailOtp.requestPasswordReset({ email }, hooks),
    );
    if (!result.ok) return result;
    startRecovery(email);
    return { ok: true, data: recoveryStatus() };
  },

  async verifyResetCode({ code }) {
    if (!recovery || recovery.stage !== "code_sent") return notStarted;
    const flow = recovery;
    const result = await call<unknown>((hooks) =>
      authClient.emailOtp.checkVerificationOtp(
        { email: flow.email, otp: code, type: "forget-password" },
        hooks,
      ),
    );
    if (!result.ok) {
      // An unknown address yields USER_NOT_FOUND only for a correct code; report it as invalid.
      return result.error.code === "validation_error"
        ? {
            ok: false,
            error: { code: "invalid_code", message: MESSAGES.invalid_code! },
          }
        : result;
    }
    recovery = { ...flow, stage: "verified", code };
    return { ok: true, data: undefined };
  },

  async resetPassword({ newPassword, confirmPassword }) {
    if (!recovery || recovery.stage !== "verified" || !recovery.code)
      return notStarted;
    if (newPassword !== confirmPassword)
      return {
        ok: false,
        error: {
          code: "validation_error",
          message: "The passwords do not match.",
        },
      };
    const flow = recovery;
    // The server re-validates the code; the earlier check alone authorises nothing.
    const result = await call<unknown>((hooks) =>
      authClient.emailOtp.resetPassword(
        { email: flow.email, otp: flow.code!, password: newPassword },
        hooks,
      ),
    );
    if (!result.ok) return result;
    recovery = { ...flow, stage: "completed", code: null };
    return { ok: true, data: undefined };
  },

  getRecoveryStatus: recoveryStatus,

  clearRecovery() {
    recovery = null;
  },
};

// --- live-only account security operations --------------------------------

export const accountSecurity = {
  sendEmailVerificationCode: (email: string) =>
    call<unknown>((hooks) =>
      authClient.emailOtp.sendVerificationOtp(
        { email, type: "email-verification" },
        hooks,
      ),
    ),

  verifyEmail: (email: string, code: string) =>
    call<unknown>((hooks) =>
      authClient.emailOtp.verifyEmail({ email, otp: code }, hooks),
    ),

  startTwoFactorEnrollment: (password: string) =>
    call<TwoFactorEnrollment>((hooks) =>
      authClient.twoFactor.enable({ password }, hooks),
    ),

  /** Confirms enrollment or answers a sign-in challenge. Trusted devices are never used. */
  verifyTotp: (code: string) =>
    call<unknown>((hooks) =>
      authClient.twoFactor.verifyTotp({ code, trustDevice: false }, hooks),
    ),

  verifyBackupCode: (code: string) =>
    call<unknown>((hooks) =>
      authClient.twoFactor.verifyBackupCode(
        { code, trustDevice: false },
        hooks,
      ),
    ),

  changePassword: (currentPassword: string, newPassword: string) =>
    call<unknown>((hooks) =>
      authClient.changePassword(
        { currentPassword, newPassword, revokeOtherSessions: true },
        hooks,
      ),
    ),

  async listSessions(): Promise<AuthResult<ActiveSession[]>> {
    const [sessions, current] = await Promise.all([
      call<
        Array<{
          id: string;
          token: string;
          createdAt: string | Date;
          expiresAt: string | Date;
          userAgent?: string | null;
          ipAddress?: string | null;
        }>
      >((hooks) => authClient.listSessions({ fetchOptions: hooks })),
      call<{ session: { id: string } } | null>((hooks) =>
        authClient.getSession({ fetchOptions: hooks }),
      ),
    ]);
    if (!sessions.ok) return sessions;
    const currentId = current.ok ? current.data?.session.id : undefined;
    return {
      ok: true,
      data: (sessions.data ?? []).map((s) => ({
        id: s.id,
        token: s.token,
        createdAt: new Date(s.createdAt).toISOString(),
        expiresAt: new Date(s.expiresAt).toISOString(),
        userAgent: s.userAgent ?? null,
        ipAddress: s.ipAddress ?? null,
        current: s.id === currentId,
      })),
    };
  },

  revokeSession: (token: string) =>
    call<unknown>((hooks) => authClient.revokeSession({ token }, hooks)),

  revokeOtherSessions: () =>
    call<unknown>((hooks) =>
      authClient.revokeOtherSessions({ fetchOptions: hooks }),
    ),
};
