// Phase 9A integration tests: customers, KYC, bank accounts, portal linking,
// record-level scope and the banking audit trail. Uniquely named test users
// and records are removed afterwards (append-only audit rows remain).
// Email/SMS use the in-memory capture transport; no real messages are sent.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Client, ORIGIN, setBaseUrl, totpFromUri, useTestDatabase } from "./helpers.js";

process.env.NODE_ENV = "test";
useTestDatabase();
process.env.SMS_ENABLED = "false";
process.env.TRUST_PROXY = "loopback";

const { app } = await import("../src/server.js");
const { db, closeDatabase } = await import("../src/config/db.js");
const schema = await import("../src/models/index.js");
const { and, eq, inArray, like, or, sql } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { smsOutbox } = await import("../src/services/sms.service.js");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const pw = () => `Test-${randomBytes(9).toString("base64url")}-pass`;
const ids = {};
const customerIds = new Set();
let server;

/** Each request comes from a distinct simulated IP so per-IP limits do not interfere. */
class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.90.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
  patch = (p, b) => this.req("PATCH", p, b);
  /** Raw image upload (the shared helper only sends JSON). */
  async upload(path, buffer, type) {
    const res = await fetch(Client.base + path, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "), "Content-Type": type, "X-Forwarded-For": "10.91.0.1" },
      body: buffer,
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, body, text };
  }
}

// Minimal byte signatures; the memory transport stores them without decoding.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

const account = (key, role, extra = {}) => ({
  name: `T9 ${key} ${SUFFIX}`,
  email: `t9${key}-${SUFFIX}@${DOMAIN}`,
  username: `t9_${key}_${SUFFIX}`,
  password: pw(),
  role,
  ...extra,
});
const people = {
  admin: account("adm", "administrator"),
  officer: account("off", "bank_officer"),
  col1: account("col1", "collector"),
  col2: account("col2", "collector"),
  cust1: account("cus1", "customer", { phoneNumber: "0244000111" }),
  cust2: account("cus2", "customer"),
  cust3: account("cus3", "customer"),
  pending: account("pend", "bank_officer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));
const SIGNED_IN = ["admin", "officer", "col1", "col2", "cust1", "cust2"];

async function signInFully(client, acct) {
  const signIn = await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password });
  assert.equal(signIn.status, 200, signIn.text);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal(enable.status, 200, enable.text);
  const verify = await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) });
  assert.equal(verify.status, 200, verify.text);
}

const customerInput = (key, extra = {}) => ({
  fullName: `T9 Customer ${key} ${SUFFIX}`,
  phone: "0201234567",
  email: `t9c${key}-${SUFFIX}@${DOMAIN}`,
  address: "12 Market Street",
  area: "Central Market",
  occupation: "Trader",
  ...extra,
});
const fullKyc = { idType: "ghana_card", idReference: `GHA-${SUFFIX}-77`, idDocumentRecorded: true, addressConfirmed: true, photoOnFile: true, nextOfKinRecorded: true };

async function register(key, extra) {
  const res = await clients.admin.post("/api/v1/customers", customerInput(key, extra));
  assert.equal(res.status, 201, res.text);
  customerIds.add(res.body.data.customer.id);
  return res.body.data.customer;
}

const state = {};

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  setBaseUrl(`http://127.0.0.1:${server.address().port}`);
  for (const [key, acct] of Object.entries(people)) {
    const result = await createProvisionedUser(acct);
    assert.equal(result.status, "created");
    ids[key] = result.userId;
    await db.update(schema.user).set({ emailVerified: true, ...(key === "cust1" ? { phoneNumberVerified: true } : {}) }).where(eq(schema.user.id, result.userId));
  }
  for (const key of SIGNED_IN) await signInFully(clients[key], people[key]);
  const pending = await clients.pending.post("/api/auth/sign-in/username", { username: people.pending.username, password: people.pending.password });
  assert.equal(pending.status, 200);
});

