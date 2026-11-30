// Phase 8A integration tests. Run with `npm test`.
// Uses the development database with isolated, uniquely named test accounts
// (deleted afterwards; append-only audit rows remain). Email and SMS use the
// in-memory capture transport, so no provider is contacted.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";

process.env.NODE_ENV = "test";
process.env.SMS_ENABLED = "false";

const { app } = await import("../src/server.js");
const { db, closeDatabase } = await import("../src/config/db.js");
const schema = await import("../src/models/auth.schema.js");
const { eq, inArray, like } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { smsOutbox, normalizeGhanaPhone, sendSms } = await import("../src/services/sms.service.js");
const { emailTemplates } = await import("../src/services/email.templates.js");
const { createProvisionedUser, provisionInitialAdministrator } = await import("../src/services/provisioning.service.js");

const ORIGIN = "http://localhost:5173";
const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const pw = () => `Test-${randomBytes(9).toString("base64url")}-pass`;

const users = {
  collector: { name: "Test Collector", email: `col-${SUFFIX}@${DOMAIN}`, username: `t_col_${SUFFIX}`, password: pw(), role: "collector", phoneNumber: "024 123 4567" },
  admin: { name: "Test Administrator", email: `adm-${SUFFIX}@${DOMAIN}`, username: `t_adm_${SUFFIX}`, password: pw(), role: "administrator" },
  suspended: { name: "Test Customer", email: `cus-${SUFFIX}@${DOMAIN}`, username: `t_cus_${SUFFIX}`, password: pw(), role: "customer" },
};
const secretsSeen = new Set(Object.values(users).map((u) => u.password));
secretsSeen.add(process.env.BETTER_AUTH_SECRET);

// Capture all console output to prove no secrets are logged.
const logLines = [];
for (const level of ["log", "info", "warn", "error"]) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    logLines.push(args.map(String).join(" "));
    original(...args);
  };
}

let server;
let base;
const ids = {};

// --- helpers --------------------------------------------------------------

class Client {
  jar = new Map();
  async req(method, path, body, { origin = ORIGIN, headers = {} } = {}) {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie();
    for (const raw of setCookies) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (!value || /max-age=0/i.test(raw)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, body: json, text, headers: res.headers, setCookies };
  }
  get = (p, o) => this.req("GET", p, undefined, o);
  post = (p, b = {}, o) => this.req("POST", p, b, o);
}

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP, as an authenticator app computes it from the otpauth URI. */
function totpFromUri(uri) {
  const url = new URL(uri);
  const key = base32Decode(url.searchParams.get("secret"));
  const digits = Number(url.searchParams.get("digits") ?? 6);
  const period = Number(url.searchParams.get("period") ?? 30);
  const algorithm = (url.searchParams.get("algorithm") ?? "SHA1").toLowerCase().replace("-", "");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / period)));
  const h = createHmac(algorithm, key).update(counter).digest();
  const offset = h[h.length - 1] & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

const wrongCode = (code) => (code === "000000" ? "111111" : "000000");
const lastEmail = (to, template) => emailOutbox.all().filter((m) => m.to === to && m.template === template).at(-1);
const setUser = (id, values) => db.update(schema.user).set(values).where(eq(schema.user.id, id));

/** Signs in (no 2FA yet) and enrolls an authenticator; returns the otpauth URI and backup codes. */
async function enroll(client, user) {
  const signIn = await client.post("/api/auth/sign-in/username", { username: user.username, password: user.password });
  assert.equal(signIn.status, 200, signIn.text);
  assert.ok(!signIn.body.twoFactorRedirect);
  const enable = await client.post("/api/auth/two-factor/enable", { password: user.password });
  assert.equal(enable.status, 200, enable.text);
  assert.match(enable.body.totpURI, /^otpauth:\/\/totp\//);
  assert.equal(enable.body.backupCodes.length, 10);
  return { uri: enable.body.totpURI, backupCodes: enable.body.backupCodes };
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [key, user] of Object.entries(users)) {
    const result = await createProvisionedUser(user);
    assert.equal(result.status, "created", JSON.stringify(result));
    ids[key] = result.userId;
  }
  await setUser(ids.admin, { emailVerified: true });
  await setUser(ids.suspended, { emailVerified: true, status: "suspended" });
});

