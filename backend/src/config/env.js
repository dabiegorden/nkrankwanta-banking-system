import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

// The environment file lives in backend/src/.env. Values already present in
// process.env (for example NODE_ENV=test set by the test runner) win.
dotenv.config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env"),
  quiet: true,
});

const csv = (value) =>
  value
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);

const bool = (fallback) =>
  z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? fallback : value === "true"));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  APP_NAME: z.string().min(1).default("Nkrankwanta Community Bank Management System"),
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: z.url(),
  FRONTEND_URL: z.url(),
  ALLOWED_ORIGINS: z.string().optional(),
  // Express "trust proxy" setting. Leave unset unless the deployment sits
  // behind a known reverse proxy (e.g. "1" for one hop).
  TRUST_PROXY: z.string().optional(),
  // "Keep me signed in" sessions last up to 7 days, extended while in use.
  SESSION_EXPIRES_IN_SECONDS: z.coerce.number().int().min(900).default(7 * 24 * 60 * 60),
  SESSION_UPDATE_AGE_SECONDS: z.coerce.number().int().min(60).default(30 * 60),
  // Sensitive actions need a sign-in or authenticator-code confirmation at most this old.
  RECENT_AUTH_MAX_AGE_SECONDS: z.coerce.number().int().min(300).default(30 * 60),
  RESEND_API_KEY: z.string().min(1),
  RESEND_FROM_EMAIL: z.string().min(3),
  ARKESEL_API_KEY: z.string().min(1),
  ARKESEL_SENDER_ID: z.string().min(1).max(11),
  // SMS is chargeable, so real delivery is opt-in.
  SMS_ENABLED: bool(false),
  LOGIN_ALERTS_ENABLED: bool(true),
  // Private KYC document storage. Without these, uploads are refused (never stored elsewhere).
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  // Phase 9F background work. Both are opt-in and never run under NODE_ENV=test.
  NOTIFICATION_WORKER_ENABLED: bool(false),
  NOTIFICATION_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(3600).default(60),
  NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  REMINDERS_ENABLED: bool(false),
  REMINDER_INTERVAL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  // Database safeguards: no query or open transaction may hang indefinitely.
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600000).default(30000),
  DB_IDLE_TX_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600000).default(60000),
  DB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(900000).default(60000),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  // Report variable names only, never values.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  console.error(`[config] Invalid or missing environment variables:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

const env = parsed.data;

const parseTrustProxy = (value) => {
  if (value === undefined || value === "" || value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};

export const config = Object.freeze({
  env: env.NODE_ENV,
  isProduction: env.NODE_ENV === "production",
  isTest: env.NODE_ENV === "test",
  port: env.PORT,
  appName: env.APP_NAME,
  databaseUrl: env.DATABASE_URL,
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  auth: {
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL.replace(/\/+$/, ""),
    sessionExpiresIn: env.SESSION_EXPIRES_IN_SECONDS,
    sessionUpdateAge: env.SESSION_UPDATE_AGE_SECONDS,
    recentAuthMaxAge: env.RECENT_AUTH_MAX_AGE_SECONDS,
  },
  frontendUrl: env.FRONTEND_URL.replace(/\/+$/, ""),
  allowedOrigins: [...new Set([env.FRONTEND_URL.replace(/\/+$/, ""), ...csv(env.ALLOWED_ORIGINS ?? "")])],
  email: {
    apiKey: env.RESEND_API_KEY,
    from: env.RESEND_FROM_EMAIL,
    // Tests never reach the provider; messages are captured in memory.
    transport: env.NODE_ENV === "test" ? "capture" : "resend",
  },
  sms: {
    apiKey: env.ARKESEL_API_KEY,
    senderId: env.ARKESEL_SENDER_ID,
    transport: env.NODE_ENV === "test" ? "capture" : env.SMS_ENABLED ? "arkesel" : "disabled",
  },
  loginAlertsEnabled: env.LOGIN_ALERTS_ENABLED,
  workers: {
    notificationsEnabled: env.NODE_ENV !== "test" && env.NOTIFICATION_WORKER_ENABLED,
    notificationIntervalMs: env.NOTIFICATION_WORKER_INTERVAL_SECONDS * 1000,
    maxAttempts: env.NOTIFICATION_MAX_ATTEMPTS,
    remindersEnabled: env.NODE_ENV !== "test" && env.REMINDERS_ENABLED,
    reminderIntervalMs: env.REMINDER_INTERVAL_MINUTES * 60_000,
  },
  database: {
    connectTimeoutMs: env.DB_CONNECT_TIMEOUT_MS,
    statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
    idleTransactionTimeoutMs: env.DB_IDLE_TX_TIMEOUT_MS,
    queryTimeoutMs: env.DB_QUERY_TIMEOUT_MS,
  },
  documents: {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
    // Tests keep documents in memory and never reach the provider.
    transport:
      env.NODE_ENV === "test"
        ? "memory"
        : env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
          ? "cloudinary"
          : "disabled",
  },
});
