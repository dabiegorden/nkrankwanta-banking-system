import { config } from "../config/env.js";

/**
 * Arkesel SMS v2 transactional sender (https://sms.arkesel.com/api/v2/sms/send).
 * Real delivery is opt-in via SMS_ENABLED=true because messages are chargeable.
 * Callers must only pass a verified phone number that belongs to the account.
 */
const ARKESEL_SEND_URL = "https://sms.arkesel.com/api/v2/sms/send";
const REQUEST_TIMEOUT_MS = 10_000;
const DEDUPE_TTL_MS = 10 * 60 * 1000;
const MAX_LENGTH = 459; // three concatenated GSM-7 segments

const recentKeys = new Map();
const captured = [];
let failNextCapture = null;

// Ghana mobile numbers: 0XXXXXXXXX locally, 233XXXXXXXXX internationally.
// The subscriber part is 9 digits starting with 2 or 5.
const GHANA_SUBSCRIBER = /^[25]\d{8}$/;

/**
 * Normalises a Ghanaian mobile number to E.164 ("+233XXXXXXXXX").
 * Returns null when the number is not a valid Ghanaian mobile number.
 */
export function normalizeGhanaPhone(input) {
  if (typeof input !== "string") return null;
  const digits = input.trim().replace(/[\s\-().]/g, "");
  let subscriber;
  if (/^\+233\d{9}$/.test(digits)) subscriber = digits.slice(4);
  else if (/^00233\d{9}$/.test(digits)) subscriber = digits.slice(5);
  else if (/^233\d{9}$/.test(digits)) subscriber = digits.slice(3);
  else if (/^0\d{9}$/.test(digits)) subscriber = digits.slice(1);
  else return null;
  return GHANA_SUBSCRIBER.test(subscriber) ? `+233${subscriber}` : null;
}

/** Arkesel expects international format without the leading "+". */
const toArkeselRecipient = (e164) => e164.slice(1);

export const maskPhone = (e164) => (e164 ? `${e164.slice(0, 6)}****${e164.slice(-2)}` : "");

function isDuplicate(key) {
  if (!key) return false;
  const now = Date.now();
  for (const [k, expires] of recentKeys) if (expires <= now) recentKeys.delete(k);
  if (recentKeys.has(key)) return true;
  recentKeys.set(key, now + DEDUPE_TTL_MS);
  return false;
}

/**
 * Sends one transactional SMS. Never throws; returns a sanitised outcome.
 * @returns {Promise<{ status: "sent" | "captured" | "disabled" | "duplicate" | "invalid_recipient" | "failed", reason?: string }>}
 */
export async function sendSms({ to, message, idempotencyKey }) {
  const recipient = normalizeGhanaPhone(to);
  if (!recipient) return { status: "invalid_recipient" };
  if (typeof message !== "string" || !message.trim()) return { status: "failed", reason: "empty_message" };
  if (config.sms.transport === "disabled") return { status: "disabled" };
  if (isDuplicate(idempotencyKey)) return { status: "duplicate" };

  const body = message.trim().slice(0, MAX_LENGTH);

  if (config.sms.transport === "capture") {
    if (failNextCapture) {
      const reason = failNextCapture;
      failNextCapture = null;
      if (idempotencyKey) recentKeys.delete(idempotencyKey);
      return { status: "failed", reason, ...(reason === "http_429" ? { retryAfterSeconds: 120 } : {}) };
    }
    captured.push({ to: recipient, message: body, at: new Date() });
    return { status: "captured" };
  }

  try {
    const response = await fetch(ARKESEL_SEND_URL, {
      method: "POST",
      headers: { "api-key": config.sms.apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sender: config.sms.senderId, message: body, recipients: [toArkeselRecipient(recipient)] }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.status !== "success") {
      if (idempotencyKey) recentKeys.delete(idempotencyKey);
      console.warn(`[sms] send to ${maskPhone(recipient)} failed: HTTP ${response.status}`);
      const retryAfter = Number(response.headers.get("retry-after"));
      return { status: "failed", reason: `http_${response.status}`, ...(retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}) };
    }
    return { status: "sent" };
  } catch (error) {
    if (idempotencyKey) recentKeys.delete(idempotencyKey);
    // A refused or unresolved connection never reached Arkesel; anything else may have.
    const reason = error?.name === "TimeoutError" ? "timeout" : ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(error?.cause?.code) ? "connect_failed" : "network_error";
    console.warn(`[sms] send to ${maskPhone(recipient)} failed: ${reason}`);
    return { status: "failed", reason };
  }
}

/** Test-only view of captured messages (capture transport). */
export const smsOutbox = {
  all: () => [...captured],
  clear: () => {
    captured.length = 0;
    recentKeys.clear();
    failNextCapture = null;
  },
  /** Makes the next captured send fail with a provider-style reason (e.g. "http_503", "http_401", "timeout"). */
  failNext: (reason = "http_503") => {
    failNextCapture = reason;
  },
};
