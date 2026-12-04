// Phase 9C integration tests: independent verification, the balanced ledger,
// receipts, corrections, reversals, customer verification and statements.
// Runs only on the disposable Neon test branch (TEST_DATABASE_URL): financial
// records are append-only, so nothing created here is deleted afterwards.
// Email/SMS use the in-memory capture transport.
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
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.93.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
}

const person = (key, role) => ({ name: `T9C ${key} ${SUFFIX}`, email: `t9c${key}-${SUFFIX}@${DOMAIN}`, username: `t9c_${key}_${SUFFIX}`, password: `Test-${randomBytes(9).toString("base64url")}-pass`, role });
const people = {
  admin: person("adm", "administrator"),
  off1: person("off1", "bank_officer"),
  off2: person("off2", "bank_officer"),
  off3: person("off3", "bank_officer"),
  col1: person("col1", "collector"),
  col2: person("col2", "collector"),
  cust1: person("cus1", "customer"),
  cust2: person("cus2", "customer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));
const today = accraToday();
const data = (res) => res.body?.data;

async function signInFully(client, acct) {
  assert.equal((await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password })).status, 200);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal((await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) })).status, 200);
}

async function makeCustomer(key, collector, portal) {
  const [row] = await db
    .insert(schema.customer)
    .values({ fullName: `T9C Customer ${key} ${SUFFIX}`, phone: "+233201234567", email: `t9cc${key}-${SUFFIX}@${DOMAIN}`, address: "4 Station Road", area: "Nkrankwanta Central", status: "active", assignedCollectorId: collector, registeredBy: ids.admin, portalUserId: portal, portalLinkedAt: new Date(), portalLinkedBy: ids.admin })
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
  const res = await clients[collectorKey].post("/api/v1/collections", {
    clientSubmissionId: randomUUID(),
    customerId: customers[customerKey].id,
    accountId: accounts[customerKey].id,
    type: "deposit",
    amountPesewas,
    method: "cash",
    collectedAt: new Date(Date.now() - 600_000).toISOString(),
    notes: "",
    ...extra,
  });
  assert.equal(res.status, 201, res.text);
  return data(res).collection;
}

const balance = async (key) => data(await clients.off1.get(`/api/v1/accounts/${accounts[key].id}/summary`)).balance.balancePesewas;
const journals = (transactionId) => db.select().from(schema.ledgerJournal).where(eq(schema.ledgerJournal.transactionId, transactionId));
const approve = (client, id, body = { confirm: true }) => client.post(`/api/v1/transactions/${id}/approve`, body);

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
  tx.asg1 = await assignment("a", "col1");
  tx.asg2 = await assignment("a", "col1");
  tx.c1 = await collect("col1", "a", 10_000, { assignmentId: tx.asg1.id });
  tx.c2 = await collect("col1", "a", 5_000, { assignmentId: tx.asg2.id });
  tx.c3 = await collect("col1", "a", 2_500);
  tx.cb = await collect("col2", "b", 3_000);
});

