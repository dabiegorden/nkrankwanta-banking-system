// Phase 9E integration tests: daily cash declarations, independent
// reconciliation, discrepancy detection and exception management.
// Runs only on the disposable Neon test branch (TEST_DATABASE_URL):
// declarations, membership and notes are append-only, nothing is deleted.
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
const { and, eq, inArray, sql } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");
const { accraToday } = await import("../src/libs/banking-rules.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const ids = {};
const customers = {};
const accounts = {};
const tx = {};
const batches = {};
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.95.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
}

const person = (key, role) => ({ name: `T9E ${key} ${SUFFIX}`, email: `t9e${key}-${SUFFIX}@${DOMAIN}`, username: `t9e_${key}_${SUFFIX}`, password: `Test-${randomBytes(9).toString("base64url")}-pass`, role });
const people = {
  admin: person("adm", "administrator"),
  off1: person("off1", "bank_officer"),
  off2: person("off2", "bank_officer"),
  off3: person("off3", "bank_officer"),
  col1: person("col1", "collector"),
  col2: person("col2", "collector"),
  cust1: person("cus1", "customer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));
const data = (res) => res.body?.data;
const code = (res) => res.body?.error?.code;
const day = (offset) => new Date(Date.parse(`${accraToday()}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
const D = { a: day(1), conc: day(2), rej: day(3), exc: day(4), cor: day(5), uns: day(6) };

async function signInFully(client, acct) {
  assert.equal((await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password })).status, 200);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal((await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) })).status, 200);
}

async function makeCustomer(key, collector, portal) {
  const [row] = await db
    .insert(schema.customer)
    .values({ fullName: `T9E Customer ${key} ${SUFFIX}`, phone: "+233201234567", email: `t9ec${key}-${SUFFIX}@${DOMAIN}`, address: "4 Station Road", area: "Nkrankwanta Central", status: "active", assignedCollectorId: collector, registeredBy: ids.admin, portalUserId: portal, portalLinkedAt: portal ? new Date() : null, portalLinkedBy: portal ? ids.admin : null })
    .returning();
  await db.insert(schema.customerKyc).values({ customerId: row.id, status: "verified", submittedBy: ids.off1, reviewedBy: ids.admin });
  customers[key] = row;
  [accounts[key]] = await db.insert(schema.bankAccount).values({ customerId: row.id, type: "savings", createdBy: ids.admin }).returning();
}

async function collect(collectorKey, customerKey, amountPesewas, date, extra = {}) {
  const res = await clients[collectorKey].post("/api/v1/collections", {
    clientSubmissionId: randomUUID(),
    customerId: customers[customerKey].id,
    accountId: accounts[customerKey].id,
    type: "deposit",
    amountPesewas,
    method: "cash",
    collectedAt: `${date}T10:00:00.000Z`,
    notes: "",
    ...extra,
  });
  assert.equal(res.status, 201, res.text);
  return data(res).collection;
}

const approveTx = async (client, id) => assert.equal((await client.post(`/api/v1/transactions/${id}/approve`, { confirm: true })).status, 200);
const preview = async (client, date) => data(await client.get(`/api/v1/reconciliation/declaration?date=${date}`));
const declare = (client, date, declaredPesewas, transactionIds, extra = {}) =>
  client.post("/api/v1/reconciliation", { clientSubmissionId: randomUUID(), reportingDate: date, declaredPesewas, transactionIds, notes: "", confirm: true, ...extra });
const balance = async (key) => data(await clients.off1.get(`/api/v1/accounts/${accounts[key].id}/summary`)).balance.balancePesewas;
const batchOf = async (client, id) => data(await client.get(`/api/v1/reconciliation/${id}`));
const ledgerCounts = async () => (await db.execute(sql`select (select count(*) from ledger_journal)::int j, (select count(*) from ledger_posting)::int p, (select count(*) from financial_receipt)::int r`)).rows[0];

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
  await makeCustomer("b", ids.col2, null);
});

after(async () => {
  const uids = Object.values(ids);
  if (uids.length) await db.delete(schema.session).where(inArray(schema.session.userId, uids));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("declaration: server-calculated cash membership incl. loan repayments; mobile money and disbursements excluded", async () => {
  // Active loan for customer a, so a cash loan repayment can be collected.
  const loanRes = await clients.admin.post("/api/v1/loans", { customerId: customers.a.id, accountId: accounts.a.id, purpose: "Trading stock", principalPesewas: 60_000, annualRateBps: 2_400, termMonths: 6, submit: true, requestKey: randomUUID() });
  assert.equal(loanRes.status, 201, loanRes.text);
  const loan = data(loanRes).loan;
  assert.equal((await clients.off1.post(`/api/v1/loans/${loan.id}/approve`, { confirm: true })).status, 200);
  const disb = await clients.off2.post(`/api/v1/loans/${loan.id}/disbursement`, { confirm: true });
  assert.equal(disb.status, 201, disb.text);
  await approveTx(clients.off1, data(disb).transactionId);
  tx.disbursement = data(disb).transactionId;

  tx.c1 = await collect("col1", "a", 10_000, D.a);
  tx.c2 = await collect("col1", "a", 5_000, D.a);
  tx.m1 = await collect("col1", "a", 3_000, D.a, { method: "mobile_money" });
  tx.r1 = await collect("col1", "a", 7_000, D.a, { type: "loan_repayment", loanId: loan.id });
  tx.other = await collect("col1", "a", 2_000, D.conc);

  const p = await preview(clients.col1, D.a);
  assert.deepEqual(p.eligible.map((r) => r.id).sort(), [tx.c1.id, tx.c2.id, tx.r1.id].sort(), "own cash collections for the date only");
  assert.equal(p.totals.recordedPesewas, 22_000, "loan repayment at its full collected amount");
  assert.equal(p.totals.pendingPesewas, 22_000);
  assert.ok(!p.eligible.some((r) => r.id === tx.disbursement || r.id === tx.m1.id));

  assert.equal((await declare(clients.off1, D.a, 22_000, [])).status, 403, "only Collectors declare");
  assert.equal((await clients.cust1.get(`/api/v1/reconciliation/declaration?date=${D.a}`)).status, 403);
  assert.equal(code(await declare(clients.col1, day(-1), 0, [])), "VALIDATION_ERROR", "no future dates");
  assert.equal(code(await clients.col1.post("/api/v1/reconciliation", { clientSubmissionId: randomUUID(), reportingDate: D.a, declaredPesewas: 22_000, transactionIds: [], notes: "" })), "VALIDATION_ERROR", "explicit confirmation required");
  assert.equal(code(await declare(clients.col1, D.a, 22_000, [tx.c1.id])), "DECLARATION_CHANGED", "membership is never trusted from the client");
  assert.equal(code(await declare(clients.col2, D.a, 22_000, [tx.c1.id, tx.c2.id, tx.r1.id])), "DECLARATION_CHANGED", "another Collector's collections are not theirs to declare");

  for (const t of [tx.c1, tx.c2, tx.r1]) await approveTx(clients.off1, t.id);
  const key = randomUUID();
  const body = { clientSubmissionId: key, reportingDate: D.a, declaredPesewas: 22_000, transactionIds: [tx.c1.id, tx.c2.id, tx.r1.id], notes: "End of day", confirm: true };
  const first = await clients.col1.post("/api/v1/reconciliation", body);
  assert.equal(first.status, 201, first.text);
  const batch = data(first).batch;
  batches.a = batch;
  assert.match(batch.reference, /^REC-\d{6}$/);
  assert.equal(batch.reportingDate, D.a);
  assert.equal(batch.itemCount, 3);
  assert.equal(batch.recordedPesewas, 22_000);
  assert.equal(batch.reviewNotes, undefined, "internal notes hidden from Collectors");
  const repeat = await clients.col1.post("/api/v1/reconciliation", body);
  assert.equal(repeat.status, 200);
  assert.equal(data(repeat).duplicate, true);
  assert.equal(data(repeat).batch.id, batch.id, "an idempotent retry returns the same batch");
  assert.equal(code(await clients.col1.post("/api/v1/reconciliation", { ...body, declaredPesewas: 21_000 })), "IDEMPOTENCY_CONFLICT");
  assert.equal(code(await declare(clients.col1, D.a, 0, [])), "DECLARATION_OPEN");
  assert.equal((await clients.col2.get(`/api/v1/reconciliation/${batch.id}`)).status, 404, "other Collectors' batches look absent");
  assert.equal((await clients.cust1.get(`/api/v1/reconciliation/${batch.id}`)).status, 403);
  const [{ n }] = (await db.execute(sql`select count(*)::int n from reconciliation_batch where collector_id = ${ids.col1} and reporting_date = ${D.a}`)).rows;
  assert.equal(n, 1);
  assert.equal((await preview(clients.col1, D.a)).eligible.length, 0, "declared collections are no longer eligible");
});

test("exact match: independent reviewer, counted cash, no ledger or balance change", async () => {
  const id = batches.a.id;
  const before = { balance: await balance("a"), ledger: await ledgerCounts() };
  assert.equal((await clients.col1.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 22_000, confirm: true })).status, 403, "Collectors never reconcile");
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 22_000, confirm: true })), "INVALID_TRANSITION", "claim (or be assigned) first");
  assert.equal((await clients.admin.post(`/api/v1/reconciliation/${id}/assign-reviewer`, { reviewerId: ids.col1 })).status, 400, "the Collector cannot be the reviewer");
  assert.equal((await clients.admin.post(`/api/v1/reconciliation/${id}/assign-reviewer`, { reviewerId: ids.off2 })).status, 200);
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/claim`)), "REVIEW_ASSIGNED_ELSEWHERE");
  const detail = await batchOf(clients.off2, id);
  assert.equal(detail.batch.status, "under_review");
  assert.equal(detail.systemMatch, true);
  assert.ok(detail.checks.every((c) => c.ok), JSON.stringify(detail.checks));
  assert.equal(code(await clients.off2.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 21_000, confirm: true })), "COUNT_DIFFERS", "a system match is not a physical cash match");
  const [x, y] = await Promise.all([
    clients.off2.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 22_000, confirm: true, notes: "Counted at the branch" }),
    clients.off2.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 22_000, confirm: true }),
  ]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409], "concurrent decisions: exactly one wins");
  const after = await batchOf(clients.col1, id);
  assert.ok(["matched", "discrepancy"].includes(after.batch.status));
  if (after.batch.status === "matched") {
    assert.equal(after.batch.countedPesewas, 22_000);
    assert.equal(after.exceptions.length, 0);
  }
  assert.equal(after.batch.reviewNotes, undefined);
  assert.equal(await balance("a"), before.balance, "reconciliation never changes a balance");
  assert.deepEqual(await ledgerCounts(), before.ledger, "reconciliation posts no journal, posting or receipt");
  batches.a.status = after.batch.status;

  await assert.rejects(db.update(schema.reconciliationBatch).set({ declaredPesewas: 1 }).where(eq(schema.reconciliationBatch.id, id)), "declarations are immutable");
  await assert.rejects(db.delete(schema.reconciliationBatch).where(eq(schema.reconciliationBatch.id, id)), "batches cannot be deleted");
  await assert.rejects(db.delete(schema.reconciliationBatchItem).where(eq(schema.reconciliationBatchItem.batchId, id)), "membership is append-only");
  await assert.rejects(
    db.transaction(async (t) => {
      const [b] = await t.insert(schema.reconciliationBatch).values({ collectorId: ids.col2, reportingDate: D.uns, declaredPesewas: 1, clientSubmissionId: randomUUID(), requestFingerprint: "x" }).returning();
      await t.insert(schema.reconciliationBatchItem).values({ batchId: b.id, transactionId: tx.other.id, cashReceiptId: tx.other.id, amountPesewas: 2_000, statusAtDeclaration: "pending_verification", collectionMethod: "cash" });
    }),
    "another Collector's collection cannot be declared",
  );
  const [{ n }] = (await db.execute(sql`select count(*)::int n from reconciliation_batch where collector_id = ${ids.col2} and reporting_date = ${D.uns}`)).rows;
  assert.equal(n, 0, "the failed declaration rolled back completely");
});

