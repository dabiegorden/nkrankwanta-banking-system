import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { twoFactor } from "better-auth/plugins/two-factor";
import { username } from "better-auth/plugins/username";
import { eq } from "drizzle-orm";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import * as schema from "../models/auth.schema.js";
import { CLIENT_IP_HEADER, recordAuthEvent } from "../services/audit.service.js";
import { sendTemplatedEmail } from "../services/email.service.js";
import { notifySecurityEvent } from "../services/security-alert.service.js";
import { assertDeviceAllowed, DEVICE_COOKIE, deviceCookieOptions, readDeviceKey, registerSessionDevice } from "../services/device.service.js";
import { consumeAccountQuota } from "../middleware/rate-limit.js";

const OTP_EXPIRES_IN_SECONDS = 10 * 60;
const MINUTE = 60;

/**
 * Native endpoints that are intentionally unavailable: public registration,
 * passwordless/alternative sign-in, link-based flows replaced by email OTP,
 * 2FA disable/OTP factors (TOTP is mandatory), and self-service profile,
 * username and email changes (administrative provisioning only in Phase 8A).
 */
const DISABLED_PATHS = [
  "/sign-up/email",
  "/sign-in/social",
  "/sign-in/email-otp",
  "/forget-password/email-otp",
  "/request-password-reset",
  "/reset-password",
  "/send-verification-email",
  "/verify-email",
  "/change-email",
  "/update-user",
  "/delete-user",
  "/is-username-available",
  "/link-social",
  "/unlink-account",
  "/get-access-token",
  "/refresh-token",
  "/two-factor/disable",
  "/two-factor/send-otp",
  "/two-factor/verify-otp",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];

/** Native endpoints that require a fully authenticated (2FA-complete, active) session. */
const FULL_AUTH_PATHS = new Set([
  "/change-password",
  "/list-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/list-accounts",
  "/account-info",
  "/two-factor/generate-backup-codes",
]);

const SIGN_IN_PATHS = new Set(["/sign-in/email", "/sign-in/username"]);
const TWO_FACTOR_VERIFY_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code"]);
const SESSION_REVOKE_PATHS = new Set(["/revoke-session", "/revoke-sessions", "/revoke-other-sessions"]);

const forbidden = (code, message) => new APIError("FORBIDDEN", { code, message });

const errorCode = (returned) => returned?.body?.code ?? returned?.status ?? "ERROR";

async function assertActiveUser(userId) {
  const [row] = await db
    .select({ status: schema.user.status })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);
  if (!row || row.status !== "active") {
    throw forbidden("ACCOUNT_INACTIVE", "This account is not active. Contact the bank administrator.");
  }
}

/**
 * Determines whether a 2FA verification request is a sign-in challenge (no
 * session, signed two-factor challenge cookie) or first-time enrollment.
 */
async function isSignInChallenge(ctx) {
  const challenge = await ctx.getSignedCookie(ctx.context.createAuthCookie("two_factor").name, ctx.context.secret);
  const session = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
  return Boolean(challenge) && !session;
}

/** Per-account (email-keyed) quotas for emailed codes, across all client IPs. */
const ACCOUNT_QUOTA_PATHS = {
  "/email-otp/request-password-reset": ["password-reset"],
  "/email-otp/send-verification-otp": ["email-verification-cooldown", "email-verification"],
};

async function enforceAccountQuota(ctx) {
  const kinds = ACCOUNT_QUOTA_PATHS[ctx.path];
  const email = ctx.body?.email;
  if (!kinds || typeof email !== "string") return;
  for (const kind of kinds) {
    const { allowed, retryAfterSeconds } = await consumeAccountQuota(kind, email);
    if (!allowed) {
      await recordAuthEvent({ event: "rate_limit.account", outcome: "denied", headers: ctx.headers, metadata: { path: ctx.path, quota: kind } });
      ctx.setHeader("Retry-After", String(retryAfterSeconds));
      throw new APIError("TOO_MANY_REQUESTS", { code: "RATE_LIMITED", message: "Too many code requests for this address. Please wait before trying again." });
    }
  }
}

