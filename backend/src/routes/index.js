import { Router } from "express";
import { z } from "zod";
import { getHealth } from "../controllers/health.controller.js";
import { getCurrentUser, getMyDevices, postMyDeviceStatus, postStepUp } from "../controllers/me.controller.js";
import { listSecurityEvents } from "../controllers/security-events.controller.js";
import {
  createUser,
  getPermissions,
  getUser,
  getUserDevices,
  getUsers,
  patchUser,
  postResendOnboarding,
  postRevokeSessions,
  postUserDeviceStatus,
  postUserStatus,
} from "../controllers/users.controller.js";
import { ACCOUNT_STATUSES, ROLES } from "../libs/access.js";
import { authenticate, protect, requireActiveAccount, requireRecentAuth } from "../middleware/auth.js";
import { adminActionLimiter, stepUpLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import { provisionInputSchema, statusInputSchema, updateInputSchema } from "../services/user-management.service.js";
import bankingRoutes from "./banking.routes.js";
import { getDeliveries, postRetryDelivery } from "../controllers/notifications.controller.js";
import { getAuditEvents, getSettings, patchSettings } from "../controllers/system.controller.js";
import { auditQuerySchema } from "../services/audit-log.service.js";
import { deliveryListSchema } from "../services/banking-notification.service.js";
import { updateSettingsSchema } from "../services/settings.service.js";

const router = Router();

router.get("/health", getHealth);

// Session information is available during 2FA enrollment; everything else
// under /v1 uses the full protect() chain.
router.get("/v1/me", authenticate, requireActiveAccount, getCurrentUser);

const admin = protect("administrator");
// Every state-changing administrative action also needs a recent sign-in.
const adminAction = [...admin, requireRecentAuth, adminActionLimiter];

const idParams = validate(z.object({ id: z.string().min(1).max(64) }).strict(), "params");

router.get(
  "/v1/admin/security-events",
  admin,
  validate(
    z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).max(10_000).default(0),
        outcome: z.enum(["success", "failure", "denied", "accepted", "skipped"]).optional(),
        category: z.enum(["login", "two_factor", "password", "password_recovery", "email", "session", "access", "account", "admin"]).optional(),
        actorUserId: z.string().min(1).max(64).optional(),
      })
      .strict(),
  ),
  listSecurityEvents,
);

router.get("/v1/admin/permissions", admin, getPermissions);

// Phase 9F: unified read-only audit viewer, notification delivery management and enforced settings.
router.get("/v1/admin/audit-events", admin, validate(auditQuerySchema), getAuditEvents);
router.get("/v1/admin/notification-deliveries", admin, validate(deliveryListSchema), getDeliveries);
router.post("/v1/admin/notification-deliveries/:id/retry", adminAction, validate(z.object({ id: z.uuid() }).strict(), "params"), postRetryDelivery);
router.get("/v1/admin/settings", admin, getSettings);
router.patch("/v1/admin/settings", adminAction, validate(updateSettingsSchema, "body"), patchSettings);

router.get(
  "/v1/admin/users",
  admin,
  validate(
    z
      .object({
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
        search: z.string().trim().max(100).optional().transform((v) => v || undefined),
        role: z.enum(ROLES).optional(),
        status: z.enum(ACCOUNT_STATUSES).optional(),
      })
      .strict(),
  ),
  getUsers,
);
router.post("/v1/admin/users", adminAction, validate(provisionInputSchema, "body"), createUser);
router.get("/v1/admin/users/:id", admin, idParams, getUser);
router.patch("/v1/admin/users/:id", adminAction, idParams, validate(updateInputSchema, "body"), patchUser);
router.post("/v1/admin/users/:id/status", adminAction, idParams, validate(statusInputSchema, "body"), postUserStatus);
router.post("/v1/admin/users/:id/revoke-sessions", adminAction, idParams, postRevokeSessions);
router.post("/v1/admin/users/:id/resend-onboarding", adminAction, idParams, postResendOnboarding);

// Code-only step-up and sign-in device management.
const deviceBody = validate(z.object({ reason: z.string().trim().max(200).optional() }).strict(), "body");
router.post("/v1/me/step-up", protect(), stepUpLimiter, validate(z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }).strict(), "body"), postStepUp);
router.get("/v1/me/devices", protect(), getMyDevices);
router.post(
  "/v1/me/devices/:deviceId/:action",
  protect(),
  requireRecentAuth,
  validate(z.object({ deviceId: z.uuid(), action: z.enum(["block", "unblock"]) }).strict(), "params"),
  deviceBody,
  postMyDeviceStatus,
);
router.get("/v1/admin/users/:id/devices", admin, idParams, getUserDevices);
router.post(
  "/v1/admin/users/:id/devices/:deviceId/:action",
  adminAction,
  validate(z.object({ id: z.string().min(1).max(64), deviceId: z.uuid(), action: z.enum(["block", "unblock"]) }).strict(), "params"),
  deviceBody,
  postUserDeviceStatus,
);

router.use("/v1", bankingRoutes);

export default router;
