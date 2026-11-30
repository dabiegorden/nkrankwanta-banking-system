import { randomUUID } from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import { config } from "../config/env.js";
import { sendError } from "../libs/api-response.js";
import { CLIENT_IP_HEADER, REQUEST_ID_HEADER } from "../services/audit.service.js";

/**
 * Assigns a server-generated correlation ID and records the client IP as
 * resolved by Express (honouring the configured "trust proxy" setting only).
 * Both headers are overwritten so clients cannot inject their own values.
 */
export function requestContext(req, res, next) {
  const requestId = randomUUID();
  req.id = requestId;
  req.headers[REQUEST_ID_HEADER] = requestId;
  req.headers[CLIENT_IP_HEADER] = req.ip ?? "";
  res.setHeader("X-Request-Id", requestId);
  next();
}

export const securityHeaders = helmet();

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const originOf = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/**
 * CSRF/origin protection for every state-changing /api request (Better Auth
 * endpoints, sign-out and the application API), mirroring Better Auth's own
 * native check and independent of its test-mode relaxation:
 * - any Origin (or, without one, Referer) must be on the allowlist;
 * - a request carrying cookies must prove a trusted Origin/Referer, so a
 *   browser cannot be made to send credentials from an unknown context;
 * - cookie-less clients that send neither (Postman, server-to-server) pass.
 */
export function rejectUntrustedOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.headers.origin;
  const source = origin && origin !== "null" ? origin : req.headers.referer ? originOf(req.headers.referer) : null;
  const hasCookies = Boolean(req.headers.cookie);
  const crossSite = req.headers["sec-fetch-site"] === "cross-site";

  if (source) {
    if (config.allowedOrigins.includes(source)) return next();
  } else if (!hasCookies && !crossSite && origin !== "null") {
    return next();
  }
  return sendError(res, 403, "INVALID_ORIGIN", "Requests from this origin are not allowed.");
}

/** Explicit origin allowlist; never a wildcard with credentials. */
export const corsPolicy = cors({
  origin(origin, callback) {
    // Non-browser clients (curl, Postman, server-to-server) send no Origin.
    callback(null, !origin || config.allowedOrigins.includes(origin));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy", "Retry-After"],
  maxAge: 600,
});