after(async () => {
  // Financial records are append-only: test data stays on the disposable branch. Sign the test users out.
  const uids = Object.values(ids);
  if (uids.length) await db.delete(schema.session).where(inArray(schema.session.userId, uids));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("Phase 9B pending collections enter the queue; reviewers are assigned or claim, never take over", async () => {
  const list = await clients.off1.get(`/api/v1/transactions?status=pending_verification&search=${SUFFIX}`);
  assert.equal(list.status, 200, list.text);
  assert.ok([tx.c1, tx.c2, tx.c3, tx.cb].every((c) => data(list).transactions.some((t) => t.id === c.id && t.status === "pending_verification")));
  assert.equal(await balance("a"), 0, "pending collections do not change the balance");

  assert.equal((await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/assign-reviewer`, { reviewerId: ids.col1 })).status, 400);
  const assigned = await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/assign-reviewer`, { reviewerId: ids.off2, reason: "Branch rota" });
  assert.equal(data(assigned).transaction.assignedReviewerId, ids.off2);
  assert.equal((await clients.off1.post(`/api/v1/transactions/${tx.c1.id}/claim`)).body.error.code, "REVIEW_ASSIGNED_ELSEWHERE");
  assert.equal((await approve(clients.off1, tx.c1.id)).body.error.code, "REVIEW_ASSIGNED_ELSEWHERE");
  assert.equal(data(await clients.off1.post(`/api/v1/transactions/${tx.c2.id}/claim`)).transaction.assignedReviewerId, ids.off1);
  assert.equal((await clients.col1.post(`/api/v1/transactions/${tx.c3.id}/claim`)).status, 403);
  const mine = await clients.off2.get("/api/v1/transactions?queue=mine&status=pending_verification");
  assert.ok(data(mine).transactions.some((t) => t.id === tx.c1.id));
  // Collectors see only their own transactions.
  assert.equal((await clients.col2.get(`/api/v1/transactions/${tx.c1.id}`)).status, 404);
  assert.equal((await clients.cust1.get("/api/v1/transactions")).status, 403);
});

test("only an independent, eligible Bank Officer approves; confirmation is explicit", async () => {
  assert.equal((await approve(clients.admin, tx.c3.id)).status, 403);
  assert.equal((await approve(clients.col1, tx.c3.id)).status, 403);
  assert.equal((await approve(clients.off1, tx.c3.id, {})).status, 400);
  // A transaction made by an officer cannot be approved by that officer (maker-checker).
  const [own] = await db
    .insert(schema.bankTransaction)
    .values({ customerId: customers.b.id, accountId: accounts.b.id, type: "deposit", direction: "credit", amountPesewas: 700, channel: "branch", initiatedBy: ids.off3, notes: "T9C branch deposit" })
    .returning();
  tx.own = own;
  assert.equal((await approve(clients.off3, own.id)).body.error.code, "SELF_APPROVAL_FORBIDDEN");
  await assert.rejects(db.update(schema.bankTransaction).set({ status: "approved", reviewedBy: ids.off3, reviewedAt: new Date() }).where(eq(schema.bankTransaction.id, own.id)));
  // Suspended officers are refused even with a live session.
  await db.update(schema.user).set({ status: "suspended" }).where(eq(schema.user.id, ids.off3));
  assert.equal((await approve(clients.off3, tx.cb.id)).status, 403);
  await db.update(schema.user).set({ status: "active" }).where(eq(schema.user.id, ids.off3));
  const [row] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.cb.id));
  assert.equal(row.status, "pending_verification");
});

test("approval posts one balanced journal and one receipt, atomically, even under concurrent retries", async () => {
  emailOutbox.clear?.();
  const results = await Promise.all([approve(clients.off2, tx.c1.id), approve(clients.off2, tx.c1.id), approve(clients.off2, tx.c1.id)]);
  assert.ok(results.every((r) => r.status === 200), results.map((r) => r.text).join("\n"));
  assert.equal(results.filter((r) => data(r).duplicate === false).length, 1);
  const [journal, ...extra] = await journals(tx.c1.id);
  assert.equal(extra.length, 0);
  const postings = await db.select().from(schema.ledgerPosting).where(eq(schema.ledgerPosting.journalId, journal.id));
  assert.deepEqual(postings.map((p) => `${p.ledgerAccount}:${p.direction}:${p.amountPesewas}`).sort(), ["customer_deposits:credit:10000", "field_cash_clearing:debit:10000"]);
  const receipts = await db.select().from(schema.financialReceipt).where(eq(schema.financialReceipt.transactionId, tx.c1.id));
  assert.equal(receipts.length, 1);
  tx.receipt1 = receipts[0];
  assert.equal(await balance("a"), 10_000);

  const detail = data(await clients.off2.get(`/api/v1/transactions/${tx.c1.id}`));
  assert.equal(detail.transaction.status, "approved");
  assert.equal(detail.transaction.reviewedBy, ids.off2);
  assert.equal(detail.journal.postings.length, 2);
  assert.ok(detail.events.some((e) => e.action === "transaction.approve" && e.result === "success"));
  const posted = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.entityId, journal.id), eq(schema.bankingAuditEvent.action, "ledger.post")));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].correlationId, journal.correlationId);
  const asg = data(await clients.admin.get(`/api/v1/assignments/${tx.asg1.id}`)).assignment;
  assert.equal(asg.status, "completed");

  // One notification intent per recipient and event; repeats reuse it.
  const intents = await db.select().from(schema.bankingNotificationIntent).where(eq(schema.bankingNotificationIntent.transactionId, tx.c1.id));
  assert.deepEqual(intents.map((i) => i.eventKey).sort(), [`collection-approved/collector/${tx.c1.id}`, `transaction-approved/customer/${tx.c1.id}`]);
  assert.ok(intents.every((i) => i.status === "delivered"));

  const again = await approve(clients.off2, tx.c1.id);
  assert.equal(data(again).duplicate, true);
  assert.equal((await approve(clients.off1, tx.c1.id)).body.error.code, "ALREADY_DECIDED");
  assert.equal((await journals(tx.c1.id)).length, 1);
});

