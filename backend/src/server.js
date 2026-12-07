import { pathToFileURL } from "node:url";
import compression from "compression";
import express from "express";
import { toNodeHandler } from "better-auth/node";
import { config } from "./config/env.js";
import { checkDatabase, closeDatabase } from "./config/db.js";
import { auth } from "./libs/auth.js";
import {
  corsPolicy,
  rejectUntrustedOrigin,
  requestContext,
  securityHeaders,
} from "./middleware/security.js";
import { apiLimiter, authRouteLimiters } from "./middleware/rate-limit.js";
import { errorHandler, notFound } from "./middleware/error.js";
import routes from "./routes/index.js";
import { ensureDeviceKey } from "./services/device.service.js";
import {
  startDeliveryWorker,
  stopDeliveryWorker,
} from "./services/banking-notification.service.js";
import {
  startReminderScheduler,
  stopReminderScheduler,
} from "./services/reminder.service.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const app = express();

app.disable("x-powered-by");
app.set("trust proxy", config.trustProxy);

app.use(requestContext);
app.use(securityHeaders);
app.use(corsPolicy);
app.use("/api", rejectUntrustedOrigin);
app.use("/api", apiLimiter);
for (const [path, ...limiters] of authRouteLimiters)
  app.use(`/api/auth${path}`, ...limiters);

// Better Auth must receive the raw request body, so it is mounted before any
// body parser (Express 5 wildcard syntax).
app.use("/api/auth", ensureDeviceKey);
app.all("/api/auth/{*any}", toNodeHandler(auth));

app.use(compression());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

app.use("/api", routes);
// Unknown API paths stay JSON 404s instead of falling through to the web app.
app.use("/api", notFound);

// Single-domain production: serve the built frontend, and index.html for client-side routes.
if (config.isProduction) {
  const frontendDist = path.join(__dirname, "../../frontend/dist");
  app.use(express.static(frontendDist));
  app.get("/{*splat}", (_req, res) => {
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

app.use(notFound);
app.use(errorHandler);

async function start() {
  if (!(await checkDatabase())) {
    console.error("[server] Database connection failed. Check DATABASE_URL.");
    process.exit(1);
  }
  const server = app.listen(config.port, () => {
    console.log(
      `[server] ${config.appName} API listening on port ${config.port} (${config.env})`,
    );
  });
  // Opt-in background work (never under tests): notification retries and scheduled reminders.
  if (startDeliveryWorker())
    console.log("[server] Notification delivery worker enabled");
  if (startReminderScheduler())
    console.log("[server] Scheduled reminders enabled");
  const shutdown = () => {
    stopDeliveryWorker();
    stopReminderScheduler();
    server.close(async () => {
      await closeDatabase().catch(() => {});
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  start();
}
