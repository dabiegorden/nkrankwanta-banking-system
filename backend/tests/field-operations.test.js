// Phase 9B integration tests: Collector profiles, field assignments, visits,
// pending digital collections, idempotent offline synchronization, scope and
// the audit trail. Uniquely named test users and records are created directly
// and removed afterwards (append-only audit rows remain). Email/SMS use the
// in-memory capture transport; no real messages are sent.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Client, setBaseUrl, totpFromUri } from "./helpers.js";

process.env.NODE_ENV = "test";
process.env.SMS_ENABLED = "false";
process.env.TRUST_PROXY = "loopback";

const { app } = await import("../src/server.js");
const { db, closeDatabase } = await import("../src/config/db.js");
const schema = await import("../src/models/index.js");
const { and, eq, inArray, like, sql } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");
const { accraToday } = await import("../src/libs/banking-rules.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const pw = () => `Test-${randomBytes(9).toString("base64url")}-pass`;
const ids = {};
const customers = {};
const accounts = {};
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.92.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
  patch = (p, b) => this.req("PATCH", p, b);
}

const person = (key, role) => ({ name: `T9B ${key} ${SUFFIX}`, email: `t9b${key}-${SUFFIX}@${DOMAIN}`, username: `t9b_${key}_${SUFFIX}`, password: pw(), role });
const people = {
  admin: person("adm", "administrator"),
  officer: person("off", "bank_officer"),
  col1: person("col1", "collector"),
  col2: person("col2", "collector"),
  cust1: person("cus1", "customer"),
  cust2: person("cus2", "customer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));

async function signInFully(client, acct) {
  const signIn = await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password });
  assert.equal(signIn.status, 200, signIn.text);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal(enable.status, 200, enable.text);
  const verify = await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) });
  assert.equal(verify.status, 200, verify.text);
}

/** Isolated customer records created directly (KYC reviewed by a different user than the submitter). */
async function makeCustomer(key, { status = "active", kyc = "verified", collector, portal } = {}) {
  const [row] = await db
    .insert(schema.customer)
    .values({
      fullName: `T9B Customer ${key} ${SUFFIX}`,
      phone: "+233201234567",
      email: `t9bc${key}-${SUFFIX}@${DOMAIN}`,
      address: "4 Station Road",
      area: "Nkrankwanta Central",
      status,
      assignedCollectorId: collector ?? null,
      registeredBy: ids.admin,
      ...(portal ? { portalUserId: portal, portalLinkedAt: new Date(), portalLinkedBy: ids.admin } : {}),
    })
    .returning();
  await db.insert(schema.customerKyc).values({ customerId: row.id, status: kyc, submittedBy: ids.officer, reviewedBy: kyc === "verified" ? ids.admin : null });
  customers[key] = row;
  return row;
}

async function makeAccount(key, customerId, type = "savings") {
  const [row] = await db.insert(schema.bankAccount).values({ customerId, type, createdBy: ids.admin }).returning();
  accounts[key] = row;
  return row;
}

const today = accraToday();
const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
const sid = () => randomUUID();
const state = {};

const collection = (extra = {}) => ({
  clientSubmissionId: sid(),
  customerId: customers.a.id,
  accountId: accounts.a1.id,
  type: "deposit",
  amountPesewas: 12_550,
  method: "cash",
  collectedAt: minutesAgo(10),
  notes: "Weekly savings",
  ...extra,
});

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
  await makeCustomer("a", { collector: ids.col1, portal: ids.cust1 });
  await makeCustomer("b", { collector: ids.col2 });
  await makeCustomer("c", { status: "pending_kyc", kyc: "submitted", collector: ids.col1 });
  await makeAccount("a1", customers.a.id);
  await makeAccount("a2", customers.a.id, "susu");
  await makeAccount("b1", customers.b.id);
});

