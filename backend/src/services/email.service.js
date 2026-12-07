import { Resend } from "resend";
import { config } from "../config/env.js";
import { emailTemplates } from "./email.templates.js";

const REQUEST_TIMEOUT_MS = 10_000;
const DEDUPE_TTL_MS = 10 * 60 * 1000;

const resend = config.email.transport === "resend" ? new Resend(config.email.apiKey) : null;
const recentKeys = new Map();
const captured = [];
let failNextCapture = false;

const maskEmail = (email) => {
  const [local = "", domain = ""] = String(email).split("@");
  return `${local.slice(0, 2)}***@${domain}`;
};

function isDuplicate(key) {
  if (!key) return false;
  const now = Date.now();
  for (const [k, expires] of recentKeys) if (expires <= now) recentKeys.delete(k);
  if (recentKeys.has(key)) return true;
  recentKeys.set(key, now + DEDUPE_TTL_MS);
  return false;
}

const withTimeout = (promise) =>
  Promise.race([
    promise,
    new Promise((resolve) =>
      setTimeout(() => resolve({ data: null, error: { name: "timeout", message: "Email provider timed out" } }), REQUEST_TIMEOUT_MS).unref(),
    ),
  ]);

/**
 * Sends one transactional email. Never throws; returns a sanitised outcome.
 * `idempotencyKey` (format `<event>/<entity-id>`) prevents duplicate sends on
 * retry both locally and at Resend.
 *
 * @returns {Promise<{ status: "sent" | "captured" | "duplicate" | "failed", id?: string, reason?: string }>}
 */
export async function sendTemplatedEmail({ to, template, data, idempotencyKey }) {
  const render = emailTemplates[template];
  if (!render) return { status: "failed", reason: "unknown_template" };
  if (isDuplicate(idempotencyKey)) return { status: "duplicate" };

  const message = render(data);

  if (config.email.transport === "capture") {
    if (failNextCapture) {
      const reason = failNextCapture === true ? "simulated_provider_error" : failNextCapture;
      failNextCapture = false;
      if (idempotencyKey) recentKeys.delete(idempotencyKey);
      return { status: "failed", reason };
    }
    captured.push({ to, template, subject: message.subject, text: message.text, data, idempotencyKey: idempotencyKey ?? null, at: new Date() });
    return { status: "captured" };
  }

  try {
    const { data: result, error } = await withTimeout(
      resend.emails.send(
        { from: config.email.from, to: [to], subject: message.subject, html: message.html, text: message.text },
        idempotencyKey ? { idempotencyKey } : undefined,
      ),
    );
    if (error) {
      // Allow a later retry with the same key.
      if (idempotencyKey) recentKeys.delete(idempotencyKey);
      console.warn(`[email] ${template} to ${maskEmail(to)} failed: ${error.name ?? "provider_error"}`);
      return { status: "failed", reason: error.name ?? "provider_error" };
    }
    return { status: "sent", id: result?.id };
  } catch (error) {
    if (idempotencyKey) recentKeys.delete(idempotencyKey);
    console.warn(`[email] ${template} to ${maskEmail(to)} failed: ${error?.name ?? "error"}`);
    return { status: "failed", reason: "network_error" };
  }
}

/** Masked email for delivery records and logs. */
export { maskEmail };

/** Test-only view of captured messages (capture transport). */
export const emailOutbox = {
  all: () => [...captured],
  clear: () => {
    captured.length = 0;
    recentKeys.clear();
    failNextCapture = false;
  },
  /** Makes the next captured send report a provider rejection (optionally a Resend error name, e.g. "validation_error", "timeout"). */
  failNext: (reason = true) => {
    failNextCapture = reason;
  },
};
