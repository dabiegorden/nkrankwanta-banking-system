import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Append-only authentication security log. The application only inserts; a
 * database trigger (see migrations) rejects UPDATE and DELETE. Never store
 * passwords, cookies, verification codes, TOTP secrets or backup codes here.
 */
export const authAuditEvent = pgTable(
  "auth_audit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    event: text("event").notNull(),
    outcome: text("outcome").notNull(),
    actorUserId: text("actor_user_id"),
    requestId: text("request_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("auth_audit_event_created_at_idx").on(table.createdAt),
    index("auth_audit_event_actor_idx").on(table.actorUserId),
    index("auth_audit_event_event_idx").on(table.event),
  ],
);