after(async () => {
  try {
    const cids = [...customerIds];
    if (cids.length) {
      await db.delete(schema.bankAccount).where(inArray(schema.bankAccount.customerId, cids));
      await db.delete(schema.kycDocument).where(inArray(schema.kycDocument.customerId, cids));
      await db.delete(schema.customerKyc).where(inArray(schema.customerKyc.customerId, cids));
      await db.delete(schema.customer).where(inArray(schema.customer.id, cids));
    }
    const userIds = Object.values(ids);
    if (userIds.length) {
      // Users who received in-app notifications keep them (append-only), so only their sessions are removed.
      await db.delete(schema.session).where(inArray(schema.session.userId, userIds));
      await db.delete(schema.user).where(and(inArray(schema.user.id, userIds), sql`not exists (select 1 from user_notification n where n.recipient_user_id = "user"."id")`));
    }
    await db.delete(schema.verification).where(like(schema.verification.identifier, `%${SUFFIX}@${DOMAIN}`));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
  }
});

test("unauthenticated, incomplete-2FA and wrong-role requests are refused", async () => {
  assert.equal((await new TestClient().get("/api/v1/customers")).status, 401);
  const pending = await clients.pending.get("/api/v1/customers");
  assert.equal(pending.status, 403);
  assert.equal(pending.body.error.code, "TWO_FACTOR_ENROLLMENT_REQUIRED");
  assert.equal((await clients.cust1.get("/api/v1/customers")).status, 403);
  assert.equal((await clients.officer.post("/api/v1/customers", customerInput("x"))).status, 403);
  assert.equal((await clients.col1.post("/api/v1/accounts", {})).status, 403);
  assert.equal((await clients.officer.get("/api/v1/customer/me")).status, 403);
});

test("administrator registers customers with server references, validation and idempotency", async () => {
  emailOutbox.clear();
  const requestKey = randomUUID();
  const first = await clients.admin.post("/api/v1/customers", customerInput("a", { requestKey, assignedCollectorId: ids.col1 }));
  assert.equal(first.status, 201, first.text);
  const a = first.body.data.customer;
  customerIds.add(a.id);
  assert.match(a.reference, /^CUS-\d{6}$/);
  assert.equal(a.status, "pending_kyc");
  assert.equal(a.kycStatus, "not_submitted");
  assert.equal(a.phone, "+233201234567");
  assert.equal(a.accountCount, 0);
  assert.equal(first.body.data.notifications.email, "captured");
  assert.ok(emailOutbox.all().some((m) => m.template === "customerRegistered" && m.to === a.email));

  const again = await clients.admin.post("/api/v1/customers", customerInput("a", { requestKey, assignedCollectorId: ids.col1 }));
  assert.equal(again.status, 200);
  assert.equal(again.body.data.duplicate, true);
  assert.equal(again.body.data.customer.id, a.id);

  // Concurrent duplicate submissions create exactly one record.
  const key2 = randomUUID();
  const burst = await Promise.all(Array.from({ length: 4 }, () => clients.admin.post("/api/v1/customers", customerInput("b", { requestKey: key2 }))));
  const burstIds = new Set(burst.map((r) => r.body.data.customer.id));
  assert.equal(burstIds.size, 1);
  assert.equal(burst.filter((r) => r.status === 201).length, 1);
  state.b = burst[0].body.data.customer;
  customerIds.add(state.b.id);

  // Concurrent distinct registrations receive unique references.
  const many = await Promise.all(["c", "d", "e"].map((k) => clients.admin.post("/api/v1/customers", customerInput(k))));
  many.forEach((r) => customerIds.add(r.body.data.customer.id));
  const refs = new Set([a.reference, state.b.reference, ...many.map((r) => r.body.data.customer.reference)]);
  assert.equal(refs.size, 5);
  [state.c, state.d, state.e] = many.map((r) => r.body.data.customer);
  state.a = a;

  const bad = await clients.admin.post("/api/v1/customers", customerInput("z", { phone: "12345", status: "active" }));
  assert.equal(bad.status, 400);
  const notCollector = await clients.admin.post("/api/v1/customers", customerInput("z", { assignedCollectorId: ids.officer }));
  assert.equal(notCollector.status, 400);
  assert.ok(notCollector.body.error.fields.collectorId);
});

