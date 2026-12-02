import { fromNodeHeaders } from "better-auth/node";
import { db } from "../config/db.js";
import { auth } from "../libs/auth.js";
import { AppError, sendOk } from "../libs/api-response.js";
import { sessionStepUp } from "../models/security.schema.js";
import { recordAuthEvent } from "../services/audit.service.js";
import { listDevices, setDeviceStatus } from "../services/device.service.js";
import { maskPhone, normalizeGhanaPhone } from "../services/sms.service.js";

/**
 * Safe profile plus authentication readiness. Available to enrollment-only
 * sessions so the client can route the user to 2FA setup; never returns
 * tokens, hashes or 2FA secrets.
 */
export function getCurrentUser(req, res) {
  const { user, session } = req.auth;
  const twoFactorEnabled = user.twoFactorEnabled === true;
  const nextStep = !user.emailVerified ? "verify_email" : !twoFactorEnabled ? "enroll_two_factor" : null;

  return sendOk(res, {
    user: {
      id: user.id,
      name: user.name,
      username: user.displayUsername ?? user.username ?? null,
      email: user.email,
      role: user.role,
      status: user.status,
      phoneNumber: user.phoneNumber ? maskPhone(normalizeGhanaPhone(user.phoneNumber) ?? "") || null : null,
      phoneNumberVerified: user.phoneNumberVerified === true,
    },
    security: {
      emailVerified: user.emailVerified === true,
      twoFactorEnabled,
      fullAccess: twoFactorEnabled && user.status === "active",
      nextStep,
    },
    session: { expiresAt: session.expiresAt, createdAt: session.createdAt },
  });
}

/**
 * Code-only step-up: confirms the signed-in user's authenticator code (via
 * Better Auth's TOTP check) and marks this session as recently verified.
 */
export async function postStepUp(req, res) {
  const { user, session } = req.auth;
  try {
    await auth.api.verifyTOTP({ headers: fromNodeHeaders(req.headers), body: { code: req.valid.body.code } });
  } catch {
    await recordAuthEvent({ event: "session.step_up", outcome: "failure", actorUserId: user.id, headers: req.headers });
    throw new AppError(400, "INVALID_CODE", "That code is not valid. Enter the current code from your authenticator app.");
  }
  const verifiedAt = new Date();
  await db
    .insert(sessionStepUp)
    .values({ sessionId: session.id, verifiedAt })
    .onConflictDoUpdate({ target: sessionStepUp.sessionId, set: { verifiedAt } });
  await recordAuthEvent({ event: "session.step_up", outcome: "success", actorUserId: user.id, headers: req.headers });
  return sendOk(res, { verifiedAt });
}

export const getMyDevices = async (req, res) => sendOk(res, await listDevices(req.auth.user.id, req.auth.session.id));

export async function postMyDeviceStatus(req, res) {
  const { user, session } = req.auth;
  const { deviceId, action } = req.valid.params;
  return sendOk(
    res,
    await setDeviceStatus(user.id, deviceId, action === "block" ? "blocked" : "active", {
      actor: user,
      headers: req.headers,
      reason: req.valid.body?.reason,
      currentSessionId: session.id,
    }),
  );
}
