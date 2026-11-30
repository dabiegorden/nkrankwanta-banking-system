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

/**
 * Defence in depth alongside Better Auth's CSRF/origin checks: browsers always
 * send Origin on cross-origin state-changing requests, so any such request
 * from an origin outside the allowlist is refused (e.g. login CSRF). Clients
 * that send no Origin (Postman, server-to-server) are unaffected.
 */
export function rejectUntrustedOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (SAFE_METHODS.has(req.method) || !origin || config.allowedOrigins.includes(origin)) return next();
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
