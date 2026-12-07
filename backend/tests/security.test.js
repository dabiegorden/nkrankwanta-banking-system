// Phase 11 security evaluation: cross-cutting authorization and hardening
// checks that complement the per-module suites. Object-level access (IDOR)
// across roles and across users of the same role, privilege escalation
// through the auth endpoints, API-level invalid transitions, security
// headers, the general rate limit, malformed identifiers, secret leakage and
// audit immutability. Runs only on the disposable Neon test branch
// (TEST_DATABASE_URL); email and SMS use the in-memory capture transports.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Client, setBaseUrl, totpFromUri, useTestDatabase } from "./helpers.js";

process.env.NODE_ENV = "test";
useTestDatabase();
process.env.SMS_ENABLED = "false";
process.env.TRUST_PROXY = "loopback";

const { app } = await import("../src/server.js");
const { db, closeDatabase } = await import("../src/config/db.js");
const schema = await import("../src/models/index.js");
const { eq, inArray } = await import("drizzle-orm");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");
const { accraToday, addIsoDays } = await import("../src/libs/banking-rules.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const ids = {};
const customers = {};
const accounts = {};
const rec = {};
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.97.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
}

const person = (key, role) => ({ name: `T11 ${key} ${SUFFIX}`, email: `t11${key}-${SUFFIX}@${DOMAIN}`, username: `t11_${key}_${SUFFIX}`, password: `Test-${randomBytes(9).toString("base64url")}-pass`, role });
const people = {
  admin: person("adm", "administrator"),
  off1: person("off1", "bank_officer"),
  off2: person("off2", "bank_officer"),
  col1: person("col1", "collector"),
  col2: person("col2", "collector"),
  cust1: person("cus1", "customer"),
  cust2: person("cus2", "customer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));
const data = (res) => res.body?.data;
const code = (res) => res.body?.error?.code;
const today = accraToday();
const statementQuery = `from=${addIsoDays(today, -30)}&to=${today}`;

async function signInFully(client, acct) {
  assert.equal((await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password })).status, 200);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal((await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) })).status, 200);
}

async function makeCustomer(key, collector, portal) {
  const [row] = await db
    .insert(schema.customer)
    .values({ fullName: `T11 Customer ${key} ${SUFFIX}`, phone: "+233201234567", email: `t11c${key}-${SUFFIX}@${DOMAIN}`, address: "4 Station Road", area: "Nkrankwanta Central", status: "active", assignedCollectorId: collector, registeredBy: ids.admin, portalUserId: portal, portalLinkedAt: new Date(), portalLinkedBy: ids.admin })
    .returning();
  await db.insert(schema.customerKyc).values({ customerId: row.id, status: "verified", submittedBy: ids.off1, reviewedBy: ids.admin });
  customers[key] = row;
  const [account] = await db.insert(schema.bankAccount).values({ customerId: row.id, type: "savings", createdBy: ids.admin }).returning();
  accounts[key] = account;
}

async function assignment(customerKey, collectorKey) {
  const res = await clients.admin.post("/api/v1/assignments", { collectorId: ids[collectorKey], customerId: customers[customerKey].id, accountId: accounts[customerKey].id, purpose: "deposit_collection", scheduledFor: today, requestKey: randomUUID() });
  assert.equal(res.status, 201, res.text);
  return data(res).assignment;
}

async function collect(collectorKey, customerKey, amountPesewas, extra = {}) {
  const res = await clients[collectorKey].post("/api/v1/collections", { clientSubmissionId: randomUUID(), customerId: customers[customerKey].id, accountId: accounts[customerKey].id, type: "deposit", amountPesewas, method: "cash", collectedAt: new Date(Date.now() - 600_000).toISOString(), notes: "", ...extra });
  assert.equal(res.status, 201, res.text);
  return data(res).collection;
}

