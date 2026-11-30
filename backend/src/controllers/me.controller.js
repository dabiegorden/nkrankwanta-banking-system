import { sendOk } from "../libs/api-response.js";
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