after(async () => {
  const cids = Object.values(customers).map((c) => c.id);
  const uids = Object.values(ids);
  if (cids.length) {
    await db.delete(schema.bankTransaction).where(inArray(schema.bankTransaction.customerId, cids));
    await db.delete(schema.fieldVisit).where(inArray(schema.fieldVisit.customerId, cids));
    await db.delete(schema.fieldAssignment).where(inArray(schema.fieldAssignment.customerId, cids));
    await db.delete(schema.bankAccount).where(inArray(schema.bankAccount.customerId, cids));
    await db.delete(schema.customerKyc).where(inArray(schema.customerKyc.customerId, cids));
    await db.delete(schema.customer).where(inArray(schema.customer.id, cids));
  }
  if (uids.length) {
    await db.delete(schema.collectorProfile).where(inArray(schema.collectorProfile.userId, uids));
    await db.delete(schema.user).where(inArray(schema.user.id, uids));
  }
  await db.delete(schema.verification).where(like(schema.verification.identifier, `%${SUFFIX}@${DOMAIN}`));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("existing Collector users get operational profiles; only Administrators edit them", async () => {
  const list = await clients.admin.get(`/api/v1/collectors?search=${SUFFIX}`);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.data.total, 2);
  const c1 = list.body.data.collectors.find((c) => c.id === ids.col1);
  assert.match(c1.reference, /^COL-\d{4,}$/);
  assert.equal(c1.status, "active");
  assert.equal(c1.assignedCustomers, 2, "Phase 9A allocations are preserved and counted");
  assert.equal(c1.pendingPesewas, 0);

  const officer = await clients.officer.get(`/api/v1/collectors?search=${SUFFIX}`);
  assert.equal(officer.status, 200);
  assert.ok(officer.body.data.collectors.every((c) => !("email" in c)));
  assert.equal((await clients.col1.get("/api/v1/collectors")).status, 403);
  assert.equal((await clients.cust1.get("/api/v1/collectors")).status, 403);

  const patch = await clients.admin.patch(`/api/v1/collectors/${ids.col1}/profile`, { operatingArea: "Nkrankwanta Market", notes: "Morning route" });
  assert.equal(patch.status, 200, patch.text);
  assert.equal(patch.body.data.collector.operatingArea, "Nkrankwanta Market");
  assert.equal(patch.body.data.collector.reference, c1.reference, "the reference never changes");
  assert.equal((await clients.officer.patch(`/api/v1/collectors/${ids.col1}/profile`, { notes: "x" })).status, 403);
  assert.equal((await clients.admin.patch(`/api/v1/collectors/${ids.officer}/profile`, { notes: "x" })).status, 404);
  assert.equal((await clients.admin.patch(`/api/v1/collectors/${ids.col1}/profile`, { status: "suspended" })).status, 400);
  const events = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.action, "collector_profile.update"), eq(schema.bankingAuditEvent.actorId, ids.admin)));
  assert.equal(events.length, 1);
});