const beforeHook = createAuthMiddleware(async (ctx) => {
  const path = ctx.path;

  await enforceAccountQuota(ctx);

  // Email OTP may only be requested for email verification; sign-in and
  // email-change OTPs would bypass the password + TOTP requirement.
  if (path === "/email-otp/send-verification-otp" && ctx.body?.type !== "email-verification") {
    throw new APIError("BAD_REQUEST", { code: "OTP_TYPE_NOT_ALLOWED", message: "This verification type is not available." });
  }

  // Trusted-device skipping is disabled: every sign-in requires a second factor.
  if (TWO_FACTOR_VERIFY_PATHS.has(path) && ctx.body?.trustDevice) {
    return { context: { body: { ...ctx.body, trustDevice: false } } };
  }

  if (path === "/sign-out") {
    const session = await getSessionFromCtx(ctx).catch(() => null);
    if (session) {
      await recordAuthEvent({ event: "session.sign_out", outcome: "success", actorUserId: session.user.id, headers: ctx.headers });
    }
    return;
  }

  if (FULL_AUTH_PATHS.has(path)) {
    const session = await getSessionFromCtx(ctx).catch(() => null);
    if (session) {
      if (session.user.status !== "active") {
        await recordAuthEvent({ event: "access.denied", outcome: "denied", actorUserId: session.user.id, headers: ctx.headers, metadata: { path, reason: "ACCOUNT_INACTIVE" } });
        throw forbidden("ACCOUNT_INACTIVE", "This account is not active. Contact the bank administrator.");
      }
      if (session.user.twoFactorEnabled !== true) {
        await recordAuthEvent({ event: "access.denied", outcome: "denied", actorUserId: session.user.id, headers: ctx.headers, metadata: { path, reason: "TWO_FACTOR_ENROLLMENT_REQUIRED" } });
        throw forbidden("TWO_FACTOR_ENROLLMENT_REQUIRED", "Set up two-factor authentication before continuing.");
      }
    }
    // Changing a password always signs out every other session.
    if (path === "/change-password") {
      return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
    }
  }
});