/** A refusal must be 403/404 and must not echo the protected record. */
async function refused(client, path, secrets, label = path) {
  const res = await client.get(path);
  assert.ok([403, 404].includes(res.status), `${label}: expected 403/404, got ${res.status}`);
  for (const s of secrets) assert.ok(!res.text.includes(s), `${label}: response leaks ${s}`);
}
const allowed = async (client, path) => {
  const res = await client.get(path);
  assert.equal(res.status, 200, `${path}: ${res.text}`);
  return res;
};

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  setBaseUrl(`http://127.0.0.1:${server.address().port}`);
  for (const [key, acct] of Object.entries(people)) {
    const result = await createProvisionedUser(acct);
    assert.equal(result.status, "created");
    ids[key] = result.userId;
    await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, result.userId));
  }
  for (const key of Object.keys(people)) await signInFully(clients[key], people[key]);
  await makeCustomer("a", ids.col1, ids.cust1);
  await makeCustomer("b", ids.col2, ids.cust2);
  rec.asgA = await assignment("a", "col1");
  rec.asgB = await assignment("b", "col2");
  rec.cA = await collect("col1", "a", 4_000, { assignmentId: rec.asgA.id });
  rec.cB = await collect("col2", "b", 3_000, { assignmentId: rec.asgB.id });
  assert.match(rec.cA.reference, /^TXN-\d{8}$/);
  assert.match(accounts.a.accountNumber, /\d/);
  assert.equal((await clients.off1.post(`/api/v1/transactions/${rec.cA.id}/approve`, { confirm: true })).status, 200);
  [rec.receiptA] = await db.select().from(schema.financialReceipt).where(eq(schema.financialReceipt.transactionId, rec.cA.id));
  const loan = await clients.admin.post("/api/v1/loans", { customerId: customers.a.id, accountId: accounts.a.id, purpose: "Trading stock", principalPesewas: 120_000, annualRateBps: 2_400, termMonths: 6, submit: true, requestKey: randomUUID() });
  assert.equal(loan.status, 201, loan.text);
  rec.loanA = data(loan).loan;
  [rec.noteCust1] = await db
    .insert(schema.userNotification)
    .values({ eventKey: `t11/${SUFFIX}/${randomUUID()}`, recipientUserId: ids.cust1, category: "transaction", title: "Synthetic notice", message: "Synthetic notice for the access tests." })
    .returning();
});