test("a failure during approval rolls back the decision, journal and postings", async () => {
  await db.execute(sql.raw(`create or replace function t9c_fail_receipt() returns trigger language plpgsql as $$ begin if NEW.transaction_id = '${tx.c3.id}' then raise exception 'injected failure'; end if; return NEW; end $$`));
  await db.execute(sql`create trigger t9c_fail_receipt before insert on financial_receipt for each row execute function t9c_fail_receipt()`);
  try {
    assert.equal((await approve(clients.off1, tx.c3.id)).status, 500);
  } finally {
    await db.execute(sql`drop trigger t9c_fail_receipt on financial_receipt`);
    await db.execute(sql`drop function t9c_fail_receipt()`);
  }
  const [row] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.c3.id));
  assert.equal(row.status, "pending_verification");
  assert.equal(row.reviewedBy, null);
  assert.equal((await journals(tx.c3.id)).length, 0);
  assert.equal((await db.select().from(schema.ledgerPosting).where(eq(schema.ledgerPosting.transactionId, tx.c3.id))).length, 0);
  const events = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.entityId, tx.c3.id), eq(schema.bankingAuditEvent.action, "transaction.approve")));
  assert.ok(events.every((e) => e.result !== "success"));
  assert.equal(await balance("a"), 10_000);
  // The retry after the failure succeeds exactly once.
  assert.equal(data(await approve(clients.off1, tx.c3.id)).duplicate, false);
  assert.equal(await balance("a"), 12_500);
});

test("database guards: append-only ledger, balanced journals, no deletes, valid transitions", async () => {
  const [journal] = await journals(tx.c1.id);
  await assert.rejects(db.update(schema.ledgerPosting).set({ amountPesewas: 1 }).where(eq(schema.ledgerPosting.journalId, journal.id)));
  await assert.rejects(db.delete(schema.ledgerPosting).where(eq(schema.ledgerPosting.journalId, journal.id)));
  await assert.rejects(db.delete(schema.ledgerJournal).where(eq(schema.ledgerJournal.id, journal.id)));
  await assert.rejects(db.update(schema.financialReceipt).set({ amountPesewas: 1 }).where(eq(schema.financialReceipt.id, tx.receipt1.id)));
  await assert.rejects(db.delete(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.cb.id)), "pending transactions cannot be deleted");
  await assert.rejects(db.update(schema.bankTransaction).set({ amountPesewas: 1 }).where(eq(schema.bankTransaction.id, tx.c1.id)));
  await assert.rejects(db.update(schema.bankTransaction).set({ status: "pending_verification" }).where(eq(schema.bankTransaction.id, tx.c1.id)));
  await assert.rejects(db.update(schema.bankTransaction).set({ status: "reversed" }).where(eq(schema.bankTransaction.id, tx.c1.id)), "reversed only by an approved reversal");
  await assert.rejects(db.insert(schema.ledgerJournal).values({ transactionId: tx.c1.id, kind: "collection", approvedBy: ids.off2, correlationId: "dup" }), "one journal per transaction");
  await assert.rejects(db.insert(schema.ledgerJournal).values({ transactionId: tx.cb.id, kind: "collection", approvedBy: ids.off1, correlationId: "pending" }), "pending transactions never post");
  await assert.rejects(
    db.insert(schema.financialReceipt).values({ transactionId: tx.cb.id, journalId: journal.id, customerId: customers.b.id, accountId: accounts.b.id, amountPesewas: 3_000, approvedBy: ids.off1, approvedAt: new Date() }),
  );
  // An unbalanced journal (one line) is refused at commit.
  await assert.rejects(
    db.transaction(async (trx) => {
      const now = new Date();
      await trx.update(schema.bankTransaction).set({ status: "approved", reviewedBy: ids.off1, reviewedAt: now }).where(eq(schema.bankTransaction.id, tx.own.id));
      const [j] = await trx.insert(schema.ledgerJournal).values({ transactionId: tx.own.id, kind: "collection", approvedBy: ids.off1, correlationId: "unbalanced", postedAt: now }).returning();
      await trx.insert(schema.ledgerPosting).values({ journalId: j.id, transactionId: tx.own.id, ledgerAccount: "customer_deposits", bankAccountId: accounts.b.id, direction: "credit", amountPesewas: 700, postedAt: now });
    }),
  );
  const [own] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.own.id));
  assert.equal(own.status, "pending_verification");
});