test("concurrent overlapping declarations count each collection once", async () => {
  tx.c4 = await collect("col1", "a", 6_000, D.conc);
  tx.c5 = await collect("col1", "a", 4_000, D.conc);
  const list = [tx.other.id, tx.c4.id, tx.c5.id];
  const [x, y] = await Promise.all([declare(clients.col1, D.conc, 11_000, list), declare(clients.col1, D.conc, 11_000, list)]);
  assert.deepEqual([x.status, y.status].sort(), [201, 409], `${x.text} ${y.text}`);
  batches.conc = data(x.status === 201 ? x : y).batch;
  const [{ n }] = (await db.execute(sql`select count(*)::int n from reconciliation_batch_item i join reconciliation_batch b on b.id = i.batch_id where b.collector_id = ${ids.col1} and b.reporting_date = ${D.conc}`)).rows;
  assert.equal(n, 3);
});

test("pending and rejected collections: discrepancy, one exception, no closure without supported explanation", async () => {
  const id = batches.conc.id;
  assert.equal((await clients.off1.post(`/api/v1/reconciliation/${id}/claim`)).status, 200);
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 11_000, confirm: true })), "PENDING_TRANSACTIONS", "reconciliation never approves pending collections");
  assert.equal((await clients.off2.post(`/api/v1/transactions/${tx.c5.id}/reject`, { reason: "Customer disputes this collection" })).status, 200);
  await approveTx(clients.off2, tx.c4.id);
  await approveTx(clients.off2, tx.other.id);
  const detail = await batchOf(clients.off1, id);
  assert.equal(detail.figures.rejectedPesewas, 4_000);
  assert.equal(detail.figures.approvedPesewas, 8_000);
  assert.ok(detail.findings.some((f) => f.kind === "rejected_unexplained"));
  assert.ok(detail.findings.some((f) => f.kind === "status_changed"));
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 11_000, confirm: true })), "UNEXPLAINED_RECORDS", "a rejection does not explain the cash");
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/flag`, { countedPesewas: 8_000, reason: "short" })), "VALIDATION_ERROR");
  const flagged = await clients.off1.post(`/api/v1/reconciliation/${id}/flag`, { countedPesewas: 8_000, reason: "Counted cash is short of the collections" });
  assert.equal(flagged.status, 200, flagged.text);
  assert.equal(data(flagged).batch.status, "discrepancy");
  const [exception] = data(flagged).exceptions;
  assert.equal(exception.category, "cash_shortage");
  assert.equal(exception.discrepancyPesewas, -4_000);
  assert.equal(exception.status, "investigating");
  assert.equal(code(await clients.off1.post(`/api/v1/reconciliation/${id}/flag`, { countedPesewas: 8_000, reason: "Flagging the same batch again" })), "INVALID_TRANSITION");
  const [{ n }] = (await db.execute(sql`select count(*)::int n from operational_exception where batch_id = ${id}`)).rows;
  assert.equal(n, 1, "one automatic exception per discrepancy");

  assert.equal(code(await clients.off1.post(`/api/v1/exceptions/${exception.id}/resolve`, { outcome: "explained_supported", notes: "Trying to close it from the exception" })), "RESOLVE_THROUGH_BATCH");
  const resolve = (body) => clients.off1.post(`/api/v1/reconciliation/${id}/resolve`, { outcome: "cash_returned_documented", notes: "Branch confirmed the disputed cash handling.", ...body });
  assert.equal(code(await resolve({ countedPesewas: 8_000, returnedPesewas: 0 })), "UNEXPLAINED_DIFFERENCE", "status changes cannot close an unexplained difference");
  assert.equal(code(await resolve({ countedPesewas: 8_000, returnedPesewas: 5_000 })), "VALIDATION_ERROR", "returns only cover rejected or reversed collections");

  // Clarification round-trip with the Collector (no internal notes leak).
  assert.equal((await clients.off1.post(`/api/v1/exceptions/${exception.id}/note`, { body: "Internal: check the customer's statement" })).status, 201);
  assert.equal((await clients.off1.post(`/api/v1/exceptions/${exception.id}/note`, { body: "Did you return the disputed GHS 40 to the customer?", requestClarification: true })).status, 201);
  const seen = await batchOf(clients.col1, id);
  assert.equal(seen.exceptions[0].feedback.length, 1);
  assert.doesNotMatch(JSON.stringify(seen), /Internal: check/);
  assert.equal((await clients.col1.post(`/api/v1/exceptions/${exception.id}/note`, { body: "Yes, returned in front of the assembly man." })).status, 201);
  assert.equal((await clients.col2.post(`/api/v1/exceptions/${exception.id}/note`, { body: "Not my declaration at all" })).status, 404);
  assert.equal((await clients.col1.get(`/api/v1/exceptions/${exception.id}`)).status, 403);

  const resolved = await resolve({ countedPesewas: 8_000, returnedPesewas: 4_000 });
  assert.equal(resolved.status, 200, resolved.text);
  assert.equal(data(resolved).batch.status, "resolved");
  assert.equal(data(resolved).figures.unexplainedPesewas, 0);
  const ex = data(await clients.off2.get(`/api/v1/exceptions/${exception.id}`));
  assert.equal(ex.exception.status, "resolved");
  assert.equal(ex.exception.resolutionOutcome, "cash_returned_documented");
  assert.deepEqual(ex.notes.map((x) => x.kind), ["created", "note", "clarification_request", "clarification_response", "resolution"]);
  await assert.rejects(db.update(schema.exceptionNote).set({ body: "rewritten" }).where(eq(schema.exceptionNote.exceptionId, exception.id)), "notes are append-only");
  await assert.rejects(db.update(schema.operationalException).set({ status: "open" }).where(eq(schema.operationalException.id, exception.id)), "resolved is final");
});

test("excess declaration stays unexplained and is escalated, never forced to agree", async () => {
  tx.c6 = await collect("col1", "a", 5_000, D.exc);
  await approveTx(clients.off1, tx.c6.id);
  const res = await declare(clients.col1, D.exc, 6_000, [tx.c6.id]);
  assert.equal(res.status, 201, res.text);
  const id = data(res).batch.id;
  batches.exc = data(res).batch;
  assert.ok(data(res).findings.some((f) => f.kind === "cash_excess" && f.amountPesewas === 1_000));
  assert.equal((await clients.off3.post(`/api/v1/reconciliation/${id}/claim`)).status, 200);
  assert.equal((await clients.off3.post(`/api/v1/reconciliation/${id}/flag`, { countedPesewas: 6_000, reason: "Extra cash with no record" })).status, 200);
  assert.equal(code(await clients.off3.post(`/api/v1/reconciliation/${id}/resolve`, { countedPesewas: 6_000, outcome: "explained_supported", notes: "Just accept the extra money as fine." })), "UNEXPLAINED_DIFFERENCE");
  const esc = await clients.off3.post(`/api/v1/reconciliation/${id}/escalate`, { reason: "Unexplained excess of GHS 10" });
  assert.equal(esc.status, 200, esc.text);
  assert.equal(data(esc).batch.status, "escalated");
  assert.equal(data(esc).exceptions[0].status, "escalated");
  assert.equal(data(esc).exceptions[0].category, "cash_excess");
  const summary = data(await clients.admin.get("/api/v1/reconciliation/summary"));
  assert.ok(summary.unexplainedExcessPesewas >= 1_000, "excess reported separately");
  assert.ok(summary.escalated >= 1 && summary.exceptions.escalated >= 1);
  const own = data(await clients.col2.get("/api/v1/reconciliation/summary"));
  assert.equal(own.declarations, 0, "Collector summaries are scoped to their own batches");
});

test("a rejected original and its correction count once", async () => {
  tx.c7 = await collect("col1", "a", 3_000, D.cor);
  assert.equal((await clients.off1.post(`/api/v1/transactions/${tx.c7.id}/reject`, { reason: "Amount does not match the slip", requestCorrection: true, instructions: "Recount with the customer and resubmit." })).status, 200);
  tx.c7f = await collect("col1", "a", 3_500, D.cor, { correctsTransactionId: tx.c7.id });
  const p = await preview(clients.col1, D.cor);
  assert.deepEqual(p.eligible.map((r) => r.id), [tx.c7f.id], "the correction carries the physical cash");
  assert.equal(p.eligible[0].cashReceiptId, tx.c7.id);
  assert.equal(code(await declare(clients.col1, D.cor, 6_500, [tx.c7.id, tx.c7f.id])), "DECLARATION_CHANGED");
  const res = await declare(clients.col1, D.cor, 3_500, [tx.c7f.id]);
  assert.equal(res.status, 201, res.text);
  await assert.rejects(
    db.transaction(async (t) => {
      const [b] = await t.insert(schema.reconciliationBatch).values({ collectorId: ids.col1, reportingDate: D.uns, declaredPesewas: 3_000, clientSubmissionId: randomUUID(), requestFingerprint: "x" }).returning();
      await t.insert(schema.reconciliationBatchItem).values({ batchId: b.id, transactionId: tx.c7.id, cashReceiptId: tx.c7.id, amountPesewas: 3_000, statusAtDeclaration: "rejected", collectionMethod: "cash" });
    }),
    "one physical cash receipt is declared once",
  );
});

test("unsynchronized records and manual exceptions block closure until handled", async () => {
  tx.c8 = await collect("col1", "a", 2_500, D.uns);
  await approveTx(clients.off1, tx.c8.id);
  assert.equal(code(await declare(clients.col1, D.uns, 2_500, [tx.c8.id], { unsyncedCount: 2 })), "VALIDATION_ERROR", "sync first or explain");
  const res = await declare(clients.col1, D.uns, 2_500, [tx.c8.id], { unsyncedCount: 2, unsyncedExplanation: "Phone battery died before sync of two receipts" });
  assert.equal(res.status, 201, res.text);
  const id = data(res).batch.id;
  assert.equal(data(res).exceptions.length, 1);
  assert.ok(data(res).findings.some((f) => f.kind === "unsynchronized"));
  assert.equal((await clients.off2.post(`/api/v1/reconciliation/${id}/claim`)).status, 200);
  assert.equal(code(await clients.off2.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 2_500, confirm: true })), "OPEN_EXCEPTIONS");

  const [unsynced] = (await db.select().from(schema.operationalException).where(eq(schema.operationalException.batchId, id)));
  assert.equal(code(await clients.off2.post(`/api/v1/exceptions/${unsynced.id}/assign`, { assigneeId: ids.off3 })), "FORBIDDEN", "officers only take unassigned exceptions for themselves");
  assert.equal(code(await clients.admin.post(`/api/v1/exceptions/${unsynced.id}/assign`, { assigneeId: ids.col1 })), "VALIDATION_ERROR");
  assert.equal((await clients.admin.post(`/api/v1/exceptions/${unsynced.id}/assign`, { assigneeId: ids.off2 })).status, 200);
  assert.equal(code(await clients.off2.post(`/api/v1/exceptions/${unsynced.id}/resolve`, { outcome: "not_an_issue", notes: "Records synchronized later the same evening." })), "VALIDATION_ERROR");
  const ok = await clients.off2.post(`/api/v1/exceptions/${unsynced.id}/resolve`, { outcome: "explained_supported", notes: "Both records synchronized later and were declared separately." });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await clients.off2.post(`/api/v1/reconciliation/${id}/match`, { countedPesewas: 2_500, confirm: true })).status, 200);

  const key = randomUUID();
  const manual = { requestKey: key, category: "field_assignment", severity: "low", title: "Customer moved market stall", description: "Collector reports the customer moved to the lorry station market." };
  const m1 = await clients.off2.post("/api/v1/exceptions", manual);
  assert.equal(m1.status, 201, m1.text);
  const m2 = await clients.off2.post("/api/v1/exceptions", manual);
  assert.equal(data(m2).exception.id, data(m1).exception.id, "idempotent report");
  assert.match(data(m1).exception.reference, /^EXC-\d{6}$/);
  assert.equal((await clients.col1.get("/api/v1/exceptions")).status, 403);
  assert.equal((await clients.col1.post("/api/v1/exceptions", { ...manual, requestKey: randomUUID() })).status, 403);
  const esc = await clients.admin.post(`/api/v1/exceptions/${data(m1).exception.id}/escalate`, { reason: "Needs a route review by management" });
  assert.equal(data(esc).exception.status, "escalated");
  const list = data(await clients.off1.get("/api/v1/exceptions?status=escalated&pageSize=100"));
  assert.ok(list.exceptions.some((x) => x.id === data(m1).exception.id));
});

test("reversal after reconciliation opens one follow-up exception without rewriting the result", async () => {
  const id = batches.a.id;
  const requested = await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" });
  assert.equal(requested.status, 201, requested.text);
  await approveTx(clients.off3, data(requested).transaction.id);
  const detail = await batchOf(clients.off1, id);
  assert.equal(detail.batch.status, batches.a.status, "the completed reconciliation is kept unchanged");
  assert.equal(detail.figures.reversedPesewas, 10_000, "the reversal is shown separately");
  const followUps = detail.exceptions.filter((x) => x.category === "reversal_discrepancy");
  if (batches.a.status === "matched") {
    assert.equal(followUps.length, 1);
    const ex = followUps[0];
    assert.equal(code(await clients.off1.post(`/api/v1/exceptions/${ex.id}/resolve`, { outcome: "explained_supported", notes: "Cash was returned at the branch counter." })), "NOT_ASSIGNED");
    assert.equal((await clients.off1.post(`/api/v1/exceptions/${ex.id}/assign`, { assigneeId: ids.off1 })).status, 200);
    const ok = await clients.off1.post(`/api/v1/exceptions/${ex.id}/resolve`, { outcome: "cash_returned_documented", notes: "Branch cash book shows the GHS 100 refund." });
    assert.equal(ok.status, 200, ok.text);
  }
});

test("audit events and notification intents are recorded with each decision", async () => {
  const events = (await db.select({ action: schema.bankingAuditEvent.action, result: schema.bankingAuditEvent.result }).from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.entityType, "reconciliation_batch"), inArray(schema.bankingAuditEvent.entityId, [batches.a.id, batches.conc.id, batches.exc.id]))));
  const actions = new Set(events.map((e) => `${e.action}:${e.result}`));
  for (const a of ["reconciliation.declare:success", "reconciliation.assign:success", "reconciliation.claim:success", "reconciliation.flag:success", "reconciliation.resolve:success", "reconciliation.escalate:success", "reconciliation.claim:denied"]) {
    assert.ok(actions.has(a), `missing ${a}`);
  }
  const intents = await db.select().from(schema.bankingNotificationIntent).where(sql`${schema.bankingNotificationIntent.eventKey} like ${`reconciliation-%/collector/${batches.conc.id}%`}`);
  assert.deepEqual(intents.map((i) => i.eventKey.split("/")[0]).sort(), ["reconciliation-discrepancy", "reconciliation-resolved", "reconciliation-submitted"]);
  assert.ok(intents.every((i) => i.status === "delivered" && i.transactionId === null));
  assert.ok(emailOutbox.all().some((m) => m.to === people.col1.email && /cash declaration REC-/.test(m.subject)));
  assert.ok(!emailOutbox.all().some((m) => m.to === people.cust1.email && /declaration|exception/i.test(m.subject)), "customers never see reconciliation notices");
});