test("Administrators create assignments with server references, eligibility checks and idempotency", async () => {
  emailOutbox.clear();
  const requestKey = randomUUID();
  const input = { collectorId: ids.col1, customerId: customers.a.id, accountId: accounts.a1.id, purpose: "deposit_collection", expectedAmountPesewas: 12_550, scheduledFor: today, priority: "high", instructions: "Collect weekly savings", requestKey };
  const first = await clients.admin.post("/api/v1/assignments", input);
  assert.equal(first.status, 201, first.text);
  const a = first.body.data.assignment;
  assert.match(a.reference, /^ASG-\d{6}$/);
  assert.equal(a.status, "assigned");
  assert.equal(a.collectorId, ids.col1);
  assert.match(a.accountNumberMasked, /•+\d{4}$/);
  assert.ok(!JSON.stringify(first.body).includes(accounts.a1.accountNumber));
  assert.equal(first.body.data.notifications.email, "captured");
  assert.ok(emailOutbox.all().some((m) => m.template === "fieldAssignmentNotice" && m.to === people.col1.email));
  state.deposit = a;

  const again = await clients.admin.post("/api/v1/assignments", input);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.duplicate, true);
  assert.equal(again.body.data.assignment.id, a.id);

  const refused = async (body, status, code) => {
    const res = await clients.admin.post("/api/v1/assignments", { ...input, requestKey: undefined, ...body });
    assert.equal(res.status, status, res.text);
    if (code) assert.equal(res.body.error.code, code);
    return res;
  };
  await refused({ collectorId: ids.col2 }, 409, "CUSTOMER_NOT_ALLOCATED");
  await refused({ collectorId: ids.officer }, 400);
  await refused({ purpose: "loan_repayment" }, 400);
  await refused({ accountId: null }, 400);
  await refused({ accountId: accounts.b1.id }, 400);
  await refused({ scheduledFor: "2020-01-01" }, 400);
  await refused({ expectedAmountPesewas: 10.5 }, 400);
  await refused({ customerId: customers.c.id, accountId: null }, 409, "CUSTOMER_NOT_ELIGIBLE");
  await refused({ status: "completed" }, 400);
  assert.equal((await clients.officer.post("/api/v1/assignments", input)).status, 403);
  assert.equal((await clients.col1.post("/api/v1/assignments", input)).status, 403);

  // Nonfinancial follow-ups are allowed for a pending-KYC customer and take no amount.
  const kyc = await clients.admin.post("/api/v1/assignments", { collectorId: ids.col1, customerId: customers.c.id, purpose: "kyc_follow_up", scheduledFor: today, instructions: "Collect next-of-kin details" });
  assert.equal(kyc.status, 201, kyc.text);
  state.kyc = kyc.body.data.assignment;
  await refused({ customerId: customers.c.id, purpose: "kyc_follow_up", accountId: null, expectedAmountPesewas: 500 }, 400);
});

test("Collectors see and start only their own assignments", async () => {
  const own = await clients.col1.get("/api/v1/assignments?status=open");
  assert.equal(own.status, 200);
  const ownIds = own.body.data.assignments.map((x) => x.id);
  assert.ok(ownIds.includes(state.deposit.id) && ownIds.includes(state.kyc.id));
  assert.ok(own.body.data.assignments.every((x) => x.collectorId === ids.col1));
  const other = await clients.col2.get("/api/v1/assignments");
  assert.ok(!other.body.data.assignments.some((x) => x.id === state.deposit.id));
  assert.equal((await clients.col2.get(`/api/v1/assignments/${state.deposit.id}`)).status, 404);
  assert.equal((await clients.col2.post(`/api/v1/assignments/${state.deposit.id}/start`)).status, 404);
  assert.equal((await clients.officer.post(`/api/v1/assignments/${state.deposit.id}/start`)).status, 403);
  assert.equal((await clients.cust1.get("/api/v1/assignments")).status, 403);

  const start = await clients.col1.post(`/api/v1/assignments/${state.deposit.id}/start`);
  assert.equal(start.status, 200, start.text);
  assert.equal(start.body.data.assignment.status, "in_progress");
  assert.equal((await clients.col1.post(`/api/v1/assignments/${state.deposit.id}/start`)).body.error.code, "INVALID_ASSIGNMENT_TRANSITION");
  // Concurrent starts of another assignment: exactly one succeeds.
  const burst = await Promise.all(Array.from({ length: 3 }, () => clients.col1.post(`/api/v1/assignments/${state.kyc.id}/start`)));
  assert.equal(burst.filter((r) => r.status === 200).length, 1);
  assert.ok(burst.filter((r) => r.status !== 200).every((r) => r.status === 409));
});

