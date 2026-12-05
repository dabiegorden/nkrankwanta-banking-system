import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { NOTIFICATION_CATEGORIES, userNotification as N } from "../models/banking.schema.js";

/**
 * Phase 9F personal in-app inbox. Every query is scoped to the signed-in
 * user: a notification id belonging to someone else behaves exactly like a
 * missing one. Notifications are never deleted; reading only sets read_at.
 */
export const inboxListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
    category: z.enum(NOTIFICATION_CATEGORIES).optional(),
    state: z.enum(["unread", "read"]).optional(),
  })
  .strict();

const visible = (userId) => and(eq(N.recipientUserId, userId), isNull(N.archivedAt));

const columns = {
  id: N.id,
  category: N.category,
  priority: N.priority,
  title: N.title,
  message: N.message,
  entityType: N.entityType,
  entityId: N.entityId,
  createdAt: N.createdAt,
  readAt: N.readAt,
};

export async function unreadCount(userId) {
  const [{ count }] = await db.select({ count: sql`count(*)::int`.mapWith(Number) }).from(N).where(and(visible(userId), isNull(N.readAt)));
  return count;
}

export async function listInbox({ page, pageSize, category, state }, userId) {
  const where = and(visible(userId), category ? eq(N.category, category) : undefined, state === "unread" ? isNull(N.readAt) : state === "read" ? isNotNull(N.readAt) : undefined);
  const [rows, [{ total }], unread] = await Promise.all([
    db.select(columns).from(N).where(where).orderBy(desc(N.createdAt), desc(N.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: sql`count(*)::int`.mapWith(Number) }).from(N).where(where),
    unreadCount(userId),
  ]);
  return { notifications: rows, total, unread, page, pageSize, generatedAt: new Date().toISOString() };
}

export async function markRead(id, userId) {
  const [row] = await db
    .update(N)
    .set({ readAt: sql`coalesce(${N.readAt}, now())` })
    .where(and(eq(N.id, id), visible(userId)))
    .returning(columns);
  if (!row) throw new AppError(404, "NOT_FOUND", "The requested notification was not found.");
  return { notification: row, unread: await unreadCount(userId) };
}

export async function markAllRead(userId) {
  const rows = await db.update(N).set({ readAt: sql`now()` }).where(and(visible(userId), isNull(N.readAt))).returning({ id: N.id });
  return { updated: rows.length, unread: 0 };
}
