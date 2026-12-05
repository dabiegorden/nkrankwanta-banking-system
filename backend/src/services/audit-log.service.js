import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { ROLES } from "../libs/access.js";
import { toCsv } from "../libs/csv.js";
import { REPORTING_TIME_ZONE } from "../libs/banking-rules.js";
import { recordBankingEvent } from "./banking-audit.service.js";

/**
 * Phase 9F read-only audit viewer over the two existing append-only logs
 * (auth_audit_event and banking_audit_event); nothing is copied into a new
 * table. Database triggers reject UPDATE, DELETE and TRUNCATE on both, which
 * stops the application (and anyone using its database role) from altering
 * history; it is not tamper-proof against a privileged database
 * administrator. Metadata is sanitised again on read.
 */
const EXPORT_LIMIT = 5000;
const FORBIDDEN_KEY = /pass|secret|token|otp|code|cookie|authorization|backup|totp|idreference|id_reference|document|hash/i;

export const auditQuerySchema = z
  .object({
    category: z.enum(["authentication", "banking"]).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    actorId: z.string().min(1).max(64).optional(),
    role: z.enum(ROLES).optional(),
    action: z.string().trim().regex(/^[a-z_.]{1,60}$/, "letters, dots and underscores only").optional(),
    result: z.enum(["success", "denied", "failure", "accepted", "skipped"]).optional(),
    reference: z.string().trim().min(2).max(64).optional(),
    correlationId: z.string().trim().min(4).max(64).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    format: z.enum(["json", "csv"]).default("json"),
  })
  .strict();

function sanitize(value, depth = 0) {
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  if (value && typeof value === "object") {
    if (depth > 2) return "[nested]";
    return Object.fromEntries(Object.entries(value).filter(([k]) => !FORBIDDEN_KEY.test(k)).map(([k, v]) => [k, sanitize(v, depth + 1)]));
  }
  return typeof value === "string" ? value.slice(0, 300) : value;
}

const escapeLike = (v) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

function query(q, { limit, offset }) {
  const banking = [
    q.from ? sql`e.created_at >= ((${q.from}::date)::timestamp at time zone ${REPORTING_TIME_ZONE})` : null,
    q.to ? sql`e.created_at < (((${q.to}::date) + 1)::timestamp at time zone ${REPORTING_TIME_ZONE})` : null,
    q.actorId ? sql`e.actor_id = ${q.actorId}` : null,
    q.role ? sql`e.actor_role = ${q.role}` : null,
    q.action ? sql`e.action like ${`${escapeLike(q.action)}%`}` : null,
    q.result ? sql`e.result = ${q.result}` : null,
    q.reference ? sql`(e.entity_id = ${q.reference} or e.metadata->>'reference' = ${q.reference})` : null,
    q.correlationId ? sql`e.correlation_id = ${q.correlationId}` : null,
  ].filter(Boolean);
  const auth = [
    q.from ? sql`a.created_at >= ((${q.from}::date)::timestamp at time zone ${REPORTING_TIME_ZONE})` : null,
    q.to ? sql`a.created_at < (((${q.to}::date) + 1)::timestamp at time zone ${REPORTING_TIME_ZONE})` : null,
    q.actorId ? sql`a.actor_user_id = ${q.actorId}` : null,
    q.role ? sql`u.role = ${q.role}` : null,
    q.action ? sql`a.event like ${`${escapeLike(q.action)}%`}` : null,
    q.result ? sql`a.outcome = ${q.result}` : null,
    q.reference ? sql`a.actor_user_id = ${q.reference}` : null,
    q.correlationId ? sql`a.request_id = ${q.correlationId}` : null,
  ].filter(Boolean);
  const where = (parts) => (parts.length ? sql`where ${sql.join(parts, sql` and `)}` : sql``);
  const parts = [];
  if (q.category !== "authentication")
    parts.push(sql`select 'banking' as category, e.id::text as id, e.created_at, e.actor_id, e.actor_role, e.action, e.entity_type, e.entity_id, e.result, e.correlation_id, e.metadata, null::text as ip_address
      from banking_audit_event e ${where(banking)}`);
  if (q.category !== "banking")
    parts.push(sql`select 'authentication' as category, a.id::text as id, a.created_at, a.actor_user_id as actor_id, u.role as actor_role, a.event as action, 'user' as entity_type, a.actor_user_id as entity_id, a.outcome as result, a.request_id as correlation_id, a.metadata, a.ip_address
      from auth_audit_event a left join "user" u on u.id = a.actor_user_id ${where(auth)}`);
  return sql`select x.*, au.name as actor_name from (${sql.join(parts, sql` union all `)}) x
    left join "user" au on au.id = x.actor_id
    order by x.created_at desc, x.id desc limit ${limit} offset ${offset}`;
}

const present = (r) => ({
  id: r.id,
  category: r.category,
  occurredAt: new Date(r.created_at).toISOString(),
  actorId: r.actor_id,
  actorName: r.actor_name ?? null,
  actorRole: r.actor_role ?? null,
  action: r.action,
  entityType: r.entity_type,
  entityId: r.entity_id,
  result: r.result,
  correlationId: r.correlation_id,
  ipAddress: r.ip_address,
  metadata: sanitize(r.metadata ?? {}),
});

/** Newest first. Returns `hasMore` instead of a full count of the append-only logs. */
export async function listAuditEvents(q, context) {
  if (q.format === "csv") return exportAuditEvents(q, context);
  const { rows } = await db.execute(query(q, { limit: q.pageSize + 1, offset: (q.page - 1) * q.pageSize }));
  return { events: rows.slice(0, q.pageSize).map(present), hasMore: rows.length > q.pageSize, page: q.page, pageSize: q.pageSize, generatedAt: new Date().toISOString() };
}

async function exportAuditEvents(q, context) {
  const { rows } = await db.execute(query(q, { limit: EXPORT_LIMIT + 1, offset: 0 }));
  if (rows.length > EXPORT_LIMIT) throw new AppError(422, "EXPORT_TOO_LARGE", `More than ${EXPORT_LIMIT} audit events match. Narrow the date range or filters.`);
  const events = rows.map(present);
  // The export itself is audited.
  await recordBankingEvent(null, {
    actor: context.actor,
    correlationId: context.requestId,
    action: "audit.export",
    entityType: "audit_log",
    entityId: q.category ?? "all",
    metadata: { rows: events.length, from: q.from, to: q.to, filters: JSON.stringify({ ...q, page: undefined, pageSize: undefined, format: undefined }).slice(0, 300) },
  });
  const generatedAt = new Date().toISOString();
  const csv = toCsv([
    ["Nkrankwanta Community Bank - audit log export"],
    ["Generated", generatedAt],
    ["Rows", events.length],
    ["Append-only application logs; metadata sanitised. Not tamper-proof against privileged database administrators."],
    [],
    ["Occurred", "Category", "Actor", "Role", "Action", "Entity type", "Entity", "Result", "Correlation ID", "Details"],
    ...events.map((e) => [e.occurredAt, e.category, e.actorName ?? e.actorId ?? "", e.actorRole ?? "", e.action, e.entityType, e.entityId ?? "", e.result, e.correlationId ?? "", JSON.stringify(e.metadata).slice(0, 500)]),
  ]);
  return { csv, fileName: `nkb-audit-${q.category ?? "all"}-${generatedAt.slice(0, 10)}.csv` };
}
