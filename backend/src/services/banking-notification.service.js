import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { user } from "../models/auth.schema.js";
import { sendTemplatedEmail } from "./email.service.js";
import { sendSms } from "./sms.service.js";

/**
 * Post-commit customer notices. Called only after the database transaction
 * succeeded; delivery failures never roll anything back. Idempotency keys
 * (`<event>/<entity>`) stop repeated requests from sending duplicates.
 *
 * Email goes to the linked portal user's verified address, otherwise to the
 * customer's recorded address. SMS is sent only to a portal user's verified
 * phone number (no unverified customer numbers are messaged).
 */
export async function notifyCustomer(customerRow, { template, data, sms, key }) {
  let portal = null;
  if (customerRow.portalUserId) {
    [portal] = await db
      .select({ email: user.email, emailVerified: user.emailVerified, phone: user.phoneNumber, phoneVerified: user.phoneNumberVerified })
      .from(user)
      .where(eq(user.id, customerRow.portalUserId))
      .limit(1);
  }
  const to = portal?.emailVerified ? portal.email : customerRow.email;
  const email = to
    ? (await sendTemplatedEmail({ to, template, data: { name: customerRow.fullName, ...data }, idempotencyKey: key })).status
    : "no_recipient";
  const smsStatus =
    sms && portal?.phone && portal.phoneVerified
      ? (await sendSms({ to: portal.phone, message: sms, idempotencyKey: `sms/${key}` })).status
      : "not_sent";
  return { email, sms: smsStatus };
}

/**
 * Post-commit notice to a staff member (e.g. a Collector about a field
 * assignment). Email only, to the user's verified address; staff phone
 * numbers are not messaged for operational notices.
 */
export async function notifyStaff(userId, { template, data, key }) {
  const [staff] = await db.select({ name: user.name, email: user.email, emailVerified: user.emailVerified, status: user.status }).from(user).where(eq(user.id, userId)).limit(1);
  if (!staff?.emailVerified || staff.status !== "active") return { email: "no_recipient", sms: "not_sent" };
  const { status } = await sendTemplatedEmail({ to: staff.email, template, data: { name: staff.name, ...data }, idempotencyKey: key });
  return { email: status, sms: "not_sent" };
}
