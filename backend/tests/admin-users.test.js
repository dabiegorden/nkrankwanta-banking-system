// Phase 8B integration tests: Administrator user management, onboarding,
// step-up, origin/CSRF hardening and per-account OTP throttling.
// Isolated, uniquely named test accounts are removed afterwards (append-only
// audit rows remain). Email/SMS use the in-memory capture transport.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Client, setBaseUrl, totpFromUri, wrongCode, useTestDatabase } from "./helpers.js";

process.env.NODE_ENV = "test";
useTestDatabase();
process.env.SMS_ENABLED = "false";
// Honour X-Forwarded-For from loopback so tests can simulate distinct client IPs.
process.env.TRUST_PROXY = "loopback";

const { app } = await import("../src/server.js");
const { db, closeDatabase } = await import("../src/config/db.js");
const schema = await import("../src/models/auth.schema.js");
const { eq, inArray, like, or } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");
const { ACCOUNT_QUOTAS, accountQuotaKey } = await import("../src/middleware/rate-limit.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const pw = () => `Test-${randomBytes(9).toString("base64url")}-pass`;
const ids = {};
const emails = new Set();
let server;

const admin = { name: "Test Admin B", email: `admb-${SUFFIX}@${DOMAIN}`, username: `t_admb_${SUFFIX}`, password: pw(), role: "administrator" };
const staff = { name: "Test Staff", email: `stf-${SUFFIX}@${DOMAIN}`, username: `t_stf_${SUFFIX}`, password: pw(), role: "collector" };
const adminClient = new Client();
const staffClient = new Client();
let adminTotp;
let staffTotp;

const setUser = (id, values) => db.update(schema.user).set(values).where(eq(schema.user.id, id));
const lastEmail = (to, template) => emailOutbox.all().filter((m) => m.to === to && m.template === template).at(-1);

/** Full sign-in: password, then enrollment or challenge. Returns the otpauth URI. */
async function signInFully(client, account, uri) {
  const signIn = await client.post("/api/auth/sign-in/username", { username: account.username, password: account.password });
  assert.equal(signIn.status, 200, signIn.text);
  if (!uri) {
    const enable = await client.post("/api/auth/two-factor/enable", { password: account.password });
    assert.equal(enable.status, 200, enable.text);
    uri = enable.body.totpURI;
  } else {
    assert.equal(signIn.body.twoFactorRedirect, true);
  }
  const verify = await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(uri) });
  assert.equal(verify.status, 200, verify.text);
  return uri;
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  setBaseUrl(`http://127.0.0.1:${server.address().port}`);
  for (const [key, account] of [["admin", admin], ["staff", staff]]) {
    const result = await createProvisionedUser(account);
    assert.equal(result.status, "created");
    ids[key] = result.userId;
    emails.add(account.email);
    await setUser(result.userId, { emailVerified: true });
  }
  adminTotp = await signInFully(adminClient, admin);
  staffTotp = await signInFully(staffClient, staff);
});