after(async () => {
  const userIds = Object.values(ids);
  if (userIds.length) await db.delete(schema.user).where(inArray(schema.user.id, userIds));
  await db.delete(schema.verification).where(like(schema.verification.identifier, `%${SUFFIX}@${DOMAIN}`));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

// --- tests ----------------------------------------------------------------

const collector = new Client();
let collectorTotp;
let collectorBackupCodes;

test("health endpoint reports database connectivity", async () => {
  const res = await new Client().get("/api/health");
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.ok, res.body.data.database], [true, "connected"]);
  assert.ok(res.headers.get("x-request-id"));
});

test("public registration and client-supplied roles are rejected", async () => {
  const c = new Client();
  const signUp = await c.post("/api/auth/sign-up/email", { name: "x", email: `x-${SUFFIX}@${DOMAIN}`, password: pw(), role: "administrator" });
  assert.equal(signUp.status, 404);
  const update = await c.post("/api/auth/update-user", { role: "administrator", status: "active" });
  assert.equal(update.status, 404);
  const otpSignIn = await c.post("/api/auth/sign-in/email-otp", { email: users.collector.email, otp: "123456" });
  assert.equal(otpSignIn.status, 404);
  const otpType = await c.post("/api/auth/email-otp/send-verification-otp", { email: users.collector.email, type: "sign-in" });
  assert.equal(otpType.status, 400);
});

test("unverified email must be verified by OTP before sign-in", async () => {
  const wrong = await collector.post("/api/auth/sign-in/email", { email: users.collector.email, password: "Wrong-password-123" });
  assert.equal(wrong.status, 401);
  assert.equal(collector.jar.size, 0);

  const blocked = await collector.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "EMAIL_NOT_VERIFIED");
  const mail = lastEmail(users.collector.email, "emailVerification");
  assert.ok(mail, "verification email captured");
  assert.match(mail.data.code, /^\d{6}$/);
  assert.notEqual(mail.data.code, "123456");
  secretsSeen.add(mail.data.code);

  const bad = await collector.post("/api/auth/email-otp/verify-email", { email: users.collector.email, otp: wrongCode(mail.data.code) });
  assert.equal(bad.status, 400);
  const ok = await collector.post("/api/auth/email-otp/verify-email", { email: users.collector.email, otp: mail.data.code });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(collector.jar.size, 0, "verification must not sign the user in");
});

test("password-only session is enrollment-only", async () => {
  const signIn = await collector.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
  assert.equal(signIn.status, 200, signIn.text);
  const sessionCookie = signIn.setCookies.find((c) => c.startsWith("nkb.session_token="));
  assert.ok(sessionCookie);
  assert.match(sessionCookie, /HttpOnly/i);
  assert.match(sessionCookie, /SameSite=Lax/i);

  const me = await collector.get("/api/v1/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.role, "collector");
  assert.deepEqual(me.body.data.security, { emailVerified: true, twoFactorEnabled: false, fullAccess: false, nextStep: "enroll_two_factor" });
  assert.equal(JSON.stringify(me.body).includes("token"), false);

  const protectedRes = await collector.get("/api/v1/admin/security-events");
  assert.equal(protectedRes.status, 403);
  assert.equal(protectedRes.body.error.code, "TWO_FACTOR_ENROLLMENT_REQUIRED");

  const change = await collector.post("/api/auth/change-password", { currentPassword: users.collector.password, newPassword: pw() });
  assert.equal(change.status, 403);
  assert.equal(change.body.code, "TWO_FACTOR_ENROLLMENT_REQUIRED");
  const sessions = await collector.get("/api/auth/list-sessions");
  assert.equal(sessions.status, 403);
});

test("authenticator enrollment requires password and a valid code", async () => {
  const noPassword = await collector.post("/api/auth/two-factor/enable", { password: "Wrong-password-123" });
  assert.equal(noPassword.status, 400);
  await collector.post("/api/auth/sign-out");
  ({ uri: collectorTotp, backupCodes: collectorBackupCodes } = await enroll(collector, users.collector));
  collectorBackupCodes.forEach((c) => secretsSeen.add(c));
  secretsSeen.add(new URL(collectorTotp).searchParams.get("secret"));

  const otpMethod = await collector.post("/api/auth/two-factor/enable", { password: users.collector.password, method: "otp" });
  assert.notEqual(otpMethod.status, 200, "OTP method must not mark 2FA enabled");

  let me = await collector.get("/api/v1/me");
  assert.equal(me.body.data.security.twoFactorEnabled, false, "not enabled before verification");

  const bad = await collector.post("/api/auth/two-factor/verify-totp", { code: wrongCode(totpFromUri(collectorTotp)) });
  assert.equal(bad.status, 401);
  const good = await collector.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(collectorTotp), trustDevice: true });
  assert.equal(good.status, 200, good.text);
  assert.ok(!collector.jar.has("nkb.trust_device"), "trusted-device skipping is disabled");

  me = await collector.get("/api/v1/me");
  assert.equal(me.body.data.security.fullAccess, true);
  assert.ok(lastEmail(users.collector.email, "twoFactorEnabled"), "2FA enabled email captured");
  assert.equal(lastEmail(users.collector.email, "loginAlert"), undefined, "no login alert for enrollment");

  const reenable = await collector.post("/api/auth/two-factor/enable", { password: users.collector.password });
  assert.equal(reenable.status, 400, "cannot silently replace an active authenticator");
});

