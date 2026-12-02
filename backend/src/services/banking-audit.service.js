import { and, desc, eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { user } from "../models/auth.schema.js";
import { bankingAuditEvent } from "../models/banking.schema.js";

// Never stored: credentials, identity document references or free-form secrets.
const FORBIDDEN_KEY = /pass|secret|token|otp|code|cookie|authorization|idreference|id_reference|document/i;

const sanitize = (metadata = {}) =>
  Object.fromEntries(
    Object.entries(metadata)
      .filter(([key, value]) => !FORBIDDEN_KEY.test(key) && value !== undefined)
      .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 300) : value]),
  );

/**
 * Appends one banking audit event. Pass the transaction so the event commits
 * (or rolls back) together with the change it describes.
 */
export async function recordBankingEvent(executor, { actor, action, entityType, entityId, result = "success", correlationId, metadata }) {
  const [row] = await (executor ?? db)
    .insert(bankingAuditEvent)
    .values({
      actorId: actor.id,
      actorRole: actor.role,
      action,
      entityType,
      entityId: String(entityId),
      result,
      correlationId: correlationId?.slice(0, 64) ?? null,
      metadata: sanitize(metadata),
    })
    .returning({ id: bankingAuditEvent.id });
  return row.id;
}

/** Recent events for one entity, newest first (Administrator view). */
export function listEntityEvents(entityType, entityId, limit = 15) {
  return db
    .select({
      id: bankingAuditEvent.id,
      action: bankingAuditEvent.action,
      result: bankingAuditEvent.result,
      actorName: user.name,
      actorRole: bankingAuditEvent.actorRole,
      metadata: bankingAuditEvent.metadata,
      createdAt: bankingAuditEvent.createdAt,
    })
    .from(bankingAuditEvent)
    .leftJoin(user, eq(user.id, bankingAuditEvent.actorId))
    .where(and(eq(bankingAuditEvent.entityType, entityType), eq(bankingAuditEvent.entityId, String(entityId))))
    .orderBy(desc(bankingAuditEvent.createdAt))
    .limit(limit);
}