test("editing, reassigning and cancelling follow the transition rules", async () => {
  const created = await clients.admin.post("/api/v1/assignments", { collectorId: ids.col2, customerId: customers.b.id, purpose: "account_follow_up", scheduledFor: tomorrow, priority: "low" });
  assert.equal(created.status, 201, created.text);
  const x = created.body.data.assignment;
  const edit = await clients.admin.patch(`/api/v1/assignments/${x.id}`, { priority: "urgent", instructions: "Confirm address" });
  assert.equal(edit.body.data.assignment.priority, "urgent");
  assert.equal((await clients.admin.patch(`/api/v1/assignments/${x.id}`, { collectorId: ids.col1 })).status, 400, "the collector changes only through reassignment");
  assert.equal((await clients.col2.post(`/api/v1/assignments/${x.id}/start`)).body.error.code, "ASSIGNMENT_NOT_DUE");

  // Reassignment requires the customer to be allocated to the new Collector first.
  assert.equal((await clients.admin.post(`/api/v1/assignments/${x.id}/reassign`, { collectorId: ids.col1, reason: "Route change" })).body.error.code, "CUSTOMER_NOT_ALLOCATED");
  assert.equal((await clients.admin.patch(`/api/v1/customers/${customers.b.id}/collector`, { collectorId: ids.col1, reason: "Route change" })).status, 200);
  emailOutbox.clear();
  const moved = await clients.admin.post(`/api/v1/assignments/${x.id}/reassign`, { collectorId: ids.col1, reason: "Route change" });
  assert.equal(moved.status, 200, moved.text);
  assert.equal(moved.body.data.assignment.collectorId, ids.col1);
  assert.equal(moved.body.data.assignment.status, "assigned");
  assert.deepEqual(emailOutbox.all().map((m) => m.to).sort(), [people.col1.email, people.col2.email].sort());
  assert.equal((await clients.col2.get(`/api/v1/assignments/${x.id}`)).status, 404, "the previous Collector loses access");

  const cancel = await clients.admin.post(`/api/v1/assignments/${x.id}/cancel`, { reason: "Customer relocated" });
  assert.equal(cancel.body.data.assignment.status, "cancelled");
  assert.equal(cancel.body.data.assignment.cancellationReason, "Customer relocated");
  assert.equal((await clients.admin.post(`/api/v1/assignments/${x.id}/cancel`, { reason: "Again" })).body.error.code, "INVALID_ASSIGNMENT_TRANSITION");
  assert.equal((await clients.admin.patch(`/api/v1/assignments/${x.id}`, { priority: "low" })).body.error.code, "ASSIGNMENT_NOT_EDITABLE");
  assert.equal((await clients.admin.post(`/api/v1/assignments/${x.id}/reassign`, { collectorId: ids.col2, reason: "x" })).status, 400);
  assert.equal((await clients.admin.post(`/api/v1/assignments/${x.id}/cancel`, {})).status, 400, "a reason is required");
  assert.equal((await clients.col1.post(`/api/v1/assignments/${x.id}/cancel`, { reason: "Not mine" })).status, 403);
  // Restore the Phase 9A allocation used later.
  await clients.admin.patch(`/api/v1/customers/${customers.b.id}/collector`, { collectorId: ids.col2, reason: "Restore" });
});