test("rejection posts nothing; one linked correction needs a new independent approval", async () => {
  assert.equal((await clients.off1.post(`/api/v1/transactions/${tx.c2.id}/reject`, { reason: "short" })).status, 400);
  assert.equal((await clients.off1.post(`/api/v1/transactions/${tx.c2.id}/reject`, { reason: "Amount does not match the cash count", requestCorrection: true })).status, 400);
  const rejected = await clients.off1.post(`/api/v1/transactions/${tx.c2.id}/reject`, { reason: "Amount does not match the cash count", requestCorrection: true, instructions: "Recount with the customer and resubmit the counted amount." });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal(data(rejected).transaction.status, "rejected");
  assert.equal((await journals(tx.c2.id)).length, 0);
  assert.equal(await balance("a"), 12_500);
  assert.equal(data(await clients.admin.get(`/api/v1/assignments/${tx.asg2.id}`)).assignment.status, "in_progress", "a rejection never completes the visit");
  const mine = data(await clients.col1.get(`/api/v1/collections/${tx.c2.id}`)).collection;
  assert.equal(mine.correctionRequested, true);
  assert.match(mine.correctionInstructions, /Recount/);

  // Customers see the status, never the internal reason.
  const own = await clients.cust1.get("/api/v1/customer/transactions");
  assert.ok(data(own).transactions.some((t) => t.id === tx.c2.id && t.status === "rejected"));
  assert.ok(!own.text.includes("cash count"));

  assert.equal((await collect("col1", "a", 4_000, { assignmentId: tx.asg2.id, correctsTransactionId: tx.c3.id }).catch(() => null)), null, "approved originals cannot be corrected");
  const correction = await collect("col1", "a", 4_500, { assignmentId: tx.asg2.id, correctsTransactionId: tx.c2.id });
  tx.c2fix = correction;
  assert.equal(correction.correctsReference, tx.c2.reference);
  const second = await clients.col1.post("/api/v1/collections", { clientSubmissionId: randomUUID(), customerId: customers.a.id, accountId: accounts.a.id, assignmentId: tx.asg2.id, correctsTransactionId: tx.c2.id, type: "deposit", amountPesewas: 4_500, method: "cash", collectedAt: new Date().toISOString(), notes: "" });
  assert.equal(second.status, 409);
  assert.equal(data(await approve(clients.off2, correction.id)).transaction.status, "approved");
  const [original] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.c2.id));
  assert.equal(original.status, "rejected");
  assert.equal(original.amountPesewas, 5_000);
  assert.equal(await balance("a"), 17_000);
});