after(async () => {
  const userIds = Object.values(ids);
  if (userIds.length) await db.delete(schema.user).where(inArray(schema.user.id, userIds));
  await db.delete(schema.verification).where(like(schema.verification.identifier, `%${SUFFIX}@${DOMAIN}`));
  const keys = [...emails, `nobody-${SUFFIX}@${DOMAIN}`].flatMap((email) => Object.keys(ACCOUNT_QUOTAS).map((kind) => accountQuotaKey(kind, email)));
  await db.delete(schema.rateLimit).where(or(...keys.map((key) => eq(schema.rateLimit.key, key))));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

const provisioned = {};

test("administrator provisions officer, collector and customer accounts without disclosing credentials", async () => {
  emailOutbox.clear();
  for (const role of ["bank_officer", "collector", "customer"]) {
    const body = { name: `New ${role}`, email: `new-${role}-${SUFFIX}@${DOMAIN}`, username: `t_${role.slice(0, 3)}_${SUFFIX}`, role };
    const res = await adminClient.post("/api/v1/admin/users", body);
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.user.role, role);
    assert.equal(res.body.data.user.emailVerified, false);
    assert.equal(res.body.data.user.twoFactorEnabled, false);
    assert.equal(res.body.data.onboardingEmail, "captured");
    assert.doesNotMatch(res.text, /password|hash|secret/i);
    ids[role] = res.body.data.user.id;
    emails.add(body.email);
    provisioned[role] = body;
    const mail = lastEmail(body.email, "accountOnboarding");
    assert.ok(mail, "onboarding email captured");
    assert.match(mail.text, /forgot-password/);
    assert.doesNotMatch(mail.text, /password:\s*\S/i, "no password in the email");
  }
});

test("duplicate identities, client-supplied roles and extra fields are rejected", async () => {
  const base = provisioned.collector;
  const dupEmail = await adminClient.post("/api/v1/admin/users", { ...base, username: `t_dupe_${SUFFIX}` });
  assert.equal(dupEmail.status, 409);
  assert.equal(dupEmail.body.error.code, "DUPLICATE_IDENTITY");
  const dupUsername = await adminClient.post("/api/v1/admin/users", { ...base, email: `dupe-${SUFFIX}@${DOMAIN}`, username: base.username.toUpperCase() });
  assert.equal(dupUsername.status, 409);
  const adminRole = await adminClient.post("/api/v1/admin/users", { ...base, email: `x1-${SUFFIX}@${DOMAIN}`, username: `t_x1_${SUFFIX}`, role: "administrator" });
  assert.equal(adminRole.status, 400);
  const extra = await adminClient.post("/api/v1/admin/users", { ...base, email: `x2-${SUFFIX}@${DOMAIN}`, username: `t_x2_${SUFFIX}`, status: "active", password: pw() });
  assert.equal(extra.status, 400);
  assert.equal(extra.body.error.code, "VALIDATION_ERROR");
});

test("non-administrators and anonymous clients cannot manage users", async () => {
  const body = { name: "Nope", email: `nope-${SUFFIX}@${DOMAIN}`, username: `t_nope_${SUFFIX}`, role: "customer" };
  const asStaff = await staffClient.post("/api/v1/admin/users", body);
  assert.equal(asStaff.status, 403);
  assert.equal(asStaff.body.error.code, "FORBIDDEN");
  assert.equal((await staffClient.get("/api/v1/admin/users")).status, 403);
  const anon = await new Client().post("/api/v1/admin/users", body);
  assert.equal(anon.status, 401);
  assert.equal((await staffClient.get("/api/v1/me")).body.data.user.role, "collector");
});

test("onboarding: recovery sets the password and verifies email; 2FA enrollment still required", async () => {
  const account = provisioned.bank_officer;
  const anon = new Client();
  assert.equal((await anon.post("/api/auth/email-otp/request-password-reset", { email: account.email })).status, 200);
  const otp = lastEmail(account.email, "passwordRecovery").data.code;
  account.password = pw();
  const reset = await anon.post("/api/auth/email-otp/reset-password", { email: account.email, otp, password: account.password });
  assert.equal(reset.status, 200, reset.text);

  const officer = new Client();
  const signIn = await officer.post("/api/auth/sign-in/email", { email: account.email, password: account.password });
  assert.equal(signIn.status, 200, signIn.text);
  const me = await officer.get("/api/v1/me");
  assert.equal(me.body.data.user.role, "bank_officer");
  assert.deepEqual(me.body.data.security, { emailVerified: true, twoFactorEnabled: false, fullAccess: false, nextStep: "enroll_two_factor" });
  account.client = officer;
});

test("administrator lists, filters and views users without secrets", async () => {
  const list = await adminClient.get(`/api/v1/admin/users?search=${SUFFIX}&role=collector&pageSize=5`);
  assert.equal(list.status, 200, list.text);
  assert.ok(list.body.data.users.length >= 2);
  assert.ok(list.body.data.users.every((u) => u.role === "collector"));
  assert.equal(list.body.data.pageSize, 5);
  assert.doesNotMatch(list.text, /password|"secret"|token|backupCodes/i);
  const invalid = await adminClient.get("/api/v1/admin/users?pageSize=500");
  assert.equal(invalid.status, 400);

  const detail = await adminClient.get(`/api/v1/admin/users/${ids.bank_officer}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.activeSessions, 1);
  assert.ok(Array.isArray(detail.body.data.recentEvents));
  assert.equal((await adminClient.get("/api/v1/admin/users/does-not-exist")).status, 404);
});

test("administrator updates permitted details only", async () => {
  await setUser(ids.customer, { phoneNumber: "+233241234567", phoneNumberVerified: true });
  const res = await adminClient.req("PATCH", `/api/v1/admin/users/${ids.customer}`, { name: "Renamed Customer", phoneNumber: "0551234567" });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.user.name, "Renamed Customer");
  assert.equal(res.body.data.user.phoneNumberVerified, false, "changed phone is unverified");
  const forbidden = await adminClient.req("PATCH", `/api/v1/admin/users/${ids.customer}`, { role: "administrator" });
  assert.equal(forbidden.status, 400);
  const email = await adminClient.req("PATCH", `/api/v1/admin/users/${ids.customer}`, { email: `z-${SUFFIX}@${DOMAIN}` });
  assert.equal(email.status, 400);
});

test("suspension revokes sessions and blocks sign-in; self-suspension is refused", async () => {
  const officer = provisioned.bank_officer.client;
  const noReason = await adminClient.post(`/api/v1/admin/users/${ids.bank_officer}/status`, { status: "suspended" });
  assert.equal(noReason.status, 400);
  const res = await adminClient.post(`/api/v1/admin/users/${ids.bank_officer}/status`, { status: "suspended", reason: "Test suspension" });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.user.status, "suspended");
  assert.equal(res.body.data.revokedSessions, 1);
  assert.equal((await officer.get("/api/v1/me")).status, 401, "session revoked");
  const blocked = await new Client().post("/api/auth/sign-in/email", { email: provisioned.bank_officer.email, password: provisioned.bank_officer.password });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "ACCOUNT_INACTIVE");

  const self = await adminClient.post(`/api/v1/admin/users/${ids.admin}/status`, { status: "suspended", reason: "Self test" });
  assert.equal(self.status, 409);
  assert.equal(self.body.error.code, "SELF_ACTION_FORBIDDEN");
  const selfRevoke = await adminClient.post(`/api/v1/admin/users/${ids.admin}/revoke-sessions`);
  assert.equal(selfRevoke.status, 409);

  const reactivate = await adminClient.post(`/api/v1/admin/users/${ids.bank_officer}/status`, { status: "active", reason: "Test reactivation" });
  assert.equal(reactivate.status, 200);
});

test("archived accounts are terminal and never deleted", async () => {
  const archive = await adminClient.post(`/api/v1/admin/users/${ids.customer}/status`, { status: "archived", reason: "Test archive" });
  assert.equal(archive.status, 200);
  const revive = await adminClient.post(`/api/v1/admin/users/${ids.customer}/status`, { status: "active", reason: "Test revive" });
  assert.equal(revive.status, 409);
  assert.equal(revive.body.error.code, "INVALID_STATUS_TRANSITION");
  const [row] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, ids.customer));
  assert.ok(row, "archived user still exists");
});

test("another administrator may be deactivated while one active administrator remains", async () => {
  const otherAdmin = { name: "Test Admin C", email: `admc-${SUFFIX}@${DOMAIN}`, username: `t_admc_${SUFFIX}`, password: pw(), role: "administrator" };
  const created = await createProvisionedUser(otherAdmin);
  ids.otherAdmin = created.userId;
  emails.add(otherAdmin.email);
  const res = await adminClient.post(`/api/v1/admin/users/${ids.otherAdmin}/status`, { status: "inactive", reason: "Test admin deactivation" });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.user.status, "inactive");
});

test("administrator revokes another user's sessions and resends onboarding truthfully", async () => {
  const staffMe = await staffClient.get("/api/v1/me");
  assert.equal(staffMe.status, 200);
  const revoke = await adminClient.post(`/api/v1/admin/users/${ids.staff}/revoke-sessions`);
  assert.equal(revoke.status, 200);
  assert.ok(revoke.body.data.revokedSessions >= 1);
  assert.equal((await staffClient.get("/api/v1/me")).status, 401);

  const resend = await adminClient.post(`/api/v1/admin/users/${ids.collector}/resend-onboarding`);
  assert.equal(resend.status, 200);
  assert.equal(resend.body.data.onboardingEmail, "captured");
  const again = await adminClient.post(`/api/v1/admin/users/${ids.collector}/resend-onboarding`);
  assert.equal(again.body.data.onboardingEmail, "duplicate", "no duplicate email within the window");
  emailOutbox.failNext();
  const failing = await adminClient.post(`/api/v1/admin/users/${ids.bank_officer}/resend-onboarding`);
  assert.equal(failing.status, 200);
  assert.equal(failing.body.data.onboardingEmail, "failed", "provider rejection reported truthfully");
  const complete = await adminClient.post(`/api/v1/admin/users/${ids.admin}/resend-onboarding`);
  assert.equal(complete.status, 409);
});

test("sensitive administrative actions require a recent sign-in", async () => {
  await db.update(schema.session).set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) }).where(eq(schema.session.userId, ids.admin));
  const res = await adminClient.post(`/api/v1/admin/users/${ids.collector}/resend-onboarding`);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, "REAUTHENTICATION_REQUIRED");
  assert.equal((await adminClient.get("/api/v1/admin/users")).status, 200, "reading still allowed");

  // Code-only step-up: a wrong code is refused; the current code unlocks the action.
  const wrong = await adminClient.post("/api/v1/me/step-up", { code: "12345" });
  assert.equal(wrong.status, 400);
  const bad = await adminClient.post("/api/v1/me/step-up", { code: totpFromUri(adminTotp) === "000000" ? "111111" : "000000" });
  assert.equal(bad.body.error.code, "INVALID_CODE");
  const ok = await adminClient.post("/api/v1/me/step-up", { code: totpFromUri(adminTotp) });
  assert.equal(ok.status, 200, ok.text);
  const retry = await adminClient.post(`/api/v1/admin/users/${ids.collector}/resend-onboarding`);
  assert.notEqual(retry.body?.error?.code, "REAUTHENTICATION_REQUIRED");
  await signInFully(staffClient, staff, staffTotp); // sessions were revoked by an earlier test
  assert.equal((await staffClient.post("/api/v1/me/step-up", { code: wrongCode(totpFromUri(staffTotp)) })).body.error.code, "INVALID_CODE");
});

test("devices: recorded per browser, listed, and blockable by the owner and administrators", async () => {
  const mine = await staffClient.get("/api/v1/me/devices");
  assert.equal(mine.status, 200);
  const current = mine.body.data.devices.find((d) => d.current);
  assert.ok(current, "current device marked");
  assert.match(current.label, / on |browser/i);
  assert.ok(!JSON.stringify(mine.body).includes("Hash"), "device key hash never returned");
  const self = await staffClient.post(`/api/v1/me/devices/${current.id}/block`);
  assert.equal(self.body.error.code, "CURRENT_DEVICE");

  const listed = await adminClient.get(`/api/v1/admin/users/${ids.staff}/devices`);
  assert.equal(listed.status, 200);
  assert.ok(listed.body.data.devices.some((d) => d.id === current.id));
  assert.equal((await staffClient.get(`/api/v1/admin/users/${ids.admin}/devices`)).status, 403);

  const blocked = await adminClient.post(`/api/v1/admin/users/${ids.staff}/devices/${current.id}/block`, { reason: "Lost laptop" });
  assert.equal(blocked.status, 200, blocked.text);
  assert.ok(blocked.body.data.revokedSessions >= 1);
  assert.equal((await staffClient.get("/api/v1/me")).status, 401, "blocked device sessions are revoked");

  // The blocked browser cannot start a new session, even with the right password and code.
  const signIn = await staffClient.post("/api/auth/sign-in/username", { username: staff.username, password: staff.password });
  assert.equal(signIn.status, 403, signIn.text);
  assert.equal(signIn.body.code, "DEVICE_BLOCKED");
  assert.ok(!staffClient.jar.has("nkb.two_factor"), "no 2FA challenge is issued to a blocked device");
  assert.equal((await staffClient.get("/api/v1/me")).status, 401);

  assert.equal((await adminClient.post(`/api/v1/admin/users/${ids.staff}/devices/${current.id}/unblock`)).status, 200);
  await signInFully(staffClient, staff, staffTotp);
  assert.equal((await staffClient.get("/api/v1/me")).status, 200);
});

test("security events are filterable and contain no secrets", async () => {
  const res = await adminClient.get(`/api/v1/admin/security-events?category=admin&limit=20`);
  assert.equal(res.status, 200, res.text);
  assert.ok(res.body.data.events.length > 0);
  assert.ok(res.body.data.events.every((e) => e.event.startsWith("admin.")));
  assert.equal(typeof res.body.data.hasMore, "boolean");
  assert.doesNotMatch(res.text, new RegExp(admin.password));
  const mine = await adminClient.get(`/api/v1/admin/security-events?actorUserId=${ids.admin}&outcome=denied`);
  assert.ok(mine.body.data.events.some((e) => e.metadata.reason === "SELF_ACTION_FORBIDDEN"));
  assert.equal((await adminClient.get("/api/v1/admin/security-events?category=bogus")).status, 400);
  const perms = await adminClient.get("/api/v1/admin/permissions");
  assert.ok(perms.body.data.permissions.some((p) => p.id === "admin.users.provision"));
});

test("untrusted origins cannot sign out or act with cookies", async () => {
  const evil = await adminClient.post("/api/auth/sign-out", {}, { origin: "https://evil.example" });
  assert.equal(evil.status, 403);
  assert.equal(evil.body.error.code, "INVALID_ORIGIN");
  const noOrigin = await adminClient.post("/api/auth/sign-out", {}, { origin: null });
  assert.equal(noOrigin.status, 403, "cookie-bearing request without Origin is refused");
  const nullOrigin = await adminClient.post("/api/v1/admin/users", {}, { origin: "null" });
  assert.equal(nullOrigin.status, 403);
  const evilReferer = await adminClient.post("/api/auth/sign-out", {}, { origin: null, headers: { Referer: "https://evil.example/page" } });
  assert.equal(evilReferer.status, 403);
  assert.equal((await adminClient.get("/api/v1/me")).status, 200, "session survived");
  // Cookie-less API tools (e.g. Postman) without Origin are unaffected.
  const tool = await new Client().post("/api/auth/sign-in/email", { email: admin.email, password: "Wrong-password-123" }, { origin: null });
  assert.equal(tool.status, 401);
});

test("recovery codes are throttled per account across IP addresses, identically for unknown addresses", async () => {
  for (const [k, email] of [provisioned.collector.email, `nobody-${SUFFIX}@${DOMAIN}`].entries()) {
    const statuses = [];
    for (let i = 0; i < ACCOUNT_QUOTAS["password-reset"].limit + 1; i++) {
      const res = await new Client().post("/api/auth/email-otp/request-password-reset", { email: email.toUpperCase() }, { headers: { "X-Forwarded-For": `198.51.${k}.${i + 1}` } });
      statuses.push(res.status);
      if (res.status === 429) assert.equal(res.body.code, "RATE_LIMITED");
    }
    assert.deepEqual(statuses, [...Array(ACCOUNT_QUOTAS["password-reset"].limit).fill(200), 429]);
  }
});

test("verification resend stays generic when the provider rejects delivery", async () => {
  emailOutbox.clear();
  emailOutbox.failNext();
  const res = await new Client().post("/api/auth/email-otp/send-verification-otp", { email: provisioned.collector.email, type: "email-verification" }, { headers: { "X-Forwarded-For": "203.0.113.9" } });
  assert.equal(res.status, 200);
  const events = await adminClient.get("/api/v1/admin/security-events?category=email&outcome=failure&limit=5");
  assert.ok(events.body.data.events.some((e) => e.event === "email.verification_delivery"));
  const cooldown = await new Client().post("/api/auth/email-otp/send-verification-otp", { email: provisioned.collector.email, type: "email-verification" }, { headers: { "X-Forwarded-For": "203.0.113.10" } });
  assert.equal(cooldown.status, 429, "per-account cooldown applies from a different IP");
});