after(async () => {
  const uids = Object.values(ids);
  if (uids.length) await db.delete(schema.session).where(inArray(schema.session.userId, uids));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("IDOR: Collectors reach only their own allocated records, never another Collector's", async () => {
  const secrets = [customers.a.fullName, rec.cA.reference];
  for (const path of [
    `/api/v1/customers/${customers.a.id}`,
    `/api/v1/customers/${customers.a.id}/accounts`,
    `/api/v1/accounts/${accounts.a.id}`,
    `/api/v1/accounts/${accounts.a.id}/summary`,
    `/api/v1/transactions/${rec.cA.id}`,
    `/api/v1/collections/${rec.cA.id}`,
    `/api/v1/collections/${rec.cA.id}/acknowledgment`,
    `/api/v1/receipts/${rec.receiptA.id}`,
    `/api/v1/assignments/${rec.asgA.id}`,
  ]) {
    await allowed(clients.col1, path);
    await refused(clients.col2, path, secrets, `col2 ${path}`);
    await refused(clients.cust1, path, [], `cust1 ${path}`);
  }
  for (const path of [`/api/v1/accounts/${accounts.a.id}/statement?${statementQuery}`, `/api/v1/loans/${rec.loanA.id}`, `/api/v1/loans/${rec.loanA.id}/schedule`, `/api/v1/customers/${customers.a.id}/kyc`]) {
    await refused(clients.col1, path, [], `col1 ${path}`);
  }
  // Filters naming another Collector's records return nothing of theirs.
  for (const path of [
    `/api/v1/transactions?customerId=${customers.a.id}`,
    `/api/v1/collections?customerId=${customers.a.id}`,
    `/api/v1/assignments?customerId=${customers.a.id}`,
    "/api/v1/receipts",
    "/api/v1/customers",
    `/api/v1/reports/collections?collectorId=${ids.col1}`,
    `/api/v1/reports/collections?collectorId=${ids.col1}&format=csv`,
  ]) {
    const res = await clients.col2.get(path);
    assert.ok(res.status === 200 || res.status === 400, `${path}: ${res.status}`);
    for (const s of secrets) assert.ok(!res.text.includes(s), `col2 ${path} leaks ${s}`);
  }
});

test("IDOR: Customers reach only their own records; staff routes are closed to them", async () => {
  const secrets = [customers.a.fullName, accounts.a.accountNumber, rec.cA.reference];
  for (const path of [`/api/v1/customer/accounts/${accounts.a.id}`, `/api/v1/customer/accounts/${accounts.a.id}/statement?${statementQuery}`, `/api/v1/customer/receipts/${rec.receiptA.id}`, `/api/v1/customer/loans/${rec.loanA.id}`]) {
    await allowed(clients.cust1, path);
    await refused(clients.cust2, path, secrets, `cust2 ${path}`);
  }
  const verify = await clients.cust2.get(`/api/v1/customer/verify?reference=${rec.cA.reference}`);
  assert.ok(!verify.text.includes(customers.a.fullName) && !verify.text.includes(accounts.a.accountNumber), "verification never reveals another customer's record");
  assert.notEqual(data(verify)?.transaction?.id, rec.cA.id);
  for (const path of ["/api/v1/customer/transactions", "/api/v1/customer/receipts", "/api/v1/customer/collections", "/api/v1/customer/loans", "/api/v1/customer/accounts", "/api/v1/customer/me", "/api/v1/notifications"]) {
    const res = await allowed(clients.cust2, path);
    for (const s of [...secrets, rec.noteCust1.id]) assert.ok(!res.text.includes(s), `cust2 ${path} leaks ${s}`);
  }
  // Staff-only record routes are refused to Customers outright.
  for (const path of ["/api/v1/customers", "/api/v1/accounts", "/api/v1/transactions", "/api/v1/loans", "/api/v1/reports", "/api/v1/reconciliation", "/api/v1/exceptions", "/api/v1/assignments"]) {
    assert.equal((await clients.cust1.get(path)).status, 403, path);
  }
});

test("IDOR: notifications are private to their recipient", async () => {
  for (const key of ["cust2", "col1", "off1", "admin"]) {
    const res = await clients[key].req("PATCH", `/api/v1/notifications/${rec.noteCust1.id}/read`, {});
    assert.equal(res.status, 404, `${key}: ${res.text}`);
    const inbox = await clients[key].get("/api/v1/notifications");
    assert.ok(!inbox.text.includes(rec.noteCust1.id), `${key} sees another user's notification`);
  }
  const [row] = await db.select().from(schema.userNotification).where(eq(schema.userNotification.id, rec.noteCust1.id));
  assert.equal(row.readAt, null, "another user's attempt never changes the read state");
  assert.equal((await clients.cust1.req("PATCH", `/api/v1/notifications/${rec.noteCust1.id}/read`, {})).status, 200);
});

test("privilege escalation: roles, status and admin routes cannot be reached through the API", async () => {
  for (const body of [{ role: "administrator" }, { status: "active", role: "bank_officer" }, { phoneNumber: "+233200000000", phoneNumberVerified: true }]) {
    const res = await clients.col1.post("/api/auth/update-user", body);
    assert.notEqual(res.status, 500, res.text);
  }
  const [u] = await db.select().from(schema.user).where(eq(schema.user.id, ids.col1));
  assert.deepEqual([u.role, u.status, u.phoneNumberVerified], ["collector", "active", false], "server-owned fields are unchanged");
  assert.equal(data(await clients.col1.get("/api/v1/me")).user.role, "collector");
  assert.equal((await clients.col1.get("/api/v1/customers?pageSize=5")).status, 200, "the session still works as a Collector only");
  assert.equal((await clients.col1.get("/api/v1/loans")).status, 403);

  for (const path of ["/api/auth/admin/set-role", "/api/auth/admin/create-user", "/api/auth/admin/impersonate-user"]) {
    assert.equal((await clients.col1.post(path, { userId: ids.col1, role: "administrator" })).status, 404, path);
  }
  assert.notEqual((await new TestClient().post("/api/auth/sign-up/email", { email: `t11x-${SUFFIX}@${DOMAIN}`, password: "Test-Password-123456", name: "x" })).status, 200, "public sign-up is disabled");

  const adminOnly = [
    ["GET", "/api/v1/admin/users"],
    ["GET", `/api/v1/admin/users/${ids.col2}`],
    ["GET", "/api/v1/admin/audit-events"],
    ["GET", "/api/v1/admin/settings"],
    ["GET", "/api/v1/admin/notification-deliveries"],
    ["GET", "/api/v1/admin/security-events"],
    ["POST", "/api/v1/admin/users", { name: "x", email: `t11y-${SUFFIX}@${DOMAIN}`, username: `t11y_${SUFFIX}`, role: "bank_officer" }],
    ["POST", `/api/v1/admin/users/${ids.col1}/status`, { status: "active", reason: "Self escalation attempt" }],
    ["POST", `/api/v1/admin/users/${ids.col2}/revoke-sessions`, {}],
    ["PATCH", "/api/v1/admin/settings", { reports: { defaultPeriodDays: 7 } }],
  ];
  for (const key of ["off1", "col1", "cust1"]) {
    for (const [method, path, body] of adminOnly) {
      const res = await clients[key].req(method, path, body);
      assert.equal(res.status, 403, `${key} ${method} ${path}: ${res.status}`);
    }
  }
  assert.equal((await clients.admin.req("PATCH", `/api/v1/admin/users/${ids.off1}`, { role: "administrator" })).status, 400, "roles are not editable");
  const [off] = await db.select().from(schema.user).where(eq(schema.user.id, ids.off1));
  assert.equal(off.role, "bank_officer");
});

test("maker-checker: Administrators and makers cannot approve; decisions are final", async () => {
  // Administrators have no approval path for any reviewed action.
  for (const [path, body] of [
    [`/api/v1/transactions/${rec.cB.id}/approve`, { confirm: true }],
    [`/api/v1/transactions/${rec.cB.id}/reject`, { reason: "Administrator rejection attempt" }],
    [`/api/v1/loans/${rec.loanA.id}/approve`, { confirm: true }],
  ]) {
    assert.equal((await clients.admin.post(path, body)).status, 403, path);
    assert.equal((await clients.col2.post(path, body)).status, 403, `maker ${path}`);
  }
  const [stillPending] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, rec.cB.id));
  assert.equal(stillPending.status, "pending_verification");

  // Invalid transitions through the API: a decided transaction cannot be decided again.
  assert.equal((await clients.off2.post(`/api/v1/transactions/${rec.cA.id}/reject`, { reason: "Attempt to reject an approved item" })).status, 409);
  assert.equal((await clients.off2.post(`/api/v1/transactions/${rec.cA.id}/approve`, { confirm: true })).status, 409, "another officer cannot approve a decided item");
  const rejected = await clients.off1.post(`/api/v1/transactions/${rec.cB.id}/reject`, { reason: "Amount does not match the slip" });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal((await clients.off2.post(`/api/v1/transactions/${rec.cB.id}/approve`, { confirm: true })).status, 409, "a rejected transaction cannot be approved");
  assert.equal((await db.select().from(schema.ledgerJournal).where(eq(schema.ledgerJournal.transactionId, rec.cB.id))).length, 0);

  // A rejected item cannot be reversed (reversal approval by its requester is covered in financial.test.js).
  assert.equal(code(await clients.admin.post(`/api/v1/transactions/${rec.cB.id}/reversal`, { reason: "Reversal of a rejected collection" })), "REVERSAL_NOT_ELIGIBLE");

  // Assignments and loans follow their state machines.
  const asg = await assignment("a", "col1");
  assert.equal((await clients.admin.post(`/api/v1/assignments/${asg.id}/cancel`, { reason: "Customer travelling this week" })).status, 200);
  assert.equal((await clients.admin.post(`/api/v1/assignments/${asg.id}/cancel`, { reason: "Customer travelling this week" })).status, 409);
  assert.equal((await clients.col1.post(`/api/v1/assignments/${asg.id}/start`, {})).status, 409, "a cancelled assignment cannot start");
  const resubmit = await clients.admin.post(`/api/v1/loans/${rec.loanA.id}/submit`, {});
  assert.deepEqual([resubmit.status, data(resubmit).duplicate, data(resubmit).loan.status], [200, true, "pending_review"], "resubmitting a pending application is an idempotent replay");
  assert.equal(code(await clients.off1.post(`/api/v1/loans/${rec.loanA.id}/disbursement`, { confirm: true })), "LOAN_NOT_APPROVED");
});