test("reversal: requested by an Administrator, approved independently, compensating and preserving the original", async () => {
  assert.equal((await clients.off1.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" })).status, 403);
  assert.equal((await clients.admin.post(`/api/v1/transactions/${tx.c2.id}/reversal`, { reason: "Rejected item cannot be reversed" })).body.error.code, "REVERSAL_NOT_ELIGIBLE");
  const requested = await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" });
  assert.equal(requested.status, 201, requested.text);
  const reversal = data(requested).transaction;
  assert.equal(reversal.type, "reversal");
  assert.equal(reversal.amountPesewas, 10_000);
  assert.equal(data(await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" })).duplicate, true);
  assert.equal(await balance("a"), 17_000, "a pending reversal changes nothing");
  assert.equal((await approve(clients.admin, reversal.id)).status, 403);
  assert.equal(data(await approve(clients.off1, reversal.id)).transaction.status, "approved");
  assert.equal(await balance("a"), 7_000);
  const [original] = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, tx.c1.id));
  assert.equal(original.status, "reversed");
  assert.equal((await journals(tx.c1.id)).length, 1, "the original posting is kept");
  assert.equal((await journals(reversal.id)).length, 1);
  // Repeating the request returns the existing (approved) reversal; no second reversal is created.
  const repeat = data(await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" }));
  assert.deepEqual([repeat.duplicate, repeat.transaction.id], [true, reversal.id]);
  assert.equal((await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.reversesTransactionId, tx.c1.id))).length, 1);
  await assert.rejects(
    db.insert(schema.bankTransaction).values({ customerId: customers.a.id, accountId: accounts.a.id, type: "reversal", direction: "debit", amountPesewas: 10_000, channel: "branch", initiatedBy: ids.admin, reversesTransactionId: tx.c1.id }),
    "a reversed transaction cannot be reversed again",
  );
  const receipt = data(await clients.cust1.get(`/api/v1/customer/receipts/${tx.receipt1.id}`)).receipt;
  assert.equal(receipt.reversed, true);
  assert.equal(receipt.reversalReference, reversal.reference);
  tx.reversal = reversal;
});

test("customer verification, receipts and statements are scoped to the customer's own records", async () => {
  const verify = await clients.cust1.get(`/api/v1/customer/verify?reference=${tx.c1.reference}`);
  assert.equal(verify.status, 200, verify.text);
  assert.equal(data(verify).transaction.status, "reversed");
  assert.equal(data(verify).transaction.receiptAvailable, true);
  const foreign = await clients.cust1.get(`/api/v1/customer/verify?reference=${tx.cb.reference}`);
  const unknown = await clients.cust1.get("/api/v1/customer/verify?reference=TXN-99999999");
  assert.equal(foreign.status, 404);
  assert.deepEqual(foreign.body, unknown.body);
  const rejected = await clients.cust1.get(`/api/v1/customer/verify?reference=${tx.c2.reference}`);
  assert.ok(!rejected.text.includes("cash count") && !rejected.text.includes(ids.off1));

  assert.equal((await clients.cust2.get(`/api/v1/customer/receipts/${tx.receipt1.id}`)).status, 404);
  assert.equal((await clients.col2.get(`/api/v1/receipts/${tx.receipt1.id}`)).status, 404);
  assert.equal((await clients.col1.get(`/api/v1/receipts/${tx.receipt1.id}`)).status, 200);
  const own = data(await clients.cust1.get("/api/v1/customer/receipts"));
  assert.equal(own.total, 3);
  assert.ok(own.receipts.every((r) => r.verifiedBy === "Independently verified by a Bank Officer"));

  const statement = await clients.cust1.get(`/api/v1/customer/accounts/${accounts.a.id}/statement?from=${today}&to=${today}`);
  assert.equal(statement.status, 200, statement.text);
  const s = data(statement).statement;
  assert.equal(s.openingBalancePesewas, 0);
  assert.equal(s.creditsPesewas, 17_000);
  assert.equal(s.debitsPesewas, 10_000);
  assert.equal(s.closingBalancePesewas, s.openingBalancePesewas + s.creditsPesewas - s.debitsPesewas);
  assert.equal(s.closingBalancePesewas, await balance("a"));
  assert.equal(s.lines.length, 4, "three approved credits and the reversal debit");
  assert.equal(s.lines.at(-1).balancePesewas, s.closingBalancePesewas);
  assert.ok(!s.lines.some((l) => l.reference === tx.c2.reference), "rejected transactions never appear");
  const earlier = data(await clients.cust1.get(`/api/v1/customer/accounts/${accounts.a.id}/statement?from=2020-01-01&to=2020-01-31`)).statement;
  assert.deepEqual([earlier.openingBalancePesewas, earlier.closingBalancePesewas, earlier.lines.length], [0, 0, 0]);
  assert.equal((await clients.cust2.get(`/api/v1/customer/accounts/${accounts.a.id}/statement?from=${today}&to=${today}`)).status, 404);
  assert.equal((await clients.col1.get(`/api/v1/accounts/${accounts.a.id}/statement?from=${today}&to=${today}`)).status, 403);
  assert.equal(data(await clients.off1.get(`/api/v1/accounts/${accounts.a.id}/statement?from=${today}&to=${today}`)).statement.closingBalancePesewas, 7_000);

  // Collectors still receive no balances.
  const colAccounts = data(await clients.col1.get(`/api/v1/accounts?customerId=${customers.a.id}`));
  assert.ok(colAccounts.accounts.every((a) => !("balancePesewas" in a)));
  const ops = data(await clients.admin.get("/api/v1/operations/summary"));
  assert.ok(ops.financial.approvedCount >= 2 && ops.financial.reversedCount >= 1);
});