test("administrator updates permitted fields only", async () => {
  const res = await clients.admin.patch(`/api/v1/customers/${state.a.id}`, { occupation: "Seamstress", gender: "female", dateOfBirth: "1990-05-01" });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.customer.occupation, "Seamstress");
  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.a.id}`, { reference: "CUS-999999" })).status, 400);
  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.a.id}`, { dateOfBirth: "2999-01-01" })).status, 400);
});

test("KYC documents: Bank Officers upload validated images; only KYC staff can view them", async () => {
  const id = state.a.id;
  const url = (kind) => `/api/v1/customers/${id}/kyc/documents/${kind}`;
  assert.equal((await clients.officer.upload(url("id_front"), Buffer.from("hello"), "text/plain")).status, 415);
  assert.equal((await clients.officer.upload(url("id_front"), PNG, "image/jpeg")).body.error.fields.file, "The file is not a valid image.");
  assert.equal((await clients.officer.upload(url("selfie"), JPEG, "image/jpeg")).status, 400);
  assert.equal((await clients.admin.upload(url("id_front"), JPEG, "image/jpeg")).status, 403);
  assert.equal((await clients.col1.upload(url("id_front"), JPEG, "image/jpeg")).status, 403);
  assert.equal((await clients.officer.upload(url("id_front"), Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]), "image/jpeg")).status, 413);

  const front = await clients.officer.upload(url("id_front"), JPEG, "image/jpeg");
  assert.equal(front.status, 201, front.text);
  assert.equal(front.body.data.document.kind, "id_front");
  assert.ok(!("storageKey" in front.body.data.document));
  // Replacing an image supersedes the previous one.
  assert.equal((await clients.officer.upload(url("id_front"), JPEG, "image/jpeg")).status, 201);
  assert.equal((await clients.officer.upload(url("id_back"), PNG, "image/png")).status, 201);

  const early = await clients.officer.patch(`/api/v1/customers/${id}/kyc`, fullKyc);
  assert.equal(early.body.error.code, "KYC_DOCUMENTS_REQUIRED");
  assert.equal((await clients.officer.upload(url("passport_photo"), JPEG, "image/jpeg")).status, 201);

  const list = await clients.admin.get(`/api/v1/customers/${id}/kyc/documents`);
  assert.deepEqual(list.body.data.documents.map((d) => d.kind).sort(), ["id_back", "id_front", "passport_photo"]);
  const photo = list.body.data.documents.find((d) => d.kind === "passport_photo");
  const content = await clients.admin.get(`/api/v1/customers/${id}/kyc/documents/${photo.id}/content`);
  assert.equal(content.status, 200);
  assert.equal(content.headers.get("content-type"), "image/jpeg");
  assert.match(content.headers.get("cache-control"), /no-store/);
  assert.equal((await clients.col1.get(`/api/v1/customers/${id}/kyc/documents`)).status, 403);
  assert.equal((await clients.col1.get(`/api/v1/customers/${id}/kyc/documents/${photo.id}/content`)).status, 403);
  assert.equal((await clients.cust1.get(`/api/v1/customers/${id}/kyc/documents`)).status, 403);
  const detail = await clients.officer.get(`/api/v1/customers/${id}`);
  assert.equal(detail.body.data.documents.length, 3);
});

