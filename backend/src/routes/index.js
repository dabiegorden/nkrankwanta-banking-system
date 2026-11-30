import { Router } from "express";
import { z } from "zod";
import { getHealth } from "../controllers/health.controller.js";
import { getCurrentUser } from "../controllers/me.controller.js";
import { listSecurityEvents } from "../controllers/security-events.controller.js";
import { authenticate, protect, requireActiveAccount } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

router.get("/health", getHealth);

// Session information is available during 2FA enrollment; everything else
// under /v1 uses the full protect() chain.
router.get("/v1/me", authenticate, requireActiveAccount, getCurrentUser);

router.get(
  "/v1/admin/security-events",
  protect("administrator"),
  validate(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).strict()),
  listSecurityEvents,
);

export default router;
