import { desc } from "drizzle-orm";
import { db } from "../config/db.js";
import { authAuditEvent } from "../models/audit.schema.js";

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

export async function listRecentAuthEvents(limit) {
  return db
    .select({
      id: authAuditEvent.id,
      event: authAuditEvent.event,
      outcome: authAuditEvent.outcome,
      actorUserId: authAuditEvent.actorUserId,
      requestId: authAuditEvent.requestId,
      ipAddress: authAuditEvent.ipAddress,
      metadata: authAuditEvent.metadata,
      createdAt: authAuditEvent.createdAt,
    })
    .from(authAuditEvent)
    .orderBy(desc(authAuditEvent.createdAt))
    .limit(limit);
}