test("KYC: Officer captures, Administrator verifies; no activation or accounts before; customer emailed", async () => {
  const early = await clients.admin.patch(`/api/v1/customers/${state.a.id}/status`, { status: "active", reason: "Try early" });
  assert.equal(early.body.error.code, "KYC_NOT_VERIFIED");
  const acct = await clients.admin.post("/api/v1/accounts", { customerId: state.a.id, type: "savings" });
  assert.equal(acct.body.error.code, "CUSTOMER_NOT_ELIGIBLE");

  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.a.id}/kyc`, fullKyc)).status, 403, "administrators do not capture KYC");
  const submit = await clients.officer.patch(`/api/v1/customers/${state.a.id}/kyc`, fullKyc);
  assert.equal(submit.status, 200, submit.text);
  assert.equal(submit.body.data.kyc.status, "submitted");
  assert.equal(submit.body.data.kyc.submittedBy, ids.officer);
  assert.ok(!JSON.stringify(submit.body).includes(fullKyc.idReference));
  assert.match(submit.body.data.kyc.idReferenceMasked, /77$/);

  assert.equal((await clients.officer.post(`/api/v1/customers/${state.a.id}/kyc/review`, { decision: "verified", notes: "Own" })).status, 403, "officers do not verify");
  assert.equal((await clients.col1.post(`/api/v1/customers/${state.a.id}/kyc/review`, { decision: "verified", notes: "x" })).status, 403);
  assert.equal((await clients.col1.get(`/api/v1/customers/${state.a.id}/kyc`)).status, 403);

  // Customer B has no documents, so its KYC cannot be submitted.
  assert.equal((await clients.officer.patch(`/api/v1/customers/${state.b.id}/kyc`, fullKyc)).body.error.code, "KYC_DOCUMENTS_REQUIRED");

  emailOutbox.clear();
  const review = await clients.admin.post(`/api/v1/customers/${state.a.id}/kyc/review`, { decision: "verified", notes: "Original card sighted" });
  assert.equal(review.status, 200, review.text);
  assert.equal(review.body.data.kyc.status, "verified");
  assert.equal(review.body.data.kyc.reviewedBy, ids.admin);
  assert.equal(review.body.data.notifications.email, "captured");
  assert.ok(emailOutbox.all().some((m) => m.template === "kycDecision" && m.to === state.a.email));
  assert.equal((await clients.officer.patch(`/api/v1/customers/${state.a.id}/kyc`, fullKyc)).body.error.code, "KYC_ALREADY_VERIFIED");
  assert.equal((await clients.officer.upload(`/api/v1/customers/${state.a.id}/kyc/documents/id_front`, JPEG, "image/jpeg")).body.error.code, "KYC_ALREADY_VERIFIED");

  const activated = await clients.admin.patch(`/api/v1/customers/${state.a.id}/status`, { status: "active", reason: "KYC verified" });
  assert.equal(activated.status, 200, activated.text);
  assert.equal(activated.body.data.customer.status, "active");
  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.a.id}/status`, { status: "active", reason: "again" })).body.error.code, "STATUS_UNCHANGED");
});