test("nonfinancial visits: idempotent submission, Officer review, return for follow-up and completion", async () => {
  const visit = { clientSubmissionId: sid(), assignmentId: state.kyc.id, customerId: customers.c.id, outcome: "customer_unavailable", visitedAt: minutesAgo(30), notes: "Shop closed, neighbour says back Friday", location: "Near the lorry station" };
  const first = await clients.col1.post("/api/v1/visits", visit);
  assert.equal(first.status, 201, first.text);
  assert.match(first.body.data.visit.reference, /^VIS-\d{6}$/);
  assert.equal(first.body.data.visit.locationDescription, "Near the lorry station");
  assert.notEqual(first.body.data.visit.recordedAt, first.body.data.visit.visitedAt, "reported and server times are separate");
  const replay = await clients.col1.post("/api/v1/visits", visit);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.data.visit.id, first.body.data.visit.id);
  assert.equal((await clients.col1.post("/api/v1/visits", { ...visit, notes: "Different notes entirely" })).body.error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await clients.col2.post("/api/v1/visits", { ...visit, clientSubmissionId: sid() })).status, 404);
  assert.equal((await clients.col1.post("/api/v1/visits", { ...visit, clientSubmissionId: sid(), outcome: "collection_received" })).status, 400);
  assert.equal((await clients.col1.post("/api/v1/visits", { ...visit, clientSubmissionId: sid(), visitedAt: new Date(Date.now() + 3_600_000).toISOString() })).status, 400);

  const detail = await clients.officer.get(`/api/v1/assignments/${state.kyc.id}`);
  assert.equal(detail.body.data.assignment.status, "submitted");
  assert.equal(detail.body.data.visits.length, 1);

  const review = (client, body) => client.post(`/api/v1/assignments/${state.kyc.id}/review`, body);
  assert.equal((await review(clients.officer, { decision: "return", notes: "Too short" })).status, 400);
  assert.equal((await review(clients.admin, { decision: "return", notes: "Please revisit on Friday morning" })).status, 403);
  assert.equal((await review(clients.col1, { decision: "complete", notes: "Completing my own visit" })).status, 403);
  emailOutbox.clear();
  const returned = await review(clients.officer, { decision: "return", notes: "Please revisit on Friday morning" });
  assert.equal(returned.status, 200, returned.text);
  assert.equal(returned.body.data.assignment.status, "in_progress");
  assert.equal(returned.body.data.assignment.reviewedBy, ids.officer);
  assert.equal(returned.body.data.assignment.reviewDecision, "returned");
  assert.ok(emailOutbox.all().some((m) => m.to === people.col1.email && m.data.event === "returned"));
  const reviewedVisit = await clients.col1.get(`/api/v1/visits/${first.body.data.visit.id}`);
  assert.equal(reviewedVisit.body.data.visit.reviewDecision, "returned");

  const second = await clients.col1.post("/api/v1/visits", { ...visit, clientSubmissionId: sid(), outcome: "customer_visited", notes: "" });
  assert.equal(second.status, 201, second.text);
  const done = await review(clients.officer, { decision: "complete", notes: "Next-of-kin details confirmed on visit" });
  assert.equal(done.body.data.assignment.status, "completed");
  assert.equal((await review(clients.officer, { decision: "return", notes: "Trying to reopen it" })).body.error.code, "INVALID_ASSIGNMENT_TRANSITION");
  assert.equal((await clients.admin.post(`/api/v1/assignments/${state.kyc.id}/cancel`, { reason: "Overwrite" })).body.error.code, "INVALID_ASSIGNMENT_TRANSITION");
});

test("collections are validated server-side and created once as pending verification", async () => {
  const bad = async (extra, status = 400) => {
    const res = await clients.col1.post("/api/v1/collections", collection(extra));
    assert.equal(res.status, status, res.text);
    return res;
  };
  await bad({ amountPesewas: 0 });
  await bad({ amountPesewas: -500 });
  await bad({ amountPesewas: 10.5 });
  await bad({ amountPesewas: "1000" });
  await bad({ amountPesewas: 10_000_001 });
  await bad({ type: "loan_repayment" });
  await bad({ type: "withdrawal" });
  await bad({ method: "cheque" });
  await bad({ collectedAt: new Date(Date.now() + 3_600_000).toISOString() });
  await bad({ collectedAt: new Date(Date.now() - 20 * 86_400_000).toISOString() });
  await bad({ accountId: accounts.b1.id });
  await bad({ clientSubmissionId: "x" });
  await bad({ collectorId: ids.col2 });
  await bad({ status: "approved" });
  await bad({ reference: "TXN-99999999" });
  await bad({ customerId: customers.b.id, accountId: accounts.b1.id }, 404);
  await bad({ customerId: customers.c.id }, 409);
  assert.equal((await clients.officer.post("/api/v1/collections", collection())).status, 403);
  assert.equal((await clients.admin.post("/api/v1/collections", collection())).status, 403);

  emailOutbox.clear();
  const input = collection({ assignmentId: state.deposit.id });
  const res = await clients.col1.post("/api/v1/collections", input);
  assert.equal(res.status, 201, res.text);
  const c = res.body.data.collection;
  assert.match(c.reference, /^TXN-\d{8}$/);
  assert.equal(c.status, "pending_verification");
  assert.equal(c.amountPesewas, 12_550);
  assert.equal(c.collectorId, ids.col1);
  assert.equal(c.ledgerConnected, false);
  assert.ok(!JSON.stringify(res.body).includes(accounts.a1.accountNumber));
  assert.equal(res.body.data.notifications.email, "captured");
  assert.equal(emailOutbox.all().filter((m) => m.template === "collectionSubmitted").length, 1);
  state.collection = c;
  state.input = input;

  const assignment = await clients.officer.get(`/api/v1/assignments/${state.deposit.id}`);
  assert.equal(assignment.body.data.assignment.status, "submitted");
  assert.equal(assignment.body.data.assignment.pendingCollections, 1);
  assert.equal(assignment.body.data.visits[0].outcome, "collection_received");
  const review = await clients.officer.post(`/api/v1/assignments/${state.deposit.id}/review`, { decision: "complete", notes: "Trying to close a financial visit" });
  assert.equal(review.body.error.code, "COLLECTION_PENDING_VERIFICATION");
  // A second collection against the now-submitted visit is refused.
  assert.equal((await bad({ assignmentId: state.deposit.id }, 409)).body.error.code, "INVALID_ASSIGNMENT_TRANSITION");
});