const afterHook = createAuthMiddleware(async (ctx) => {
  const path = ctx.path;
  const returned = ctx.context.returned;
  const failed = isAPIError(returned);
  const headers = ctx.headers;

  // Persist the device cookie (issued by ensureDeviceKey) on sign-in responses.
  if ((SIGN_IN_PATHS.has(path) || TWO_FACTOR_VERIFY_PATHS.has(path)) && !failed) {
    const deviceKey = readDeviceKey(headers);
    if (deviceKey) ctx.setCookie(DEVICE_COOKIE, deviceKey, deviceCookieOptions());
  }

  if (SIGN_IN_PATHS.has(path)) {
    const method = path === "/sign-in/email" ? "email" : "username";
    if (failed) {
      await recordAuthEvent({ event: "login.password", outcome: "failure", headers, metadata: { method, reason: errorCode(returned) } });
    } else if (returned?.twoFactorRedirect) {
      await recordAuthEvent({ event: "login.password", outcome: "success", headers, metadata: { method, next: "two_factor_challenge" } });
    } else if (ctx.context.newSession) {
      await recordAuthEvent({ event: "login.password", outcome: "success", actorUserId: ctx.context.newSession.user.id, headers, metadata: { method, next: "two_factor_enrollment" } });
    }
    return;
  }

  if (TWO_FACTOR_VERIFY_PATHS.has(path)) {
    const method = path.endsWith("backup-code") ? "backup_code" : "totp";
    const challenge = await isSignInChallenge(ctx);
    if (failed) {
      await recordAuthEvent({ event: challenge ? "login.two_factor" : "two_factor.enrollment", outcome: "failure", headers, metadata: { method, reason: errorCode(returned) } });
      return;
    }
    const newSession = ctx.context.newSession;
    if (!newSession) return;
    if (challenge) {
      // Sign-in alerts are sent only for new devices (see device.service.js).
      await recordAuthEvent({ event: "login.two_factor", outcome: "success", actorUserId: newSession.user.id, headers, metadata: { method } });
    } else {
      await recordAuthEvent({ event: "two_factor.enrollment", outcome: "success", actorUserId: newSession.user.id, headers, metadata: { method } });
      void notifySecurityEvent(newSession.user, "twoFactorEnabled", { dedupeKey: newSession.user.id, headers });
    }
    return;
  }

  const sessionUser = ctx.context.session?.user;

  if (path === "/two-factor/enable") {
    await recordAuthEvent({ event: "two_factor.enrollment_started", outcome: failed ? "failure" : "success", actorUserId: sessionUser?.id, headers, metadata: failed ? { reason: errorCode(returned) } : undefined });
    return;
  }

  if (path === "/two-factor/generate-backup-codes") {
    await recordAuthEvent({ event: "two_factor.recovery_codes_regenerated", outcome: failed ? "failure" : "success", actorUserId: sessionUser?.id, headers });
    if (!failed && sessionUser) {
      void notifySecurityEvent(sessionUser, "securityChange", {
        dedupeKey: `${sessionUser.id}/${Date.now()}`,
        headers,
        description: "New two-factor backup codes were generated for your account. Any previous backup codes no longer work.",
      });
    }
    return;
  }

  if (path === "/change-password") {
    await recordAuthEvent({ event: "password.change", outcome: failed ? "failure" : "success", actorUserId: sessionUser?.id, headers, metadata: failed ? { reason: errorCode(returned) } : undefined });
    if (!failed && sessionUser) {
      void notifySecurityEvent(sessionUser, "passwordChanged", { dedupeKey: `${sessionUser.id}/${Date.now()}`, headers });
    }
    return;
  }

  if (SESSION_REVOKE_PATHS.has(path)) {
    await recordAuthEvent({ event: "session.revoke", outcome: failed ? "failure" : "success", actorUserId: sessionUser?.id, headers, metadata: { scope: path.slice(1) } });
    return;
  }

  if (path === "/email-otp/request-password-reset") {
    await recordAuthEvent({ event: "password_recovery.request", outcome: failed ? "failure" : "accepted", headers, metadata: failed ? { reason: errorCode(returned) } : undefined });
    return;
  }

  if ((path === "/email-otp/check-verification-otp" || path === "/email-otp/reset-password") && failed) {
    await recordAuthEvent({ event: "password_recovery.verify", outcome: "failure", headers, metadata: { step: path.split("/").pop(), reason: errorCode(returned) } });
    return;
  }

  if (path === "/email-otp/verify-email") {
    await recordAuthEvent({ event: "email.verify", outcome: failed ? "failure" : "success", headers, metadata: failed ? { reason: errorCode(returned) } : undefined });
  }
});

async function sendVerificationOTP({ email, otp, type }, ctx) {
  const expiresInMinutes = OTP_EXPIRES_IN_SECONDS / 60;
  if (type === "email-verification") {
    const result = await sendTemplatedEmail({ to: email, template: "emailVerification", data: { code: otp, expiresInMinutes } });
    if (result.status === "failed") {
      await recordAuthEvent({ event: "email.verification_delivery", outcome: "failure", headers: ctx?.headers, metadata: { reason: result.reason, path: ctx?.path } });
      // During sign-in the caller has already proved the password, so the
      // failure is reported truthfully. The public resend endpoint stays
      // generic (it answers identically for unknown addresses).
      if (ctx?.path !== "/email-otp/send-verification-otp") {
        throw new APIError("SERVICE_UNAVAILABLE", { code: "EMAIL_DELIVERY_FAILED", message: "The verification email could not be sent. Please try again later." });
      }
    }
    return;
  }
  if (type === "forget-password") {
    const result = await sendTemplatedEmail({ to: email, template: "passwordRecovery", data: { code: otp, expiresInMinutes } });
    // The response stays generic so account existence is not disclosed; the
    // delivery failure is recorded truthfully for administrators.
    if (result.status === "failed") {
      await recordAuthEvent({ event: "password_recovery.delivery", outcome: "failure", headers: ctx?.headers, metadata: { reason: result.reason } });
    }
  }
}