test("portal linking: explicit, Customer role only, one-to-one, concurrency-safe", async () => {
  const candidates = await clients.admin.get("/api/v1/customers/portal-candidates", { headers: {} });
  assert.equal(candidates.status, 200);
  const candidateIds = candidates.body.data.users.map((u) => u.id);
  assert.ok(candidateIds.includes(ids.cust1) && !candidateIds.includes(ids.officer));
  assert.equal((await clients.officer.get("/api/v1/customers/portal-candidates")).status, 403);

  assert.equal((await clients.admin.post(`/api/v1/customers/${state.a.id}/portal-link`, { userId: ids.cust1 })).status, 400);
  const wrongRole = await clients.admin.post(`/api/v1/customers/${state.a.id}/portal-link`, { userId: ids.officer, confirm: true });
  assert.equal(wrongRole.body.error.code, "INELIGIBLE_PORTAL_USER");

  const link = await clients.admin.post(`/api/v1/customers/${state.a.id}/portal-link`, { userId: ids.cust1, confirm: true });
  assert.equal(link.status, 200, link.text);
  assert.equal(link.body.data.customer.portalUserId, ids.cust1);
  assert.equal((await clients.admin.post(`/api/v1/customers/${state.b.id}/portal-link`, { userId: ids.cust1, confirm: true })).body.error.code, "PORTAL_USER_ALREADY_LINKED");
  assert.equal((await clients.admin.post(`/api/v1/customers/${state.a.id}/portal-link`, { userId: ids.cust3, confirm: true })).body.error.code, "CUSTOMER_ALREADY_LINKED");

  const race = await Promise.all([state.c, state.d].map((c) => clients.admin.post(`/api/v1/customers/${c.id}/portal-link`, { userId: ids.cust3, confirm: true })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);

  // Provisioning path reuses the password-free onboarding workflow.
  emailOutbox.clear();
  const provision = await clients.admin.post(`/api/v1/customers/${state.e.id}/portal-link`, { provision: { username: `t9_prov_${SUFFIX}` }, confirm: true });
  assert.equal(provision.status, 200, provision.text);
  ids.provisioned = provision.body.data.portalUser.id;
  assert.equal(provision.body.data.onboardingEmail, "captured");
  assert.equal(provision.body.data.portalUser.onboardingComplete, false);
  const onboarding = emailOutbox.all().find((m) => m.template === "accountOnboarding");
  assert.ok(onboarding && !/password:/i.test(onboarding.text));
});

test("accounts open at zero, with unique numbers, idempotency and immutable financial fields", async () => {
  emailOutbox.clear();
  smsOutbox.clear();
  const requestKey = randomUUID();
  const burst = await Promise.all(Array.from({ length: 3 }, () => clients.admin.post("/api/v1/accounts", { customerId: state.a.id, type: "savings", requestKey })));
  assert.equal(burst.filter((r) => r.status === 201).length, 1, burst.map((r) => r.text).join("\n"));
  assert.equal(new Set(burst.map((r) => r.body.data.account.id)).size, 1);
  const savings = burst.find((r) => r.status === 201).body.data;
  assert.match(savings.account.accountNumber, /^NKB\d{8}$/);
  assert.equal(savings.account.currency, "GHS");
  assert.equal(savings.account.openingBalancePesewas, 0);
  assert.equal(savings.account.balancePesewas, 0);
  assert.equal(savings.account.ledgerConnected, true);
  assert.equal(savings.notifications.email, "captured");
  assert.equal(savings.notifications.sms, "captured");
  const mail = emailOutbox.all().find((m) => m.template === "accountOpened");
  assert.ok(mail && !mail.text.includes(savings.account.accountNumber));
  state.savings = savings.account;

  const susu = await clients.admin.post("/api/v1/accounts", { customerId: state.a.id, type: "susu", nickname: "Daily susu" });
  assert.equal(susu.status, 201);
  assert.notEqual(susu.body.data.account.accountNumber, state.savings.accountNumber);
  state.susu = susu.body.data.account;

  assert.equal((await clients.admin.post("/api/v1/accounts", { customerId: randomUUID(), type: "savings" })).status, 400);
  assert.equal((await clients.admin.post("/api/v1/accounts", { customerId: state.a.id, type: "savings", openingBalance: 500000 })).status, 400);
  assert.equal((await clients.admin.post("/api/v1/accounts", { customerId: state.a.id, type: "fixed" })).status, 400);
  for (const body of [{ balance: 100 }, { customerId: state.b.id }, { currency: "USD" }, { accountNumber: "NKB00000001" }]) {
    assert.equal((await clients.admin.patch(`/api/v1/accounts/${state.savings.id}`, body)).status, 400);
  }
  const renamed = await clients.admin.patch(`/api/v1/accounts/${state.savings.id}`, { nickname: "School fees" });
  assert.equal(renamed.body.data.account.nickname, "School fees");
  assert.equal(renamed.body.data.account.accountNumber, state.savings.accountNumber);

  assert.equal((await clients.admin.patch(`/api/v1/accounts/${state.susu.id}/status`, { status: "suspended", reason: "Review" })).status, 200);
  assert.equal((await clients.admin.patch(`/api/v1/accounts/${state.susu.id}/status`, { status: "closed", reason: "Requested" })).status, 200);
  assert.equal((await clients.admin.patch(`/api/v1/accounts/${state.susu.id}/status`, { status: "active", reason: "Reopen" })).body.error.code, "INVALID_STATUS_TRANSITION");
  assert.equal((await clients.officer.patch(`/api/v1/accounts/${state.savings.id}/status`, { status: "dormant", reason: "x" })).status, 403);
  const summary = await clients.officer.get(`/api/v1/accounts/${state.savings.id}/summary`);
  assert.equal(summary.body.data.transactions.connected, true);
  assert.equal(summary.body.data.balance.openingBalancePesewas, 0);

  const archive = await clients.admin.patch(`/api/v1/customers/${state.a.id}/status`, { status: "archived", reason: "Test" });
  assert.equal(archive.body.error.code, "OPEN_ACCOUNTS");
});

test("collector sees only assigned customers with minimal fields", async () => {
  const list = await clients.col1.get(`/api/v1/customers?search=${SUFFIX}`);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.data.customers.map((c) => c.id), [state.a.id]);
  const detail = await clients.col1.get(`/api/v1/customers/${state.a.id}`);
  assert.equal(detail.status, 200);
  for (const field of ["email", "kycStatus", "portalUserId", "dateOfBirth"]) assert.ok(!(field in detail.body.data.customer), field);
  assert.ok(!("kyc" in detail.body.data));
  assert.ok(detail.body.data.accounts.every((a) => !("openingBalancePesewas" in a) && !("createdBy" in a)));

  assert.equal((await clients.col2.get(`/api/v1/customers/${state.a.id}`)).status, 404);
  assert.equal((await clients.col2.get(`/api/v1/accounts/${state.savings.id}`)).status, 404);
  assert.equal((await clients.col2.get(`/api/v1/customers/${state.a.id}/accounts`)).status, 404);
  assert.equal((await clients.col2.get(`/api/v1/accounts?search=${SUFFIX}`)).body.data.total, 0);
  assert.equal((await clients.col1.patch(`/api/v1/customers/${state.a.id}`, { occupation: "x" })).status, 403);

  // Reassignment: collector 2 gains customer B; collector 1 is unaffected.
  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.b.id}/collector`, { collectorId: ids.officer })).status, 400);
  assert.equal((await clients.admin.patch(`/api/v1/customers/${state.b.id}/collector`, { collectorId: ids.col2, reason: "Route change" })).status, 200);
  assert.deepEqual((await clients.col2.get(`/api/v1/customers?search=${SUFFIX}`)).body.data.customers.map((c) => c.id), [state.b.id]);
});

test("bank officer reads all records but cannot manage them", async () => {
  const detail = await clients.officer.get(`/api/v1/customers/${state.a.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.kyc.status, "verified");
  assert.ok(!("events" in detail.body.data));
  assert.ok(!JSON.stringify(detail.body).includes(fullKyc.idReference));
  assert.equal((await clients.officer.get(`/api/v1/accounts?customerId=${state.a.id}`)).body.data.total, 2);
  assert.equal((await clients.officer.patch(`/api/v1/customers/${state.a.id}`, { occupation: "x" })).status, 403);
  assert.equal((await clients.officer.post(`/api/v1/customers/${state.b.id}/portal-link`, { userId: ids.cust2, confirm: true })).status, 403);
});