test("web hardening: security headers, safe errors and malformed identifiers", { timeout: 900_000 }, async () => {
  const health = await new TestClient().get("/api/health");
  for (const header of ["strict-transport-security", "x-content-type-options", "x-frame-options", "content-security-policy", "referrer-policy", "x-request-id"]) {
    assert.ok(health.headers.get(header), `missing ${header}`);
  }
  assert.equal(health.headers.get("x-powered-by"), null);
  const anon = await new TestClient().get("/api/v1/customers");
  assert.equal(anon.status, 401);
  assert.ok(anon.headers.get("x-content-type-options"));

  const bad = await clients.admin.req("POST", "/api/v1/customers", "{not json");
  assert.equal(bad.status, 400);
  const LEAK = /\bat [\w.<>]+ \(|node_modules|syntax error|relation "|select |insert into|postgres|stack/i;
  assert.ok(!LEAK.test(bad.text), bad.text);

  const probe = encodeURIComponent("x' or '1'='1");
  const getPaths = [
    "customers/X", "customers/X/accounts", "customers/X/kyc", "customers/X/kyc/documents", "accounts/X", "accounts/X/summary", `accounts/X/statement?${statementQuery}`,
    "collectors/X", "assignments/X", "visits/X", "collections/X", "collections/X/acknowledgment", "transactions/X", "receipts/X",
    "loans/X", "loans/X/schedule", "loans/X/repayments", "reconciliation/X", "exceptions/X", "reports/X",
    "customer/loans/X", "customer/receipts/X", "customer/accounts/X", `customer/accounts/X/statement?${statementQuery}`, "admin/users/X", "admin/users/X/devices",
  ];
  for (const key of ["admin", "off1", "col1", "cust1"]) {
    for (const p of getPaths) {
      for (const id of key === "admin" || key === "cust1" ? [probe, "TXN-00000001", randomUUID()] : [probe]) {
        const res = await clients[key].get(`/api/v1/${p.replace("X", id)}`);
        assert.ok(res.status < 500, `${key} GET ${p} (${id}): ${res.status}`);
        assert.ok(!LEAK.test(res.text), `${key} GET ${p}: ${res.text.slice(0, 200)}`);
      }
    }
  }
  const actions = [
    ["off1", "POST", "transactions/X/approve", { confirm: true }],
    ["off1", "POST", "transactions/X/claim", {}],
    ["off1", "POST", "loans/X/approve", { confirm: true }],
    ["off1", "POST", "reconciliation/X/claim", {}],
    ["off1", "POST", "exceptions/X/resolve", { outcome: "explained", notes: "Probe with a malformed identifier" }],
    ["admin", "POST", "transactions/X/reversal", { reason: "Probe with a malformed identifier" }],
    ["admin", "POST", "assignments/X/cancel", { reason: "Probe with a malformed identifier" }],
    ["admin", "POST", "loans/X/submit", {}],
    ["admin", "POST", "admin/users/X/revoke-sessions", {}],
    ["col1", "POST", "assignments/X/start", {}],
    ["cust1", "PATCH", "notifications/X/read", {}],
  ];
  for (const [key, method, p, body] of actions) {
    const res = await clients[key].req(method, `/api/v1/${p.replace("X", probe)}`, body);
    assert.ok(res.status < 500 && !LEAK.test(res.text), `${key} ${method} ${p}: ${res.status} ${res.text.slice(0, 200)}`);
  }
});

test("data leaks: no secrets or credentials in responses for any role", async () => {
  const SECRET_KEY = /^(password|passwordHash|secret|.*Secret|backupCodes|token|.*Token|hash|totpURI)$/;
  const scan = (value, path = "$") => {
    if (Array.isArray(value)) return value.forEach((v, i) => scan(v, `${path}[${i}]`));
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        assert.ok(!SECRET_KEY.test(k), `secret-like field ${path}.${k}`);
        scan(v, `${path}.${k}`);
      }
    }
  };
  const passwords = Object.values(people).map((p) => p.password);
  const views = {
    admin: ["/api/v1/me", "/api/v1/admin/users?pageSize=50", `/api/v1/admin/users/${ids.col1}`, "/api/v1/customers?pageSize=50", "/api/v1/transactions?pageSize=50", "/api/v1/admin/security-events?limit=50", "/api/v1/admin/audit-events?pageSize=50", "/api/v1/me/devices"],
    off1: ["/api/v1/me", "/api/v1/collectors", "/api/v1/transactions?pageSize=50", `/api/v1/transactions/${rec.cA.id}`, `/api/v1/loans/${rec.loanA.id}`],
    col1: ["/api/v1/me", "/api/v1/customers", `/api/v1/customers/${customers.a.id}`, "/api/v1/collections", "/api/v1/navigation/summary"],
    cust1: ["/api/v1/me", "/api/v1/customer/me", "/api/v1/customer/transactions", `/api/v1/customer/receipts/${rec.receiptA.id}`, "/api/v1/notifications"],
  };
  for (const [key, paths] of Object.entries(views)) {
    for (const path of paths) {
      const res = await allowed(clients[key], path);
      scan(res.body, `${key} ${path}`);
      for (const p of passwords) assert.ok(!res.text.includes(p), `${key} ${path} contains a password`);
    }
  }
  // Collectors see minimal customer fields: no KYC identifiers or contact email.
  const minimal = data(await clients.col1.get(`/api/v1/customers/${customers.a.id}`));
  assert.ok(!JSON.stringify(minimal).includes(customers.a.email), "collector view omits the customer's email");
});

