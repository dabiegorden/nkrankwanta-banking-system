import { and, desc, eq, like } from "drizzle-orm";
import { db } from "../config/db.js";
import { authAuditEvent } from "../models/audit.schema.js";
import { user } from "../models/auth.schema.js";

export const CLIENT_IP_HEADER = "x-nkb-client-ip";
export const REQUEST_ID_HEADER = "x-request-id";

// Keys that must never reach the audit log, even if a caller passes them.
const FORBIDDEN_KEY = /pass|secret|token|otp|code|cookie|authorization|backup|totp/i;

const sanitizeMetadata = (metadata = {}) =>
  Object.fromEntries(
    Object.entries(metadata)
      .filter(([key, value]) => !FORBIDDEN_KEY.test(key) && value !== undefined)
      .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 200) : value]),
  );

const readHeader = (headers, name) => {
  if (!headers) return undefined;
  if (typeof headers.get === "function") return headers.get(name) ?? undefined;
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** Extracts safe request context from Fetch Headers or Node header objects. */
export const requestInfo = (headers) => ({
  requestId: readHeader(headers, REQUEST_ID_HEADER)?.slice(0, 64),
  ipAddress: readHeader(headers, CLIENT_IP_HEADER)?.slice(0, 64),
  userAgent: readHeader(headers, "user-agent")?.slice(0, 255),
});

/**
 * Appends one authentication security event. Never throws: audit failures are
 * reported to the server log without affecting the authentication outcome.
 */
export async function recordAuthEvent({ event, outcome, actorUserId, headers, metadata }) {
  try {
    await db.insert(authAuditEvent).values({
      event,
      outcome,
      actorUserId: actorUserId ?? null,
      ...requestInfo(headers),
      metadata: sanitizeMetadata(metadata),
    });
  } catch (error) {
    console.error(`[audit] Failed to record ${event}: ${error?.code ?? error?.name ?? "error"}`);
  }
}

/**
 * Pages through authentication security events, newest first, with optional
 * filters. Returns `hasMore` instead of a full count on the append-only log.
 */
export async function listAuthEvents({ limit, offset = 0, actorUserId, outcome, category }) {
  const filters = [];
  if (actorUserId) filters.push(eq(authAuditEvent.actorUserId, actorUserId));
  if (outcome) filters.push(eq(authAuditEvent.outcome, outcome));
  if (category) filters.push(like(authAuditEvent.event, `${category}.%`));
  const rows = await db
    .select({
      id: authAuditEvent.id,
      event: authAuditEvent.event,
      outcome: authAuditEvent.outcome,
      actorUserId: authAuditEvent.actorUserId,
      actorName: user.name,
      actorRole: user.role,
      requestId: authAuditEvent.requestId,
      ipAddress: authAuditEvent.ipAddress,
      metadata: authAuditEvent.metadata,
      createdAt: authAuditEvent.createdAt,
    })
    .from(authAuditEvent)
    .leftJoin(user, eq(user.id, authAuditEvent.actorUserId))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(authAuditEvent.createdAt), desc(authAuditEvent.id))
    .limit(limit + 1)
    .offset(offset);
  return { events: rows.slice(0, limit), hasMore: rows.length > limit };
}