test("customers see only their own linked record and accounts", async () => {
  const me = await clients.cust1.get("/api/v1/customer/me");
  assert.equal(me.body.data.linked, true);
  assert.equal(me.body.data.customer.id, state.a.id);
  assert.ok(!("portalUserId" in me.body.data.customer) && !("registeredBy" in me.body.data.customer));
  const accounts = await clients.cust1.get("/api/v1/customer/accounts");
  assert.deepEqual(accounts.body.data.accounts.map((a) => a.id).sort(), [state.savings.id, state.susu.id].sort());
  assert.ok(accounts.body.data.accounts.every((a) => a.balancePesewas === 0 && a.ledgerConnected === true && !("createdBy" in a)));
  assert.equal((await clients.cust1.get(`/api/v1/customer/accounts/${state.savings.id}`)).status, 200);
  assert.equal((await clients.cust1.get(`/api/v1/customers/${state.a.id}`)).status, 403);
  assert.equal((await clients.cust1.get(`/api/v1/accounts/${state.savings.id}`)).status, 403);

  const unlinked = await clients.cust2.get("/api/v1/customer/me");
  assert.deepEqual(unlinked.body.data, { linked: false, customer: null });
  assert.equal((await clients.cust2.get("/api/v1/customer/accounts")).body.error.code, "CUSTOMER_NOT_LINKED");
  assert.equal((await clients.cust2.get(`/api/v1/customer/accounts/${state.savings.id}`)).status, 404);
});