test("idempotent retries, payload conflicts and concurrent submissions create exactly one transaction", async () => {
  emailOutbox.clear();
  const replay = await clients.col1.post("/api/v1/collections", state.input);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.data.duplicate, true);
  assert.equal(replay.body.data.collection.reference, state.collection.reference);
  assert.equal(emailOutbox.all().length, 0, "a replay never notifies again");
  const conflictRes = await clients.col1.post("/api/v1/collections", { ...state.input, amountPesewas: 99_999 });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.error.code, "IDEMPOTENCY_CONFLICT");
  // The same identifier from another Collector is a different submission scope (and here, out of scope).
  assert.equal((await clients.col2.post("/api/v1/collections", state.input)).status, 404);

  const burstInput = collection({ amountPesewas: 5_000 });
  const burst = await Promise.all(Array.from({ length: 5 }, () => clients.col1.post("/api/v1/collections", burstInput)));
  assert.ok(burst.every((r) => [200, 201].includes(r.status)), burst.map((r) => r.text).join("\n"));
  assert.equal(burst.filter((r) => r.status === 201).length, 1);
  assert.equal(new Set(burst.map((r) => r.body.data.collection.reference)).size, 1);
  const rows = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.clientSubmissionId, burstInput.clientSubmissionId));
  assert.equal(rows.length, 1);

  const distinct = await Promise.all([1, 2, 3].map((n) => clients.col1.post("/api/v1/collections", collection({ amountPesewas: n * 100 }))));
  const refs = new Set([state.collection.reference, burst[0].body.data.collection.reference, ...distinct.map((r) => r.body.data.collection.reference)]);
  assert.equal(refs.size, 5, "every collection receives a unique reference");
});

test("offline synchronization revalidates eligibility and replays without duplicates", async () => {
  // Queued while offline an hour ago, synchronized now.
  const queued = collection({ accountId: accounts.a2.id, collectedAt: minutesAgo(70), queuedAt: minutesAgo(65), method: "mobile_money" });
  const sync = await clients.col1.post("/api/v1/collections", queued);
  assert.equal(sync.status, 201, sync.text);
  const again = await clients.col1.post("/api/v1/collections", queued);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.collection.id, sync.body.data.collection.id);
  const [event] = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.entityId, sync.body.data.collection.id), eq(schema.bankingAuditEvent.action, "collection.submit")));
  assert.equal(event.metadata.offline, true);

  // The account is suspended while another record waits offline: the sync is refused, audited and nothing is saved.
  const waiting = collection({ accountId: accounts.a2.id, collectedAt: minutesAgo(20), queuedAt: minutesAgo(19) });
  assert.equal((await clients.admin.patch(`/api/v1/accounts/${accounts.a2.id}/status`, { status: "suspended", reason: "Review" })).status, 200);
  const refused = await clients.col1.post("/api/v1/collections", waiting);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, "ACCOUNT_NOT_ELIGIBLE");
  assert.equal((await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.clientSubmissionId, waiting.clientSubmissionId))).length, 0);
  const denied = await db
    .select()
    .from(schema.bankingAuditEvent)
    .where(and(eq(schema.bankingAuditEvent.actorId, ids.col1), eq(schema.bankingAuditEvent.result, "denied"), eq(schema.bankingAuditEvent.action, "collection.submit")));
  assert.ok(denied.some((e) => e.metadata.reason === "ACCOUNT_NOT_ELIGIBLE" && e.metadata.offline === true));
  assert.equal((await clients.admin.patch(`/api/v1/accounts/${accounts.a2.id}/status`, { status: "active", reason: "Cleared" })).status, 200);
});

