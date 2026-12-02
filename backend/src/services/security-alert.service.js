import { config } from "../config/env.js";
import { requestInfo } from "./audit.service.js";
import { sendTemplatedEmail } from "./email.service.js";
import { sendSms } from "./sms.service.js";
import { smsTemplates } from "./email.templates.js";

/** Coarse, non-identifying device description from a User-Agent string. */
export function describeDevice(userAgent) {
  if (!userAgent) return undefined;
  const browsers = [
    [/Edg\//, "Microsoft Edge"],
    [/OPR\//, "Opera"],
    [/Chrome\//, "Chrome"],
    [/Firefox\//, "Firefox"],
    [/Safari\//, "Safari"],
    [/PostmanRuntime/, "Postman"],
  ];
  const systems = [
    [/Windows/, "Windows"],
    [/Android/, "Android"],
    [/iPhone|iPad/, "iOS"],
    [/Mac OS X/, "macOS"],
    [/Linux/, "Linux"],
  ];
  const name = browsers.find(([re]) => re.test(userAgent))?.[1] ?? "Unknown browser";
  const os = systems.find(([re]) => re.test(userAgent))?.[1];
  return os ? `${name} on ${os}` : name;
}

/**
 * Sends a security notification by email and, where the account has a
 * verified phone number, by SMS. Delivery problems never throw, so a failed
 * alert cannot leave authentication in an inconsistent state.
 *
 * @param {{ id: string, email: string, phoneNumber?: string | null, phoneNumberVerified?: boolean }} user
 * @param {"loginAlert" | "newDeviceSignIn" | "passwordChanged" | "passwordResetCompleted" | "twoFactorEnabled" | "securityChange"} kind
 * @param {{ dedupeKey: string, headers?: Headers | object, description?: string }} options
 */
export async function notifySecurityEvent(user, kind, { dedupeKey, headers, description, extra }) {
  if (!user?.email) return { email: "skipped", sms: "skipped" };
  if ((kind === "loginAlert" || kind === "newDeviceSignIn") && !config.loginAlertsEnabled) return { email: "disabled", sms: "disabled" };

  const { ipAddress, userAgent } = requestInfo(headers);
  const details = { occurredAt: new Date(), device: describeDevice(userAgent), ipAddress, description, ...extra };

  const emailResult = await sendTemplatedEmail({
    to: user.email,
    template: kind,
    data: details,
    idempotencyKey: `${kind}/${dedupeKey}`,
  });

  let smsStatus = "not_verified";
  if (user.phoneNumber && user.phoneNumberVerified === true) {
    const smsResult = await sendSms({
      to: user.phoneNumber,
      message: smsTemplates[kind](details),
      idempotencyKey: `${kind}/${dedupeKey}`,
    });
    smsStatus = smsResult.status;
  }

  return { email: emailResult.status, sms: smsStatus };
}