test("search, filtering, sorting and pagination are server-side and validated", async () => {
  const all = await clients.admin.get(`/api/v1/customers?search=${SUFFIX}&sort=name`);
  assert.equal(all.body.data.total, 5);
  const names = all.body.data.customers.map((c) => c.fullName);
  assert.deepEqual(names, [...names].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())));
  const page2 = await clients.admin.get(`/api/v1/customers?search=${SUFFIX}&pageSize=2&page=2&sort=reference`);
  assert.equal(page2.body.data.customers.length, 2);
  assert.equal((await clients.admin.get(`/api/v1/customers?search=${SUFFIX}&status=active`)).body.data.total, 1);
  assert.equal((await clients.admin.get(`/api/v1/customers?search=${SUFFIX}&kycStatus=verified`)).body.data.total, 1);
  assert.equal((await clients.admin.get(`/api/v1/customers?search=${SUFFIX}&kycStatus=not_submitted`)).body.data.total, 4);
  assert.equal((await clients.admin.get(`/api/v1/accounts?search=${SUFFIX}&type=susu&status=closed`)).body.data.total, 1);
  assert.equal((await clients.admin.get("/api/v1/customers?pageSize=1000")).status, 400);
  assert.equal((await clients.admin.get("/api/v1/customers?status=deleted")).status, 400);
  assert.equal((await clients.admin.get("/api/v1/customers/not-a-uuid")).status, 404);
});

test("banking audit events are recorded, sanitized and append-only", async () => {
  const rows = await db.select().from(schema.bankingAuditEvent).where(or(eq(schema.bankingAuditEvent.entityId, state.a.id), eq(schema.bankingAuditEvent.entityId, state.savings.id)));
  const actions = new Set(rows.map((r) => r.action));
  for (const action of ["customer.register", "customer.update", "kyc.document_upload", "kyc.document_view", "kyc.submit", "kyc.review", "customer.status_change", "customer.portal_link", "account.open", "account.update"]) {
    assert.ok(actions.has(action), action);
  }
  assert.ok(rows.every((r) => r.correlationId && r.actorRole));
  assert.ok(!JSON.stringify(rows).includes(fullKyc.idReference));
  await assert.rejects(db.update(schema.bankingAuditEvent).set({ result: "x" }).where(eq(schema.bankingAuditEvent.id, rows[0].id)));
  await assert.rejects(db.delete(schema.bankingAuditEvent).where(eq(schema.bankingAuditEvent.id, rows[0].id)));
  await assert.rejects(db.update(schema.bankAccount).set({ customerId: state.b.id }).where(eq(schema.bankAccount.id, state.savings.id)));

  const adminView = await clients.admin.get(`/api/v1/customers/${state.a.id}`);
  assert.ok(adminView.body.data.events.length >= 5);
});

test("suspension applies to accounts, not customers; only records made in error can be deleted", async () => {
  const suspendCustomer = await clients.admin.patch(`/api/v1/customers/${state.c.id}/status`, { status: "suspended", reason: "Not allowed" });
  assert.equal(suspendCustomer.status, 400, "customer records cannot be suspended");

  const del = (path, body, client = clients.admin) => client.req("DELETE", path, body);
  assert.equal((await del(`/api/v1/customers/${state.d.id}`, {})).status, 400, "a reason is required");
  assert.equal((await del(`/api/v1/customers/${state.d.id}`, { reason: "Duplicate" }, clients.officer)).status, 403);
  const withAccounts = await del(`/api/v1/customers/${state.a.id}`, { reason: "Duplicate" });
  assert.equal(withAccounts.body.error.code, "CUSTOMER_HAS_ACCOUNTS");

  const removed = await del(`/api/v1/customers/${state.d.id}`, { reason: "Registered twice by mistake" });
  assert.equal(removed.status, 200, removed.text);
  assert.equal((await clients.admin.get(`/api/v1/customers/${state.d.id}`)).status, 404);

  assert.equal((await del(`/api/v1/accounts/${state.susu.id}`, { reason: "Opened in error" }, clients.officer)).status, 403);
  const account = await del(`/api/v1/accounts/${state.susu.id}`, { reason: "Opened in error" });
  assert.equal(account.status, 200, account.text);
  assert.equal((await clients.admin.get(`/api/v1/accounts/${state.susu.id}`)).status, 404);

  const events = await db.select().from(schema.bankingAuditEvent).where(inArray(schema.bankingAuditEvent.entityId, [state.d.id, state.susu.id]));
  assert.ok(events.some((e) => e.action === "customer.delete" && e.metadata.reason === "Registered twice by mistake"));
  assert.ok(events.some((e) => e.action === "account.delete"));
  assert.ok(events.some((e) => e.action === "customer.register"), "history of the deleted record is kept");
});