test("audit records are append-only through the API and in the database", async () => {
  for (const method of ["PATCH", "PUT", "DELETE"]) {
    const res = await clients.admin.req(method, "/api/v1/admin/audit-events", {});
    assert.equal(res.status, 404, `${method} audit-events`);
  }
  const [event] = await db.select().from(schema.bankingAuditEvent).where(eq(schema.bankingAuditEvent.entityId, rec.cA.id)).limit(1);
  assert.ok(event, "approval was audited");
  await assert.rejects(db.update(schema.bankingAuditEvent).set({ action: "tampered" }).where(eq(schema.bankingAuditEvent.id, event.id)));
  await assert.rejects(db.delete(schema.bankingAuditEvent).where(eq(schema.bankingAuditEvent.id, event.id)));
  const [authEvent] = await db.select().from(schema.authAuditEvent).where(eq(schema.authAuditEvent.actorUserId, ids.col1)).limit(1);
  assert.ok(authEvent, "sign-in was audited");
  await assert.rejects(db.update(schema.authAuditEvent).set({ event: "tampered" }).where(eq(schema.authAuditEvent.id, authEvent.id)));
  await assert.rejects(db.delete(schema.authAuditEvent).where(eq(schema.authAuditEvent.id, authEvent.id)));
});

test("the general API limit (200 requests / 15 minutes / IP) answers 429 without leaking details", async () => {
  const client = new Client();
  const ip = { headers: { "X-Forwarded-For": `10.98.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } };
  let last;
  for (let i = 0; i < 201; i += 1) last = await client.req("GET", "/api/v1/__rate_probe", undefined, ip);
  assert.equal(last.status, 429);
  assert.equal(last.body?.error?.code, "RATE_LIMITED");
  assert.ok(last.headers.get("retry-after") || last.headers.get("ratelimit"), "retry information is provided");
  assert.equal((await client.req("GET", "/api/v1/__rate_probe", undefined, { headers: { "X-Forwarded-For": "10.98.251.251" } })).status, 404, "other clients are unaffected");
});