test("role checks use the server-side role", async () => {
  const res = await collector.get("/api/v1/admin/security-events");
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, "FORBIDDEN");
  const session = await collector.get("/api/auth/get-session");
  assert.equal(session.body.user.role, "collector");
});

test("sign out ends the session", async () => {
  const out = await collector.post("/api/auth/sign-out");
  assert.equal(out.status, 200);
  const me = await collector.get("/api/v1/me");
  assert.equal(me.status, 401);
  assert.equal(me.body.error.code, "UNAUTHENTICATED");
});

test("subsequent sign-in requires the TOTP challenge; alert sent only after it", async () => {
  await setUser(ids.collector, { phoneNumberVerified: true });
  emailOutbox.clear();
  smsOutbox.clear();

  const signIn = await collector.post("/api/auth/sign-in/username", { username: users.collector.username.toUpperCase(), password: users.collector.password });
  assert.equal(signIn.status, 200, signIn.text);
  assert.equal(signIn.body.twoFactorRedirect, true);
  assert.ok(!collector.jar.has("nkb.session_token"), "no session before the second factor");
  assert.ok(collector.jar.has("nkb.two_factor"));
  assert.equal((await collector.get("/api/v1/me")).status, 401);
  assert.equal(lastEmail(users.collector.email, "loginAlert"), undefined);

  const bad = await collector.post("/api/auth/two-factor/verify-totp", { code: wrongCode(totpFromUri(collectorTotp)) });
  assert.equal(bad.status, 401);
  const good = await collector.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(collectorTotp) });
  assert.equal(good.status, 200, good.text);
  assert.equal((await collector.get("/api/v1/me")).body.data.security.fullAccess, true);

  assert.equal(emailOutbox.all().filter((m) => m.template === "loginAlert").length, 1);
  const sms = smsOutbox.all();
  assert.equal(sms.length, 1);
  assert.equal(sms[0].to, "+233241234567");
  assert.doesNotMatch(sms[0].message, /\d{6}(?!\d)|password/i);
});

test("backup codes work once only", async () => {
  await collector.post("/api/auth/sign-out");
  const code = collectorBackupCodes[0];
  for (const expected of [200, 401]) {
    const c = new Client();
    const signIn = await c.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
    assert.equal(signIn.body.twoFactorRedirect, true);
    const res = await c.post("/api/auth/two-factor/verify-backup-code", { code });
    assert.equal(res.status, expected, res.text);
  }
});

test("change-password always revokes other sessions", async () => {
  const [a, b] = [new Client(), new Client()];
  for (const c of [a, b]) {
    await c.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
    const v = await c.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(collectorTotp) });
    assert.equal(v.status, 200, v.text);
  }
  const weak = await a.post("/api/auth/change-password", { currentPassword: users.collector.password, newPassword: "short" });
  assert.equal(weak.status, 400);
  const newPassword = pw();
  secretsSeen.add(newPassword);
  const res = await a.post("/api/auth/change-password", { currentPassword: users.collector.password, newPassword, revokeOtherSessions: false });
  assert.equal(res.status, 200, res.text);
  users.collector.password = newPassword;
  assert.equal((await b.get("/api/v1/me")).status, 401, "other session revoked");
  assert.ok(lastEmail(users.collector.email, "passwordChanged"));
  await a.post("/api/auth/sign-out");
});

