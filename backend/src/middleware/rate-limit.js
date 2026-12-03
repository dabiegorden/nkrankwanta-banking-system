import { createHash, createHmac, randomUUID } from "node:crypto";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { sql } from "drizzle-orm";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { sendError } from "../libs/api-response.js";

/**
 * Express-level limits complement Better Auth's own per-path limiter and the
 * 2FA plugin's per-challenge attempt cap (5). Keys come from req.ip, which
 * only honours X-Forwarded-For when TRUST_PROXY is configured.
 *
 * The default store is in-memory: counters reset on restart and are not
 * shared between instances. Use a shared store before horizontal scaling.
 * Per-account limits (below) are database-backed and therefore already
 * shared across processes and client IP addresses.
 */
const FIFTEEN_MINUTES = 15 * 60 * 1000;

const limiter = (options) =>
  rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res, _next, opts) =>
      sendError(res, opts.statusCode, "RATE_LIMITED", "Too many requests. Please wait before trying again."),
    ...options,
  });

/** General API ceiling: 200 requests / 15 minutes / IP. */
export const apiLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 200 });

/** Failed password sign-ins: 5 / 15 minutes / IP (successes are not counted). */
const signInLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 5, skipSuccessfulRequests: true });

/** Recovery requests: 3 / 15 minutes / IP. */
const recoveryLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 3 });

/** Verification-code sends: one per 60 seconds / IP (resend cooldown). */
const otpSendLimiter = limiter({ windowMs: 60 * 1000, limit: 1 });

/** Failed verification-code checks: 10 / 15 minutes / IP (each OTP also allows only 5 attempts). */
const otpVerifyLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 10, skipSuccessfulRequests: true });

const challengeKey = (req) => {
  const match = /(?:^|;\s*)(?:__Secure-)?nkb\.two_factor=([^;]+)/.exec(req.headers.cookie ?? "");
  return match ? `challenge:${createHash("sha256").update(match[1]).digest("hex")}` : `ip:${ipKeyGenerator(req.ip ?? "")}`;
};

/** Failed second-factor attempts: 10 / 15 minutes / IP, and 5 per sign-in challenge. */
const twoFactorIpLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 10, skipSuccessfulRequests: true });
const twoFactorChallengeLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 5, skipSuccessfulRequests: true, keyGenerator: challengeKey });

/** Other sensitive authenticated operations: 5 / 15 minutes / IP, counted per operation. */
const sensitiveLimiter = () => limiter({ windowMs: FIFTEEN_MINUTES, limit: 5 });

/** Path-specific limiters for the Better Auth route boundary (mounted at /api/auth). */
export const authRouteLimiters = [
  ["/sign-in/email", signInLimiter],
  ["/sign-in/username", signInLimiter],
  ["/email-otp/request-password-reset", recoveryLimiter],
  ["/email-otp/send-verification-otp", otpSendLimiter],
  ["/email-otp/check-verification-otp", otpVerifyLimiter],
  ["/email-otp/verify-email", otpVerifyLimiter],
  ["/email-otp/reset-password", otpVerifyLimiter],
  ["/two-factor/verify-totp", twoFactorIpLimiter, twoFactorChallengeLimiter],
  ["/two-factor/verify-backup-code", twoFactorIpLimiter, twoFactorChallengeLimiter],
  ["/two-factor/enable", sensitiveLimiter()],
  ["/two-factor/get-totp-uri", sensitiveLimiter()],
  ["/two-factor/generate-backup-codes", sensitiveLimiter()],
  ["/change-password", sensitiveLimiter()],
];

/** Failed authenticator-code step-ups: 5 / 15 minutes / IP. */
export const stepUpLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 5, skipSuccessfulRequests: true });

/** KYC capture by Bank Officers (uploads + submissions): 120 / 15 minutes / IP. */
export const kycCaptureLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 120 });

/** Collector field submissions (visits, collections, starts, synchronization): 120 / 15 minutes / IP. */
export const fieldSubmissionLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 120 });

/** Bank Officer visit reviews: 60 / 15 minutes / IP. */
export const fieldReviewLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 60 });

/** State-changing Administrator actions: 30 / 15 minutes / IP. */
export const adminActionLimiter = limiter({ windowMs: FIFTEEN_MINUTES, limit: 30 });

/**
 * Per-account quotas for emailed codes, independent of the client IP. Keys
 * are an HMAC of the normalised email, so raw addresses are never stored.
 * The same quota applies whether or not the address belongs to an account,
 * so a refusal discloses nothing about account existence. Counters live in
 * Better Auth's database-backed rate_limit table (fixed window).
 */
export const ACCOUNT_QUOTAS = Object.freeze({
  "password-reset": { windowMs: 60 * 60 * 1000, limit: 5 },
  "email-verification": { windowMs: 60 * 60 * 1000, limit: 6 },
  "email-verification-cooldown": { windowMs: 60 * 1000, limit: 1 },
});

export const accountQuotaKey = (kind, email) =>
  `acct:${kind}:${createHmac("sha256", config.auth.secret).update(String(email).trim().toLowerCase()).digest("hex")}`;

/** Counts one request. Returns { allowed, retryAfterSeconds }. */
export async function consumeAccountQuota(kind, email) {
  const { windowMs, limit } = ACCOUNT_QUOTAS[kind];
  const now = Date.now();
  const windowStart = now - windowMs;
  const { rows } = await db.execute(sql`
    insert into rate_limit (id, key, count, last_request)
    values (${randomUUID()}, ${accountQuotaKey(kind, email)}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limit.last_request <= ${windowStart} then 1 else rate_limit.count + 1 end,
      last_request = case when rate_limit.last_request <= ${windowStart} then ${now} else rate_limit.last_request end
    returning count, last_request`);
  const [row] = rows;
  const count = Number(row.count);
  return {
    allowed: count <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil((Number(row.last_request) + windowMs - now) / 1000)),
  };
}
