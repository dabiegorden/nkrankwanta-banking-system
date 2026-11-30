import { randomBytes } from "node:crypto";
import { and, count, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { ACCOUNT_STATUSES, PROVISIONABLE_ROLES, ROLE_LABELS } from "../libs/access.js";
import { session, user } from "../models/auth.schema.js";
import { listAuthEvents, recordAuthEvent } from "./audit.service.js";
import { sendTemplatedEmail } from "./email.service.js";
import { createProvisionedUser, provisionSchema } from "./provisioning.service.js";
import { maskPhone, normalizeGhanaPhone } from "./sms.service.js";

/**
 * Administrator management of portal (authentication) accounts. These are
 * identities only; bank customer and employee records arrive in later phases.
 * Users are never hard-deleted and roles are never changed here.
 */

/** Allowed status transitions. Archived is terminal. */
const TRANSITIONS = Object.freeze({
  active: ["inactive", "suspended", "archived"],
  inactive: ["active", "suspended", "archived"],
  suspended: ["active", "inactive", "archived"],
  archived: [],
});

const safeColumns = {
  id: user.id,
  name: user.name,
  email: user.email,
  username: user.username,
  displayUsername: user.displayUsername,
  role: user.role,
  status: user.status,
  emailVerified: user.emailVerified,
  twoFactorEnabled: user.twoFactorEnabled,
  phoneNumber: user.phoneNumber,
  phoneNumberVerified: user.phoneNumberVerified,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
};

/** Never returns hashes, secrets or the full phone number. */
const toPublicUser = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  username: row.displayUsername ?? row.username ?? null,
  role: row.role,
  status: row.status,
  emailVerified: row.emailVerified === true,
  twoFactorEnabled: row.twoFactorEnabled === true,
  phoneNumber: row.phoneNumber ? maskPhone(normalizeGhanaPhone(row.phoneNumber) ?? "") || null : null,
  phoneNumberVerified: row.phoneNumberVerified === true,
  onboardingComplete: row.emailVerified === true && row.twoFactorEnabled === true,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const escapeLike = (value) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);

export async function listUsers({ page, pageSize, search, role, status }) {
  const filters = [];
  if (role) filters.push(eq(user.role, role));
  if (status) filters.push(eq(user.status, status));
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    filters.push(or(ilike(user.name, pattern), ilike(user.email, pattern), ilike(user.username, pattern)));
  }
  const where = filters.length ? and(...filters) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select(safeColumns)
      .from(user)
      .where(where)
      .orderBy(desc(user.createdAt), user.id)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(user).where(where),
  ]);
  return { users: rows.map(toPublicUser), total, page, pageSize };
}

async function findUser(id, executor = db) {
  const [row] = await executor.select(safeColumns).from(user).where(eq(user.id, id)).limit(1);
  if (!row) throw new AppError(404, "NOT_FOUND", "The requested user was not found.");
  return row;
}

export async function getUserDetails(id) {
  const row = await findUser(id);
  const [[{ activeSessions }], events] = await Promise.all([
    db
      .select({ activeSessions: count() })
      .from(session)
      .where(and(eq(session.userId, id), sql`${session.expiresAt} > now()`)),
    listAuthEvents({ limit: 10, offset: 0, actorUserId: id }),
  ]);
  return { user: toPublicUser(row), activeSessions, recentEvents: events.events };
}

/** Sends the password-free onboarding email. Returns the truthful delivery outcome. */
async function sendOnboardingEmail(row, idempotencyKey) {
  const result = await sendTemplatedEmail({
    to: row.email,
    template: "accountOnboarding",
    idempotencyKey,
    data: {
      name: row.name,
      username: row.displayUsername ?? row.username,
      roleLabel: ROLE_LABELS[row.role] ?? row.role,
      setupUrl: `${config.frontendUrl}/forgot-password`,
    },
  });
  return result.status;
}

export const provisionInputSchema = provisionSchema
  .omit({ password: true, role: true })
  .extend({ role: z.enum(PROVISIONABLE_ROLES) })
  .strict();

/**
 * Provisions a Bank Officer, Collector or Customer portal account with a
 * random, never-disclosed credential. The user sets their own password
 * through the email-OTP recovery flow (which also verifies the address) and
 * must then enroll an authenticator.
 */
export async function provisionUser(input, { actor, headers }) {
  const result = await createProvisionedUser(
    { ...input, password: randomBytes(32).toString("base64url") },
    { actorUserId: actor.id, headers },
  );
  if (result.status === "invalid") throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", result.fields);
  if (result.status === "conflict") {
    await recordAuthEvent({ event: "admin.user_provision", outcome: "denied", actorUserId: actor.id, headers, metadata: { reason: "DUPLICATE_IDENTITY" } });
    throw new AppError(409, "DUPLICATE_IDENTITY", "That email address or username is already in use.");
  }
  const row = await findUser(result.userId);
  const delivery = await sendOnboardingEmail(row, `onboarding/${row.id}`);
  await recordAuthEvent({
    event: "admin.onboarding_email",
    outcome: ["sent", "captured"].includes(delivery) ? "success" : "failure",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: row.id, delivery },
  });
  return { user: toPublicUser(row), onboardingEmail: delivery };
}