test("password recovery: generic, single-use, expiring, revokes sessions, keeps 2FA", async () => {
  const live = new Client();
  await live.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
  await live.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(collectorTotp) });
  assert.equal((await live.get("/api/v1/me")).status, 200);

  const anon = new Client();
  emailOutbox.clear();
  const unknown = await anon.post("/api/auth/email-otp/request-password-reset", { email: `nobody-${SUFFIX}@${DOMAIN}` });
  assert.equal(unknown.status, 200);
  assert.equal(emailOutbox.all().length, 0);

  const known = await anon.post("/api/auth/email-otp/request-password-reset", { email: users.collector.email });
  assert.equal(known.status, 200);
  assert.deepEqual(known.body, unknown.body, "identical response for unknown accounts");
  const otp = lastEmail(users.collector.email, "passwordRecovery").data.code;
  secretsSeen.add(otp);

  const check = await anon.post("/api/auth/email-otp/check-verification-otp", { email: users.collector.email, otp: wrongCode(otp), type: "forget-password" });
  assert.equal(check.status, 400);
  const weak = await anon.post("/api/auth/email-otp/reset-password", { email: users.collector.email, otp, password: "short-pass" });
  assert.equal(weak.status, 400);

  const newPassword = pw();
  secretsSeen.add(newPassword);
  const reset = await anon.post("/api/auth/email-otp/reset-password", { email: users.collector.email, otp, password: newPassword });
  assert.equal(reset.status, 200, reset.text);
  assert.equal(anon.jar.size, 0, "reset does not sign in");
  assert.equal((await live.get("/api/v1/me")).status, 401, "existing sessions revoked");
  assert.ok(lastEmail(users.collector.email, "passwordResetCompleted"));

  const replay = await anon.post("/api/auth/email-otp/reset-password", { email: users.collector.email, otp, password: pw() });
  assert.equal(replay.status, 400, "OTP is single-use");

  const oldPw = await anon.post("/api/auth/sign-in/email", { email: users.collector.email, password: users.collector.password });
  assert.equal(oldPw.status, 401);
  users.collector.password = newPassword;
  const after = await anon.post("/api/auth/sign-in/email", { email: users.collector.email, password: newPassword });
  assert.equal(after.body.twoFactorRedirect, true, "2FA still required after reset");

  // Expiry: age the stored OTP past its lifetime.
  await anon.post("/api/auth/email-otp/request-password-reset", { email: users.collector.email });
  const otp2 = lastEmail(users.collector.email, "passwordRecovery").data.code;
  secretsSeen.add(otp2);
  await db
    .update(schema.verification)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(schema.verification.identifier, `forget-password-otp-${users.collector.email}`));
  const expired = await anon.post("/api/auth/email-otp/reset-password", { email: users.collector.email, otp: otp2, password: pw() });
  assert.equal(expired.status, 400);
});

test("administrator access, session expiry and suspension", async () => {
  const admin = new Client();
  const { uri } = await enroll(admin, users.admin);
  secretsSeen.add(new URL(uri).searchParams.get("secret"));
  assert.equal((await admin.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(uri) })).status, 200);

  const invalid = await admin.get("/api/v1/admin/security-events?limit=1000");
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, "VALIDATION_ERROR");

  const events = await admin.get("/api/v1/admin/security-events?limit=100");
  assert.equal(events.status, 200);
  assert.ok(events.body.data.events.length > 0);
  const serialized = JSON.stringify(events.body);
  for (const secret of secretsSeen) assert.equal(serialized.includes(secret), false, "audit log contains no secrets");

  await setUser(ids.admin, { status: "suspended" });
  const suspended = await admin.get("/api/v1/admin/security-events");
  assert.equal(suspended.status, 403);
  assert.equal(suspended.body.error.code, "ACCOUNT_INACTIVE");
  await setUser(ids.admin, { status: "active" });

  await db.update(schema.session).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.session.userId, ids.admin));
  assert.equal((await admin.get("/api/v1/me")).status, 401, "expired session rejected");
});

test("suspended accounts cannot sign in", async () => {
  const c = new Client();
  const res = await c.post("/api/auth/sign-in/email", { email: users.suspended.email, password: users.suspended.password });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "ACCOUNT_INACTIVE");
  assert.ok(!c.jar.has("nkb.session_token"));
});

