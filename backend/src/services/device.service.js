import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { session, user } from "../models/auth.schema.js";
import { sessionDevice, userDevice } from "../models/security.schema.js";
import { recordAuthEvent, requestInfo } from "./audit.service.js";
import { describeDevice, notifySecurityEvent } from "./security-alert.service.js";

/**
 * Sign-in device recognition. Each browser receives a random, HttpOnly
 * device cookie; only its SHA-256 hash is stored. Recognition never relies on
 * the IP address (it changes between networks) but the IP is recorded.
 *
 * - First device a user ever signs in from: recorded silently.
 * - Later, a device not seen before: recorded and a security alert is sent as
 *   soon as the correct password is used on it (before the authenticator step).
 * - Blocked device: cannot create sessions; its sessions are revoked.
 */
export const DEVICE_COOKIE = "nkb_device";
export const DEVICE_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const hashKey = (key) => createHash("sha256").update(key).digest("hex");

const readHeader = (headers, name) => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]) ?? "";

export function readDeviceKey(headers) {
  const match = new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([^;]+)`).exec(readHeader(headers, "cookie"));
  return match && KEY_PATTERN.test(match[1]) ? match[1] : null;
}

/**
 * Express middleware for /api/auth: guarantees the request carries a device
 * key so Better Auth hooks see a stable identifier. A new key is persisted by
 * the auth "after" hook through Better Auth's own cookie API.
 */
export function ensureDeviceKey(req, _res, next) {
  if (!readDeviceKey(req.headers)) {
    const key = randomBytes(32).toString("base64url");
    req.headers.cookie = req.headers.cookie ? `${req.headers.cookie}; ${DEVICE_COOKIE}=${key}` : `${DEVICE_COOKIE}=${key}`;
  }
  next();
}

export const deviceCookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax",
  secure: config.isProduction,
  path: "/",
  maxAge: DEVICE_COOKIE_MAX_AGE,
});

/** Parses the User-Agent into a coarse, non-identifying description. */
export function parseDevice(userAgent = "") {
  const deviceType = /iPad|Tablet/i.test(userAgent)
    ? "tablet"
    : /Mobi|iPhone|Android.+Mobile/i.test(userAgent)
      ? "mobile"
      : /Windows|Macintosh|Mac OS X|Linux|CrOS/i.test(userAgent)
        ? "desktop"
        : "unknown";
  const label = describeDevice(userAgent) ?? "Unknown device";
  const [browser, os] = label.split(" on ");
  return { deviceType, label, browser: browser ?? null, os: os ?? null };
}

/** Refuses a new session on a device the user (or an Administrator) blocked. */
export async function assertDeviceAllowed(userId, headers) {
  const key = readDeviceKey(headers);
  if (!key) return;
  const [row] = await db
    .select({ status: userDevice.status })
    .from(userDevice)
    .where(and(eq(userDevice.userId, userId), eq(userDevice.deviceKeyHash, hashKey(key))))
    .limit(1);
  if (row?.status === "blocked") {
    await recordAuthEvent({ event: "access.denied", outcome: "denied", actorUserId: userId, headers, metadata: { reason: "DEVICE_BLOCKED" } });
    return "blocked";
  }
}

/**
 * Records the device for a newly created session and alerts the user when a
 * device signs in for the first time (except the very first device).
 */
export async function registerSessionDevice(newSession, headers) {
  const key = readDeviceKey(headers);
  if (!key || !newSession?.userId) return;
  const { ipAddress, userAgent } = requestInfo(headers);
  const parsed = parseDevice(userAgent);
  const keyHash = hashKey(key);
  try {
    const [existing] = await db
      .select({ id: userDevice.id })
      .from(userDevice)
      .where(and(eq(userDevice.userId, newSession.userId), eq(userDevice.deviceKeyHash, keyHash)))
      .limit(1);
    let deviceId = existing?.id;
    let isNew = false;
    if (deviceId) {
      await db.update(userDevice).set({ lastSeenAt: new Date(), lastIp: ipAddress ?? null }).where(eq(userDevice.id, deviceId));
    } else {
      const [created] = await db
        .insert(userDevice)
        .values({ userId: newSession.userId, deviceKeyHash: keyHash, ...parsed, firstIp: ipAddress ?? null, lastIp: ipAddress ?? null })
        .onConflictDoNothing()
        .returning({ id: userDevice.id });
      isNew = Boolean(created);
      deviceId = created?.id ?? (await db.select({ id: userDevice.id }).from(userDevice).where(and(eq(userDevice.userId, newSession.userId), eq(userDevice.deviceKeyHash, keyHash))).limit(1))[0]?.id;
    }
    // Better Auth briefly creates (then removes) a session before the 2FA challenge; link only sessions that still exist.
    if (deviceId) {
      await db.execute(sql`insert into session_device (session_id, device_id)
        select ${newSession.id}, ${deviceId} where exists (select 1 from session where id = ${newSession.id})
        on conflict do nothing`);
    }
    if (!isNew) return;

    const [{ others }] = await db
      .select({ others: sql`count(*)::int` })
      .from(userDevice)
      .where(and(eq(userDevice.userId, newSession.userId), ne(userDevice.id, deviceId)));
    await recordAuthEvent({ event: "device.new", outcome: "success", actorUserId: newSession.userId, headers, metadata: { device: parsed.label, deviceType: parsed.deviceType, firstDevice: others === 0 } });
    if (others === 0) return;
    const [owner] = await db.select().from(user).where(eq(user.id, newSession.userId)).limit(1);
    await notifySecurityEvent(owner, "newDeviceSignIn", { dedupeKey: deviceId, headers, extra: { deviceLabel: parsed.label } });
  } catch (error) {
    console.error(`[devices] Failed to record device: ${error?.code ?? error?.name ?? "error"}`);
  }
}

/* -------------------------------------------------------------- management -- */

const deviceColumns = {
  id: userDevice.id,
  label: userDevice.label,
  deviceType: userDevice.deviceType,
  os: userDevice.os,
  browser: userDevice.browser,
  firstIp: userDevice.firstIp,
  lastIp: userDevice.lastIp,
  status: userDevice.status,
  blockedAt: userDevice.blockedAt,
  blockReason: userDevice.blockReason,
  firstSeenAt: userDevice.firstSeenAt,
  lastSeenAt: userDevice.lastSeenAt,
  activeSessions: sql`(select count(*)::int from session_device sd join session s on s.id = sd.session_id where sd.device_id = "user_device"."id" and s.expires_at > now())`.mapWith(Number),
};

/** Devices for one user; `currentSessionId` marks the device making the request. */
export async function listDevices(userId, currentSessionId) {
  const [current] = currentSessionId
    ? await db.select({ deviceId: sessionDevice.deviceId }).from(sessionDevice).where(eq(sessionDevice.sessionId, currentSessionId)).limit(1)
    : [];
  const rows = await db.select(deviceColumns).from(userDevice).where(eq(userDevice.userId, userId)).orderBy(desc(userDevice.lastSeenAt));
  return { devices: rows.map((d) => ({ ...d, current: d.id === current?.deviceId })) };
}

/** Blocks a device and revokes its sessions atomically. */
export async function setDeviceStatus(userId, deviceId, status, { actor, headers, reason, currentSessionId }) {
  const result = await db.transaction(async (tx) => {
    const [device] = await tx.select().from(userDevice).where(and(eq(userDevice.id, deviceId), eq(userDevice.userId, userId))).for("update").limit(1);
    if (!device) throw new AppError(404, "NOT_FOUND", "The requested device was not found.");
    if (device.status === status) throw new AppError(409, "STATUS_UNCHANGED", `This device is already ${status}.`);
    if (status === "blocked" && currentSessionId) {
      const [current] = await tx.select({ deviceId: sessionDevice.deviceId }).from(sessionDevice).where(eq(sessionDevice.sessionId, currentSessionId)).limit(1);
      if (current?.deviceId === deviceId) throw new AppError(409, "CURRENT_DEVICE", "You cannot block the device you are using. Sign out instead.");
    }
    await tx
      .update(userDevice)
      .set(status === "blocked" ? { status, blockedBy: actor.id, blockedAt: new Date(), blockReason: reason ?? null } : { status, blockedBy: null, blockedAt: null, blockReason: null })
      .where(eq(userDevice.id, deviceId));
    let revoked = 0;
    if (status === "blocked") {
      const sessions = await tx.select({ id: sessionDevice.sessionId }).from(sessionDevice).where(eq(sessionDevice.deviceId, deviceId));
      for (const { id } of sessions) revoked += (await tx.delete(session).where(eq(session.id, id)).returning({ id: session.id })).length;
    }
    return { label: device.label, revoked };
  });
  await recordAuthEvent({
    event: status === "blocked" ? "device.block" : "device.unblock",
    outcome: "success",
    actorUserId: actor.id,
    headers,
    metadata: { targetUserId: userId, device: result.label, revokedSessions: result.revoked, reason },
  });
  return { revokedSessions: result.revoked, ...(await listDevices(userId, currentSessionId)) };
}
