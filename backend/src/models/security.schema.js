import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { session, user } from "./auth.schema.js";

/**
 * Sign-in devices. A device is identified by a random, HttpOnly cookie
 * (stored here only as a SHA-256 hash), not by its IP address, which changes
 * between networks. The first device a user signs in from is recorded
 * silently; later new devices trigger a security alert. A blocked device
 * cannot create sessions and its existing sessions are revoked.
 */
export const userDevice = pgTable(
  "user_device",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    deviceKeyHash: text("device_key_hash").notNull(),
    label: text("label").notNull(),
    deviceType: text("device_type").notNull(),
    os: text("os"),
    browser: text("browser"),
    firstIp: text("first_ip"),
    lastIp: text("last_ip"),
    status: text("status").notNull().default("active"),
    blockedBy: text("blocked_by").references(() => user.id, { onDelete: "set null" }),
    blockedAt: timestamp("blocked_at", { withTimezone: true }),
    blockReason: text("block_reason"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("user_device_key_uq").on(t.userId, t.deviceKeyHash),
    index("user_device_user_idx").on(t.userId, t.lastSeenAt),
    check("user_device_status_check", sql`${t.status} in ('active', 'blocked')`),
    check("user_device_type_check", sql`${t.deviceType} in ('desktop', 'mobile', 'tablet', 'unknown')`),
  ],
);

/** Which device each session was created on (removed with the session). */
export const sessionDevice = pgTable(
  "session_device",
  {
    sessionId: text("session_id")
      .primaryKey()
      .references(() => session.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => userDevice.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_device_device_idx").on(t.deviceId)],
);

/** Last authenticator-code confirmation inside a session (code-only step-up). */
export const sessionStepUp = pgTable("session_step_up", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => session.id, { onDelete: "cascade" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
});