test("no balance changes, no approval paths, and financial fields are immutable", async () => {
  const summary = await clients.officer.get(`/api/v1/accounts/${accounts.a1.id}/summary`);
  assert.equal(summary.body.data.balance.balancePesewas, null);
  assert.equal(summary.body.data.balance.ledgerConnected, false);
  for (const path of [`/api/v1/collections/${state.collection.id}/approve`, `/api/v1/collections/${state.collection.id}/reject`]) {
    assert.equal((await clients.officer.post(path, { reason: "x" })).status, 404);
  }
  assert.equal((await clients.officer.patch(`/api/v1/collections/${state.collection.id}`, { status: "approved" })).status, 404);
  const pending = await db.select({ status: schema.bankTransaction.status }).from(schema.bankTransaction).where(inArray(schema.bankTransaction.customerId, [customers.a.id]));
  assert.ok(pending.length >= 6 && pending.every((r) => r.status === "pending_verification"));
  await assert.rejects(db.update(schema.bankTransaction).set({ amountPesewas: 1 }).where(eq(schema.bankTransaction.id, state.collection.id)));
  await assert.rejects(db.update(schema.bankingAuditEvent).set({ result: "x" }).where(eq(schema.bankingAuditEvent.entityId, state.collection.id)));
  await assert.rejects(db.execute(sql`delete from banking_audit_event where entity_id = ${state.collection.id}`));

  const del = (path, client = clients.admin) => client.req("DELETE", path, { reason: "Made in error" });
  assert.equal((await del(`/api/v1/accounts/${accounts.a1.id}`)).body.error.code, "ACCOUNT_HAS_TRANSACTIONS");
  assert.equal((await del(`/api/v1/customers/${customers.c.id}`)).body.error.code, "CUSTOMER_HAS_FIELD_RECORDS");
});