export async function resendOnboarding(id, { actor, headers }) {
  const row = await findUser(id);
  if (row.status !== "active") throw new AppError(409, "ACCOUNT_NOT_ACTIVE", "Onboarding can only be resent to active accounts.");
  if (row.emailVerified && row.twoFactorEnabled) {
    throw new AppError(409, "ONBOARDING_COMPLETE", "This user has already completed onboarding.");
  }
  // One send per user per 10-minute window, even across retries.
  const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
  const delivery = await sendOnboardingEmail(row, `onboarding-resend/${row.id}/${bucket}`);
  await recordAuthEvent({
    event: "admin.onboarding_email",
    outcome: ["sent", "captured"].includes(delivery) ? "success" : delivery === "duplicate" ? "skipped" : "failure",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: row.id, delivery, resend: true },
  });
  return { onboardingEmail: delivery };
}

export const updateInputSchema = z
  .object({
    name: provisionSchema.shape.name.optional(),
    phoneNumber: z.union([z.literal(""), z.null(), provisionSchema.shape.phoneNumber]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

/** Updates non-sensitive identity details. A changed phone number is no longer verified. */
export async function updateUserDetails(id, input, { actor, headers }) {
  const row = await findUser(id);
  if (row.status === "archived") throw new AppError(409, "ACCOUNT_ARCHIVED", "Archived accounts cannot be changed.");
  const values = {};
  if (input.name !== undefined) values.name = input.name;
  if (input.phoneNumber !== undefined) {
    const phone = input.phoneNumber || null;
    if (phone !== row.phoneNumber) {
      values.phoneNumber = phone;
      values.phoneNumberVerified = false;
    }
  }
  if (Object.keys(values).length) {
    await db.update(user).set(values).where(eq(user.id, id));
  }
  await recordAuthEvent({
    event: "admin.user_update",
    outcome: "success",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: id, fields: Object.keys(values).join(",") || "none" },
  });
  return { user: toPublicUser(await findUser(id)) };
}

export const statusInputSchema = z
  .object({
    status: z.enum(ACCOUNT_STATUSES),
    reason: z.string().trim().min(3, "must be at least 3 characters").max(200),
  })
  .strict();

/**
 * Changes an account status atomically: the status update, last-Administrator
 * check (under row locks) and session revocation commit together.
 */
export async function changeUserStatus(id, { status, reason }, { actor, headers }) {
  const deny = async (httpStatus, code, message) => {
    await recordAuthEvent({ event: "admin.user_status", outcome: "denied", actorUserId: actor.id, headers, metadata: { targetUserId: id, to: status, reason: code } });
    throw new AppError(httpStatus, code, message);
  };
  if (id === actor.id) return deny(409, "SELF_ACTION_FORBIDDEN", "You cannot change the status of your own account.");

  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx.select(safeColumns).from(user).where(eq(user.id, id)).for("update").limit(1);
    if (!row) return { error: [404, "NOT_FOUND", "The requested user was not found."] };
    if (row.status === status) return { error: [409, "STATUS_UNCHANGED", `This account is already ${status}.`] };
    if (!TRANSITIONS[row.status]?.includes(status)) {
      return { error: [409, "INVALID_STATUS_TRANSITION", `An ${row.status} account cannot be changed to ${status}.`] };
    }
    if (row.role === "administrator" && row.status === "active") {
      // Lock every active Administrator so concurrent demotions serialize.
      const others = await tx
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.role, "administrator"), eq(user.status, "active"), ne(user.id, id)))
        .for("update");
      if (others.length === 0) return { error: [409, "LAST_ADMINISTRATOR", "The last active Administrator cannot be deactivated."] };
    }
    await tx.update(user).set({ status }).where(eq(user.id, id));
    const revoked = status === "active" ? [] : await tx.delete(session).where(eq(session.userId, id)).returning({ id: session.id });
    return { from: row.status, revokedSessions: revoked.length };
  });

  if (outcome.error) return deny(...outcome.error);
  await recordAuthEvent({
    event: "admin.user_status",
    outcome: "success",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: id, from: outcome.from, to: status, reason, revokedSessions: outcome.revokedSessions },
  });
  return { user: toPublicUser(await findUser(id)), revokedSessions: outcome.revokedSessions };
}

export async function revokeUserSessions(id, { actor, headers }) {
  if (id === actor.id) {
    throw new AppError(409, "SELF_ACTION_FORBIDDEN", "Use your profile's security settings to manage your own sessions.");
  }
  await findUser(id);
  const revoked = await db.delete(session).where(eq(session.userId, id)).returning({ id: session.id });
  await recordAuthEvent({
    event: "admin.sessions_revoke",
    outcome: "success",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: id, revokedSessions: revoked.length },
  });
  return { revokedSessions: revoked.length };
}
