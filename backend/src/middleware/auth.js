import { fromNodeHeaders } from "better-auth/node";
import { config } from "../config/env.js";
import { auth } from "../libs/auth.js";
import { AppError } from "../libs/api-response.js";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { sessionStepUp } from "../models/security.schema.js";
import { recordAuthEvent } from "../services/audit.service.js";

const deny = async (req, reason, metadata) =>
  recordAuthEvent({
    event: "access.denied",
    outcome: "denied",
    actorUserId: req.auth?.user.id,
    headers: req.headers,
    metadata: { path: req.originalUrl.split("?")[0], method: req.method, reason, ...metadata },
  });

/**
 * Resolves the Better Auth session from the request cookies. Attaches
 * `req.auth = { user, session }`; later record-level ownership checks
 * (collector/customer scope) build on this object.
 */
export async function authenticate(req, _res, next) {
  try {
    const result = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!result) {
      await deny(req, "UNAUTHENTICATED");
      throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
    }
    req.auth = { user: result.user, session: result.session };
    next();
  } catch (error) {
    next(error);
  }
}

/** Rejects inactive, suspended or archived accounts even with a live session. */
export async function requireActiveAccount(req, _res, next) {
  if (req.auth?.user.status !== "active") {
    await deny(req, "ACCOUNT_INACTIVE");
    return next(new AppError(403, "ACCOUNT_INACTIVE", "This account is not active. Contact the bank administrator."));
  }
  next();
}

/**
 * A password-only (enrollment) session cannot reach protected endpoints.
 * Users with 2FA enabled can only hold a session after passing the challenge.
 */
export async function requireTwoFactor(req, _res, next) {
  if (req.auth?.user.twoFactorEnabled !== true) {
    await deny(req, "TWO_FACTOR_ENROLLMENT_REQUIRED");
    return next(new AppError(403, "TWO_FACTOR_ENROLLMENT_REQUIRED", "Set up two-factor authentication before continuing."));
  }
  next();
}

/** Allows only the listed roles. The role always comes from the database, never the client. */
export const requireRole = (...roles) =>
  async function allowRoles(req, _res, next) {
    if (!roles.includes(req.auth?.user.role)) {
      await deny(req, "ROLE_NOT_PERMITTED");
      return next(new AppError(403, "FORBIDDEN", "You do not have permission to access this resource."));
    }
    next();
  };

/**
 * Step-up for sensitive actions: the session must come from a recent sign-in
 * (password + authenticator) or have confirmed an authenticator code recently
 * (POST /api/v1/me/step-up). Otherwise the client asks for a code only.
 */
export async function requireRecentAuth(req, _res, next) {
  const maxAge = config.auth.recentAuthMaxAge * 1000;
  const createdAt = new Date(req.auth?.session.createdAt ?? 0).getTime();
  let recent = Date.now() - createdAt <= maxAge;
  if (!recent && req.auth?.session.id) {
    const [row] = await db.select({ at: sessionStepUp.verifiedAt }).from(sessionStepUp).where(eq(sessionStepUp.sessionId, req.auth.session.id)).limit(1);
    recent = Boolean(row) && Date.now() - row.at.getTime() <= maxAge;
  }
  if (!recent) {
    await deny(req, "REAUTHENTICATION_REQUIRED");
    return next(new AppError(403, "REAUTHENTICATION_REQUIRED", "For your security, confirm this action with your authenticator code."));
  }
  next();
}

/** Full protection chain for application endpoints. */
export const protect = (...roles) => [
  authenticate,
  requireActiveAccount,
  requireTwoFactor,
  ...(roles.length ? [requireRole(...roles)] : []),
];