test("acknowledgments, history and summaries are scoped to authorized users", async () => {
  const ack = await clients.col1.get(`/api/v1/collections/${state.collection.id}/acknowledgment`);
  assert.equal(ack.status, 200, ack.text);
  assert.equal(ack.body.data.acknowledgment.notice, "PENDING INDEPENDENT VERIFICATION — NOT AN APPROVED FINANCIAL RECEIPT");
  assert.equal(ack.body.data.acknowledgment.transactionReference, state.collection.reference);
  assert.ok(!("receiptReference" in ack.body.data.acknowledgment));
  assert.equal((await clients.officer.get(`/api/v1/collections/${state.collection.id}/acknowledgment`)).status, 200);
  assert.equal((await clients.col2.get(`/api/v1/collections/${state.collection.id}/acknowledgment`)).status, 404);
  assert.equal((await clients.cust1.get(`/api/v1/collections/${state.collection.id}/acknowledgment`)).status, 403);

  const officerList = await clients.officer.get(`/api/v1/collections?status=pending_verification&search=${state.collection.reference}`);
  assert.equal(officerList.body.data.total, 1);
  const col2List = await clients.col2.get("/api/v1/collections");
  assert.ok(col2List.body.data.collections.every((c) => c.collectorId === ids.col2));
  const filtered = await clients.col1.get(`/api/v1/collections?method=mobile_money&from=${today}&to=${today}&sort=amount_desc`);
  assert.ok(filtered.body.data.collections.length >= 1 && filtered.body.data.collections.every((c) => c.collectionMethod === "mobile_money"));
  assert.equal((await clients.col1.get("/api/v1/collections?pageSize=500")).status, 400);

  const daily = await clients.col1.get(`/api/v1/collections/daily-summary?date=${today}`);
  assert.equal(daily.status, 200, daily.text);
  assert.equal(daily.body.data.timeZone, "Africa/Accra");
  assert.ok(daily.body.data.submittedCollections >= 6);
  assert.equal(daily.body.data.approvedPesewas, null);
  assert.equal(daily.body.data.pendingPesewas, daily.body.data.submittedPesewas);
  assert.ok(daily.body.data.collections.every((c) => c.collectorId === ids.col1));
  const otherDay = await clients.col1.get(`/api/v1/collections/daily-summary?date=2020-01-01&collectorId=${ids.col2}`);
  assert.equal(otherDay.body.data.collectorId, ids.col1, "a Collector cannot request another Collector's summary");

  const ops = await clients.admin.get("/api/v1/operations/summary");
  assert.equal(ops.status, 200);
  assert.ok(ops.body.data.collections.pendingCount >= 6);
  assert.ok(ops.body.data.collectors.active >= 2);
  assert.equal(ops.body.data.ledgerConnected, false);
  assert.equal((await clients.officer.get("/api/v1/operations/summary")).status, 200);
  assert.equal((await clients.col1.get("/api/v1/operations/summary")).status, 403);

  const collectors = await clients.admin.get(`/api/v1/collectors?search=${SUFFIX}`);
  const c1 = collectors.body.data.collectors.find((c) => c.id === ids.col1);
  assert.ok(c1.pendingCount >= 6 && c1.pendingPesewas === c1.submittedPesewas);
});

test("customers see only their own pending collections; unlinked customers see none", async () => {
  const own = await clients.cust1.get("/api/v1/customer/collections");
  assert.equal(own.status, 200, own.text);
  assert.ok(own.body.data.total >= 6);
  const first = own.body.data.collections[0];
  assert.equal(first.status, "pending_verification");
  assert.ok(!("notes" in first) && !("clientSubmissionId" in first) && !("customerId" in first));
  assert.match(first.accountNumberMasked, /•+\d{4}$/);
  assert.equal((await clients.cust1.get(`/api/v1/customer/collections?collectorId=${ids.col1}`)).status, 400);
  assert.equal((await clients.cust2.get("/api/v1/customer/collections")).body.error.code, "CUSTOMER_NOT_LINKED");
  assert.equal((await clients.cust1.get("/api/v1/collections")).status, 403);
  assert.equal((await clients.cust1.get("/api/v1/visits")).status, 403);
});

test("notification failure never undoes a submission; suspended Collectors are refused", async () => {
  emailOutbox.failNext();
  const res = await clients.col1.post("/api/v1/collections", collection({ amountPesewas: 777 }));
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.data.notifications.email, "failed");
  assert.equal((await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, res.body.data.collection.id))).length, 1);

  assert.equal((await clients.admin.post(`/api/v1/admin/users/${ids.col2}/status`, { status: "suspended", reason: "Investigation" })).status, 200);
  const blocked = await clients.col2.post("/api/v1/collections", collection({ customerId: customers.b.id, accountId: accounts.b1.id }));
  assert.ok([401, 403].includes(blocked.status), blocked.text);
  assert.equal((await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.customerId, customers.b.id))).length, 0);
  const create = await clients.admin.post("/api/v1/assignments", { collectorId: ids.col2, customerId: customers.b.id, accountId: accounts.b1.id, purpose: "deposit_collection", scheduledFor: today });
  assert.equal(create.status, 400, "assignments cannot go to a suspended Collector");
});