export const auth = betterAuth({
  appName: config.appName,
  baseURL: config.auth.baseURL,
  basePath: "/api/auth",
  secret: config.auth.secret,
  trustedOrigins: config.allowedOrigins,
  database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
  telemetry: { enabled: false },
  disabledPaths: DISABLED_PATHS,

  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    requireEmailVerification: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({ user }, request) => {
      await recordAuthEvent({ event: "password.reset", outcome: "success", actorUserId: user.id, headers: request?.headers });
      void notifySecurityEvent(user, "passwordResetCompleted", { dedupeKey: `${user.id}/${Date.now()}`, headers: request?.headers });
    },
  },

  emailVerification: {
    sendOnSignIn: true,
    autoSignInAfterVerification: false,
    expiresIn: OTP_EXPIRES_IN_SECONDS,
  },

  user: {
    additionalFields: {
      role: { type: "string", required: true, defaultValue: "customer", input: false },
      status: { type: "string", required: true, defaultValue: "active", input: false },
      phoneNumber: { type: "string", required: false, input: false },
      phoneNumberVerified: { type: "boolean", required: true, defaultValue: false, input: false },
    },
  },

  account: { accountLinking: { enabled: false } },

  session: {
    expiresIn: config.auth.sessionExpiresIn,
    updateAge: config.auth.sessionUpdateAge,
    // Always read the session from the database so suspensions and
    // revocations take effect on the next request.
    cookieCache: { enabled: false },
  },

  rateLimit: {
    enabled: true,
    storage: config.isTest ? "memory" : "database",
    window: MINUTE,
    max: 100,
    // Per-IP, per-path backstops. Failure-only and challenge-scoped limits are
    // enforced by Express (middleware/rate-limit.js) and the 2FA plugin.
    customRules: {
      "/sign-in/*": { window: 15 * MINUTE, max: 20 },
      "/two-factor/*": { window: 15 * MINUTE, max: 30 },
      "/email-otp/request-password-reset": { window: 15 * MINUTE, max: 3 },
      "/email-otp/send-verification-otp": { window: MINUTE, max: 1 },
      "/email-otp/check-verification-otp": { window: 15 * MINUTE, max: 10 },
      "/email-otp/verify-email": { window: 15 * MINUTE, max: 10 },
      "/email-otp/reset-password": { window: 15 * MINUTE, max: 10 },
      "/change-password": { window: 15 * MINUTE, max: 5 },
    },
  },

  advanced: {
    cookiePrefix: "nkb",
    useSecureCookies: config.isProduction,
    defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: config.isProduction },
    // Express overwrites this header with req.ip on every request, so a
    // client-supplied X-Forwarded-For cannot spoof the rate-limit key.
    ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
  },

  databaseHooks: {
    session: {
      create: {
        // Suspended, inactive and archived accounts never receive a session,
        // including after a successful 2FA challenge.
        before: async (session, ctx) => {
          await assertActiveUser(session.userId);
          if ((await assertDeviceAllowed(session.userId, ctx?.headers)) === "blocked") {
            throw forbidden("DEVICE_BLOCKED", "This device has been blocked for your account. Contact the bank administrator.");
          }
        },
        // Records the sign-in device; alerts only when a new device appears.
        after: async (session, ctx) => {
          await registerSessionDevice(session, ctx?.headers);
        },
      },
    },
  },

  hooks: { before: beforeHook, after: afterHook },

  plugins: [
    username({ minUsernameLength: 3, maxUsernameLength: 30 }),
    emailOTP({
      otpLength: 6,
      expiresIn: OTP_EXPIRES_IN_SECONDS,
      allowedAttempts: 5,
      storeOTP: "hashed",
      disableSignUp: true,
      overrideDefaultEmailVerification: true,
      sendVerificationOTP,
    }),
    twoFactor({
      issuer: "Nkrankwanta Community Bank",
      skipVerificationOnEnable: false,
      twoFactorCookieMaxAge: 10 * MINUTE,
      totpOptions: { digits: 6, period: 30 },
      backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: "encrypted" },
    }),
  ],
});
