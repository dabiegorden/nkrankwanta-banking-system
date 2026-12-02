import { sendOk } from "../libs/api-response.js";
import { listDevices, setDeviceStatus } from "../services/device.service.js";
import { ENFORCED_PERMISSIONS, ROLE_LABELS } from "../libs/access.js";
import {
  changeUserStatus,
  getUserDetails,
  listUsers,
  provisionUser,
  resendOnboarding,
  revokeUserSessions,
  updateUserDetails,
} from "../services/user-management.service.js";

/** Administrator-only portal account management (identities, not banking records). */
const actorContext = (req) => ({ actor: req.auth.user, headers: req.headers });

export async function getUsers(req, res) {
  return sendOk(res, await listUsers(req.valid.query));
}

export async function getUser(req, res) {
  return sendOk(res, await getUserDetails(req.valid.params.id));
}

export async function createUser(req, res) {
  return sendOk(res, await provisionUser(req.valid.body, actorContext(req)), 201);
}

export async function patchUser(req, res) {
  return sendOk(res, await updateUserDetails(req.valid.params.id, req.valid.body, actorContext(req)));
}

export async function postUserStatus(req, res) {
  return sendOk(res, await changeUserStatus(req.valid.params.id, req.valid.body, actorContext(req)));
}

export async function postRevokeSessions(req, res) {
  return sendOk(res, await revokeUserSessions(req.valid.params.id, actorContext(req)));
}

export async function postResendOnboarding(req, res) {
  return sendOk(res, await resendOnboarding(req.valid.params.id, actorContext(req)));
}

/** The permissions the server actually enforces, for the read-only Roles page. */
export function getPermissions(_req, res) {
  return sendOk(res, { roles: ROLE_LABELS, permissions: ENFORCED_PERMISSIONS });
}

/** Administrator view and control of another user's sign-in devices. */
export const getUserDevices = async (req, res) => sendOk(res, await listDevices(req.valid.params.id));

export async function postUserDeviceStatus(req, res) {
  const { id, deviceId, action } = req.valid.params;
  return sendOk(
    res,
    await setDeviceStatus(id, deviceId, action === "block" ? "blocked" : "active", { actor: req.auth.user, headers: req.headers, reason: req.valid.body?.reason }),
  );
}
