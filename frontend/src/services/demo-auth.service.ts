/**
 * FRONTEND DEMONSTRATION AUTHENTICATION — NOT PRODUCTION SECURITY.
 *
 * Simulates sign-in and password recovery entirely in browser memory so the
 * interface can be reviewed before the backend exists. The accounts, the
 * passwords and the verification code below are intentionally public,
 * fictional and must never be seeded into, or accepted by, the production
 * backend. Nothing here is sent anywhere and no email or SMS is delivered.
 */
import { meetsPasswordPolicy } from "@/lib/password-policy";
import { isValidEmail, normalizeIdentifier } from "@/lib/validation";
import type {
  AuthErrorCode,
  AuthResult,
  AuthService,
  AuthUser,
  RecoveryStatus,
  UserRole,
} from "@/src/types/auth.types";

export type DemoAccount = {
  role: UserRole;
  username: string;
  email: string;
  /** Public demo password. Never reuse outside this demonstration fixture. */
  password: string;
  profile: AuthUser;
};

/** The only place demo credentials are defined. All identities are fictional. */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    role: "administrator",
    username: "admin",
    email: "admin@example.com",
    password: "Admin@123",
    profile: {
      id: "demo-usr-admin",
      role: "administrator",
      displayName: "Demo Administrator",
      username: "admin",
      email: "admin@example.com",
      status: "active",
      department: "Administration",
    },
  },
  {
    role: "bank_officer",
    username: "officer",
    email: "officer@example.com",
    password: "Officer@123",
    profile: {
      id: "demo-usr-officer",
      role: "bank_officer",
      displayName: "Kwame Asare",
      username: "officer",
      email: "officer@example.com",
      status: "active",
      department: "Banking Operations",
    },
  },
  {
    role: "collector",
    username: "collector",
    email: "collector@example.com",
    password: "Collector@123",
    profile: {
      id: "demo-usr-collector",
      role: "collector",
      displayName: "Kofi Mensah",
      username: "collector",
      email: "collector@example.com",
      status: "active",
      reference: "DEMO-COL-001",
    },
  },
  {
    role: "customer",
    username: "customer",
    email: "customer@example.com",
    password: "Customer@123",
    profile: {
      id: "demo-usr-customer",
      role: "customer",
      displayName: "Ama Owusu",
      username: "customer",
      email: "customer@example.com",
      status: "active",
      reference: "DEMO-CUS-001",
    },
  },
];

/** Fixed demo verification code, shown openly in the demo UI. */
export const DEMO_VERIFICATION_CODE = "123456";
export const DEMO_CODE_TTL_MS = 2 * 60 * 1000;
export const DEMO_RESEND_COOLDOWN_MS = 30 * 1000;
const SIMULATED_LATENCY_MS = 650;

type RecoveryFlow = {
  /** Null when the email matched no account; the UI behaves identically. */
  accountId: string | null;
  email: string;
  stage: Exclude<RecoveryStatus["stage"], "none">;
  codeExpiresAt: number;
  resendAvailableAt: number;
};

/*
 * In-memory state only. A page reload discards both, restoring the original
 * demo passwords and cancelling any recovery in progress.
 */
const passwordOverrides = new Map<string, string>();
let recovery: RecoveryFlow | null = null;

const delay = () =>
  new Promise((resolve) => setTimeout(resolve, SIMULATED_LATENCY_MS));

