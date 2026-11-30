import { createHash } from "node:crypto";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { sendError } from "../libs/api-response.js";

/**
 * Express-level limits complement Better Auth's own per-path limiter and the
 * 2FA plugin's per-challenge attempt cap (5). Keys come from req.ip, which
 * only honours X-Forwarded-For when TRUST_PROXY is configured.
 *
 * The default store is in-memory: counters reset on restart and are not
 * shared between instances. Use a shared store before horizontal scaling.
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
