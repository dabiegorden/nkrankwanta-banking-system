import { Router } from "express";
import { z } from "zod";
import { getHealth } from "../controllers/health.controller.js";
import { getCurrentUser } from "../controllers/me.controller.js";
import { listSecurityEvents } from "../controllers/security-events.controller.js";
import {
  createUser,
  getPermissions,
  getUser,
  getUsers,
  patchUser,
  postResendOnboarding,
  postRevokeSessions,
  postUserStatus,
} from "../controllers/users.controller.js";
import { ACCOUNT_STATUSES, ROLES } from "../libs/access.js";
import { authenticate, protect, requireActiveAccount, requireRecentAuth } from "../middleware/auth.js";
import { adminActionLimiter } from "../middleware/rate-limit.js";
import { validate } from "../middleware/validate.js";
import { provisionInputSchema, statusInputSchema, updateInputSchema } from "../services/user-management.service.js";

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

export default router;