function fail(
  code: AuthErrorCode,
  message: string,
): Extract<AuthResult<never>, { ok: false }> {
  return { ok: false, error: { code, message } };
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}${"•".repeat(Math.max(local.length - 1, 3))}@${domain}`;
}

function toStatus(flow: RecoveryFlow | null): RecoveryStatus {
  if (!flow) {
    return {
      stage: "none",
      maskedEmail: null,
      codeExpiresAt: null,
      resendAvailableAt: null,
    };
  }
  return {
    stage: flow.stage,
    maskedEmail: maskEmail(flow.email),
    codeExpiresAt: flow.codeExpiresAt,
    resendAvailableAt: flow.resendAvailableAt,
  };
}

function issueCode(accountId: string | null, email: string): RecoveryFlow {
  const now = Date.now();
  return {
    accountId,
    email,
    stage: "code_sent",
    codeExpiresAt: now + DEMO_CODE_TTL_MS,
    resendAvailableAt: now + DEMO_RESEND_COOLDOWN_MS,
  };
}

export const demoAuthService: AuthService = {
  async login({ identifier, password }) {
    await delay();
    const key = normalizeIdentifier(identifier);
    const account = DEMO_ACCOUNTS.find(
      (candidate) => candidate.username === key || candidate.email === key,
    );
    const expected =
      account &&
      (passwordOverrides.get(account.profile.id) ?? account.password);

    // One generic message for unknown accounts and wrong passwords.
    if (!account || password !== expected) {
      return fail("invalid_credentials", "Invalid Credentials.");
    }
    if (account.profile.status !== "active") {
      return fail(
        "account_inactive",
        "This account is not active. Contact an administrator.",
      );
    }
    return {
      ok: true,
      data: { next: "authenticated", user: { ...account.profile } },
    };
  },

  // The demo has no server session; the store restores its own browser copy.
  async getSession() {
    return { ok: true, data: null };
  },

  async logout() {
    await delay();
    return { ok: true, data: undefined };
  },

  async requestPasswordReset({ email }) {
    await delay();
    if (!isValidEmail(email)) {
      return fail("validation_error", "Enter a valid email address.");
    }
    const normalized = normalizeIdentifier(email);
    const account = DEMO_ACCOUNTS.find(
      (candidate) => candidate.email === normalized,
    );
    // Same response whether or not the address is registered.
    recovery = issueCode(account?.profile.id ?? null, normalized);
    return { ok: true, data: toStatus(recovery) };
  },

  async resendResetCode() {
    await delay();
    if (!recovery || recovery.stage !== "code_sent") {
      return fail(
        "recovery_not_started",
        "Start password recovery again to request a new code.",
      );
    }
    if (Date.now() < recovery.resendAvailableAt) {
      return fail(
        "resend_cooldown",
        "Please wait before requesting another code.",
      );
    }
    recovery = issueCode(recovery.accountId, recovery.email);
    return { ok: true, data: toStatus(recovery) };
  },

  async verifyResetCode({ code }) {
    await delay();
    if (!recovery || recovery.stage !== "code_sent") {
      return fail(
        "recovery_not_started",
        "Start password recovery again to request a new code.",
      );
    }
    if (Date.now() > recovery.codeExpiresAt) {
      return fail(
        "code_expired",
        "This verification code has expired. Request a new code.",
      );
    }
    if (!recovery.accountId || code !== DEMO_VERIFICATION_CODE) {
      return fail(
        "invalid_code",
        "The verification code is incorrect. Check it and try again.",
      );
    }
    recovery = { ...recovery, stage: "verified" };
    return { ok: true, data: undefined };
  },

  async resetPassword({ newPassword, confirmPassword }) {
    await delay();
    if (!recovery || recovery.stage !== "verified" || !recovery.accountId) {
      return fail(
        "recovery_not_started",
        "Your recovery session is no longer valid. Start again.",
      );
    }
    if (!meetsPasswordPolicy(newPassword)) {
      return fail(
        "validation_error",
        "The new password does not meet all requirements.",
      );
    }
    if (newPassword !== confirmPassword) {
      return fail("validation_error", "The passwords do not match.");
    }
    passwordOverrides.set(recovery.accountId, newPassword);
    // The flow is spent: it cannot be used to reset the password again.
    recovery = { ...recovery, stage: "completed" };
    return { ok: true, data: undefined };
  },

  getRecoveryStatus() {
    return toStatus(recovery);
  },

  clearRecovery() {
    recovery = null;
  },
};