test("administrator bootstrap is idempotent and never promotes or overwrites", async () => {
  const [before] = await db.select({ password: schema.account.password }).from(schema.account).where(eq(schema.account.userId, ids.admin));
  const again = await provisionInitialAdministrator({ ...users.admin, password: pw() });
  assert.equal(again.status, "already_provisioned");
  const [afterRow] = await db.select({ password: schema.account.password }).from(schema.account).where(eq(schema.account.userId, ids.admin));
  assert.equal(afterRow.password, before.password, "password not overwritten");

  const other = await provisionInitialAdministrator({ ...users.admin, email: `adm2-${SUFFIX}@${DOMAIN}`, username: `t_adm2_${SUFFIX}` });
  assert.equal(other.status, "administrator_exists");

  const promote = await provisionInitialAdministrator({ ...users.collector, role: "administrator" });
  assert.equal(promote.status, "conflict");
  const [col] = await db.select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, ids.collector));
  assert.equal(col.role, "collector");

  const dup = await createProvisionedUser({ ...users.suspended, username: `t_x_${SUFFIX}` });
  assert.equal(dup.status, "conflict");
  const weak = await createProvisionedUser({ ...users.suspended, email: `w-${SUFFIX}@${DOMAIN}`, username: `t_w_${SUFFIX}`, password: "short" });
  assert.equal(weak.status, "invalid");
  const missing = await provisionInitialAdministrator({ name: "", email: "", username: "", password: "" });
  assert.equal(missing.status, "missing_configuration");
});

test("origin and CORS policy", async () => {
  const c = new Client();
  const evil = await c.post("/api/auth/sign-in/email", { email: users.admin.email, password: users.admin.password }, { origin: "https://evil.example" });
  assert.equal(evil.status, 403);
  assert.equal(evil.body.error.code, "INVALID_ORIGIN");
  assert.equal(c.jar.size, 0);
  const evilWithCookie = await c.post("/api/auth/change-password", {}, { origin: "https://evil.example", headers: { Cookie: "nkb.session_token=x" } });
  assert.equal(evilWithCookie.status, 403);
  const preflightBad = await fetch(`${base}/api/v1/me`, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" } });
  assert.equal(preflightBad.headers.get("access-control-allow-origin"), null);
  const preflightOk = await fetch(`${base}/api/v1/me`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "GET" } });
  assert.equal(preflightOk.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(preflightOk.headers.get("access-control-allow-credentials"), "true");
});

test("safe error responses", async () => {
  const c = new Client();
  const missing = await c.get("/api/does-not-exist");
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
  const badJson = await c.req("POST", "/api/v1/me", "{not json");
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error.code, "INVALID_JSON");
  assert.doesNotMatch(badJson.text, /at |stack|node_modules/);
});

test("email and SMS services", async () => {
  assert.equal(normalizeGhanaPhone("0241234567"), "+233241234567");
  assert.equal(normalizeGhanaPhone("+233 54 123 4567"), "+233541234567");
  assert.equal(normalizeGhanaPhone("233201234567"), "+233201234567");
  assert.equal(normalizeGhanaPhone("0311234567"), null, "landline rejected");
  assert.equal(normalizeGhanaPhone("12345"), null);
  assert.equal((await sendSms({ to: "12345", message: "x" })).status, "invalid_recipient");
  smsOutbox.clear();
  assert.equal((await sendSms({ to: "0241234567", message: "Test", idempotencyKey: "k1" })).status, "captured");
  assert.equal((await sendSms({ to: "0241234567", message: "Test", idempotencyKey: "k1" })).status, "duplicate");
  const html = emailTemplates.securityChange({ description: "<script>x</script>", occurredAt: new Date() }).html;
  assert.ok(html.includes("&lt;script&gt;") && !html.includes("<script>"));
});

test("failed sign-ins are rate limited with retry information", async () => {
  const c = new Client();
  let limited;
  for (let i = 0; i < 7 && !limited; i++) {
    const res = await c.post("/api/auth/sign-in/email", { email: users.collector.email, password: "Wrong-password-123" });
    if (res.status === 429) limited = res;
  }
  assert.ok(limited, "429 returned");
  assert.equal(limited.body.error.code, "RATE_LIMITED");
  assert.ok(limited.headers.get("ratelimit") || limited.headers.get("retry-after"));
});

test("logs contain no secrets", () => {
  const output = logLines.join("\n");
  for (const secret of secretsSeen) assert.equal(output.includes(secret), false);
});
