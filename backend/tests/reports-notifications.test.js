// Phase 9F integration tests: reports, persistent notifications, delivery
// management, scheduled reminders, audit viewer and enforced settings.
// Runs only on the disposable Neon test branch (TEST_DATABASE_URL); email and
// SMS use the in-memory capture transports and nothing is sent externally.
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
const { and, eq, inArray, like, sql } = await import("drizzle-orm");
const { emailOutbox } = await import("../src/services/email.service.js");
const { smsOutbox } = await import("../src/services/sms.service.js");
const { createProvisionedUser } = await import("../src/services/provisioning.service.js");
const { accraToday, addIsoDays } = await import("../src/libs/banking-rules.js");
const notifications = await import("../src/services/banking-notification.service.js");
const { runReminders } = await import("../src/services/reminder.service.js");
const { escapeCsvValue, pesewasDecimal } = await import("../src/libs/csv.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const ids = {};
const customers = {};
const accounts = {};
const tx = {};
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.96.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
}

const person = (key, role) => ({ name: `T9F ${key} ${SUFFIX}`, email: `t9f${key}-${SUFFIX}@${DOMAIN}`, username: `t9f_${key}_${SUFFIX}`, password: `Test-${randomBytes(9).toString("base64url")}-pass`, role });
const people = {
  admin: person("adm", "administrator"),
  off1: person("off1", "bank_officer"),
  off2: person("off2", "bank_officer"),
  col1: person("col1", "collector"),
  col2: person("col2", "collector"),
  cust1: person("cus1", "customer"),
};
const clients = Object.fromEntries(Object.keys(people).map((k) => [k, new TestClient()]));
const data = (res) => res.body?.data;
const code = (res) => res.body?.error?.code;
const today = accraToday();
const yesterday = addIsoDays(today, -1);
const report = async (client, id, query = {}) => client.get(`/api/v1/reports/${id}?${new URLSearchParams(query)}`);
const card = (payload, key) => payload.summary.find((c) => c.key === key)?.value;

async function signInFully(client, acct) {
  assert.equal((await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password })).status, 200);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal((await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) })).status, 200);
}

async function makeCustomer(key, collector, portal, name) {
  const created = new Date(Date.now() - 3 * 86_400_000);
  const [row] = await db
    .insert(schema.customer)
    .values({ fullName: name ?? `T9F Customer ${key} ${SUFFIX}`, phone: "+233201234567", email: `t9fc${key}-${SUFFIX}@${DOMAIN}`, address: "4 Station Road", area: "Nkrankwanta Central", status: "active", assignedCollectorId: collector, registeredBy: ids.admin, portalUserId: portal, portalLinkedAt: portal ? created : null, portalLinkedBy: portal ? ids.admin : null, createdAt: created })
    .returning();
  await db.insert(schema.customerKyc).values({ customerId: row.id, status: "verified", submittedBy: ids.off1, reviewedBy: ids.admin });
  customers[key] = row;
  const [account] = await db.insert(schema.bankAccount).values({ customerId: row.id, type: "savings", createdBy: ids.admin, createdAt: created, openedOn: addIsoDays(today, -3) }).returning();
  accounts[key] = account;
}

async function collect(collectorKey, customerKey, amountPesewas, extra = {}) {
  const res = await clients[collectorKey].post("/api/v1/collections", {
    clientSubmissionId: randomUUID(),
    customerId: customers[customerKey].id,
    accountId: accounts[customerKey].id,
    type: "deposit",
    amountPesewas,
    method: "cash",
    collectedAt: new Date(Date.now() - 300_000).toISOString(),
    notes: "",
    ...extra,
  });
  assert.equal(res.status, 201, res.text);
  return data(res).collection;
}
const approve = async (client, id) => {
  const res = await client.post(`/api/v1/transactions/${id}/approve`, { confirm: true });
  assert.equal(res.status, 200, res.text);
  return data(res);
};

/** Records one synthetic notification intent for customer a and returns its delivery rows after processing. */
async function syntheticIntent(label, { sms = true, customerKey = "a", process = true } = {}) {
  const eventKey = `t9f-${label}/customer/${SUFFIX}/${randomUUID()}`;
  const intent = { eventKey, transactionId: null, recipient: "customer", template: "transactionDecision", payload: { recipientId: customers[customerKey].id, data: { event: "approved", reference: "TXN-00000000", amount: "GHS 1.00", maskedAccount: "••••0000", receiptReference: null }, ...(sms ? { sms: "NKB: synthetic delivery test." } : {}) } };
  await db.transaction((t) => notifications.recordIntents(t, [intent]));
  if (process) await notifications.processDeliveries({ eventKeys: [eventKey] });
  return { eventKey, rows: async () => db.select().from(schema.notificationDelivery).where(eq(schema.notificationDelivery.eventKey, eventKey)) };
}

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
  await db.update(schema.user).set({ phoneNumber: "+233241234567", phoneNumberVerified: true }).where(eq(schema.user.id, ids.cust1));
  for (const key of Object.keys(people)) await signInFully(clients[key], people[key]);
  await makeCustomer("a", ids.col1, ids.cust1);
  // A name that a spreadsheet would evaluate as a formula.
  await makeCustomer("b", ids.col2, null, `=HYPERLINK("http://x.invalid") T9F ${SUFFIX}`);
  emailOutbox.clear();
  smsOutbox.clear();
});

after(async () => {
  // Restore default settings on the shared test branch.
  await db.update(schema.systemSetting).set({ value: { defaultPeriodDays: 30 }, updatedBy: ids.admin }).where(eq(schema.systemSetting.key, "reports")).catch(() => {});
  await db.update(schema.systemSetting).set({ value: { bankingEmail: true, bankingSms: true }, updatedBy: ids.admin }).where(eq(schema.systemSetting.key, "delivery")).catch(() => {});
  const uids = Object.values(ids);
  if (uids.length) await db.delete(schema.session).where(inArray(schema.session.userId, uids));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("financial activity: corrections, reversals and date boundaries", async () => {
  tx.c1 = await collect("col1", "a", 10_000);
  await approve(clients.off1, tx.c1.id);
  // Exactly at the Africa/Accra midnight (UTC+0) that starts today, and 1 ms before it.
  tx.c2 = await collect("col1", "a", 5_000, { method: "mobile_money", collectedAt: `${today}T00:00:00.000Z` });
  tx.c4 = await collect("col1", "a", 700, { collectedAt: new Date(Date.parse(`${today}T00:00:00.000Z`) - 1).toISOString() });
  tx.c3 = await collect("col1", "a", 2_000);
  const rejected = await clients.off1.post(`/api/v1/transactions/${tx.c3.id}/reject`, { reason: "Amount does not match the cash count", requestCorrection: true, instructions: "Recount with the customer and resubmit." });
  assert.equal(rejected.status, 200, rejected.text);
  tx.c3b = await collect("col1", "a", 2_500, { correctsTransactionId: tx.c3.id });
  await approve(clients.off2, tx.c3b.id);
  const reversal = await clients.admin.post(`/api/v1/transactions/${tx.c1.id}/reversal`, { reason: "Duplicate collection entered" });
  assert.equal(reversal.status, 201, reversal.text);
  tx.rev = data(reversal).transaction;
  await approve(clients.off2, tx.rev.id);
});

test("collection reports count each physical collection once and respect Accra day boundaries", async () => {
  const todayReport = data(await report(clients.admin, "collections", { from: today, to: today, collectorId: ids.col1 }));
  assert.equal(todayReport.total, 3, "c1, c2 and the correction; the superseded original is not a second collection");
  assert.equal(card(todayReport, "recordedAmount"), 17_500);
  assert.equal(card(todayReport, "approvedAmount"), 12_500);
  assert.equal(card(todayReport, "netPosted"), 2_500, "the reversed approval is offset by its reversal");
  assert.equal(card(todayReport, "pendingAmount"), 5_000);
  assert.equal(card(todayReport, "cash"), 12_500);
  assert.equal(todayReport.period.timeZone, "Africa/Accra");
  assert.equal(todayReport.period.endExclusive, addIsoDays(today, 1));
  const yesterdayReport = data(await report(clients.admin, "collections", { from: yesterday, to: yesterday, collectorId: ids.col1 }));
  assert.equal(yesterdayReport.total, 1);
  assert.equal(card(yesterdayReport, "recordedAmount"), 700);
  const both = data(await report(clients.admin, "collections", { from: yesterday, to: today, collectorId: ids.col1 }));
  assert.equal(both.total, 4, "adjacent periods neither omit nor duplicate the midnight record");
});

test("transaction and account reports use ledger postings and historical balances", async () => {
  const txReport = data(await report(clients.off1, "transactions", { from: today, to: today, customerId: customers.a.id }));
  assert.equal(txReport.total, 6);
  assert.equal(card(txReport, "postedCollections"), 12_500);
  assert.equal(card(txReport, "postedReversals"), 10_000);
  assert.equal(card(txReport, "pending"), 2);
  assert.equal(card(txReport, "pendingAmount"), 5_700, "pending items are never posted");
  const pending = data(await report(clients.off1, "transactions", { from: today, to: today, customerId: customers.a.id, status: "pending_verification" }));
  assert.equal(pending.total, 2);
  assert.ok(pending.rows.every((r) => r.status === "pending_verification"));
  const page2 = data(await report(clients.off1, "transactions", { from: today, to: today, customerId: customers.a.id, pageSize: 4, page: 2, sort: "oldest" }));
  assert.equal(page2.rows.length, 2);
  assert.equal(page2.total, 6);

  const now = data(await report(clients.admin, "accounts", { from: today, to: today, customerId: customers.a.id }));
  assert.equal(card(now, "balance"), 2_500);
  assert.equal(card(now, "credits"), 12_500);
  assert.equal(card(now, "debits"), 10_000);
  const before = data(await report(clients.admin, "accounts", { from: yesterday, to: yesterday, customerId: customers.a.id }));
  assert.equal(card(before, "total"), 1, "the account existed yesterday");
  assert.equal(card(before, "balance"), 0, "today's postings are not in yesterday's balance");
  assert.equal(before.rows[0].balancePesewas, 0);
});

test("report access, validation and CSV export are enforced on the server", async () => {
  const own = data(await report(clients.col1, "collections", { from: today, to: today, collectorId: ids.col2 }));
  assert.equal(own.total, 3, "a Collector always gets their own field work, whatever they ask for");
  assert.equal((await report(clients.col1, "transactions")).status, 403);
  assert.equal((await report(clients.col1, "loans")).status, 403);
  assert.equal((await report(clients.cust1, "collections")).status, 403);
  assert.equal((await clients.cust1.get("/api/v1/reports")).status, 403);
  const catalogue = data(await clients.col1.get("/api/v1/reports")).reports.map((r) => r.id).sort();
  assert.deepEqual(catalogue, ["collections", "reconciliation"]);
  assert.equal((await report(clients.admin, "nonexistent")).status, 404);
  assert.equal((await report(clients.admin, "collections", { category: "cash_shortage" })).status, 400, "filters must belong to the report");
  assert.equal((await report(clients.admin, "transactions", { status: "drop_table" })).status, 400);
  assert.equal((await report(clients.admin, "collections", { from: today, to: yesterday })).status, 400);
  assert.equal((await report(clients.admin, "collections", { to: addIsoDays(today, 1) })).status, 400);
  assert.equal((await report(clients.admin, "collections", { sort: "id; drop" })).status, 400);

  const csv = await report(clients.admin, "collections", { from: yesterday, to: today, collectorId: ids.col1, format: "csv", pageSize: 1 });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  assert.match(csv.headers.get("content-disposition"), /attachment; filename="nkb-collections-/);
  const lines = csv.text.replace(/^﻿/, "").split("\r\n");
  const header = lines.findIndex((l) => l.startsWith("Reference,"));
  assert.equal(lines.length - header - 1, 4, "the export holds every filtered row, not the visible page");
  assert.ok(csv.text.includes("100.00") && csv.text.includes("Not a certified financial statement"));
  const customersCsv = await report(clients.admin, "customers", { format: "csv", from: today, to: today });
  assert.ok(customersCsv.text.includes(`'=HYPERLINK`), "formula-like text is neutralised");
  assert.ok(!customersCsv.text.includes(`@${DOMAIN}`), "no email addresses in the customer report");
  assert.equal(escapeCsvValue("-12.50"), "-12.50");
  assert.equal(escapeCsvValue("+SUM(A1)"), "'+SUM(A1)");
  assert.equal(pesewasDecimal(-12_345), "-123.45");
  const exports = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.actorId, ids.admin), eq(schema.bankingAuditEvent.action, "report.export")));
  assert.equal(exports.length, 2, "every export is audited");
});

test("loan reports split principal and interest; arrears and reminders follow the schedule", async () => {
  const created = await clients.admin.post("/api/v1/loans", { customerId: customers.a.id, accountId: accounts.a.id, purpose: "Trading stock", principalPesewas: 120_000, annualRateBps: 2_400, termMonths: 6, submit: true, requestKey: randomUUID() });
  assert.equal(created.status, 201, created.text);
  const loanId = data(created).loan.id;
  assert.equal((await clients.off1.post(`/api/v1/loans/${loanId}/approve`, { confirm: true })).status, 200);
  const disbursement = await clients.off1.post(`/api/v1/loans/${loanId}/disbursement`, { confirm: true });
  assert.equal(disbursement.status, 201, disbursement.text);
  await approve(clients.off2, data(disbursement).transactionId);
  const repayment = await collect("col1", "a", 22_400, { type: "loan_repayment", loanId });
  await approve(clients.off2, repayment.id);

  const loans = data(await report(clients.admin, "loans", { from: today, to: today, customerId: customers.a.id }));
  assert.equal(card(loans, "disbursed"), 120_000);
  assert.equal(card(loans, "principalRecovered"), 20_000);
  assert.equal(card(loans, "interestReceived"), 2_400, "only the interest component counts as interest");
  assert.equal(card(loans, "outstandingPrincipal"), 100_000);
  assert.equal(card(loans, "remainingInterest"), 12_000);
  assert.equal(card(loans, "arrears"), 0, "nothing is due yet; arrears are never the whole balance");
  const repayments = data(await report(clients.off1, "repayments", { from: today, to: today, customerId: customers.a.id }));
  assert.equal(card(repayments, "principal"), 20_000);
  assert.equal(card(repayments, "interest"), 2_400);
  const collections = data(await report(clients.admin, "collections", { from: today, to: today, collectorId: ids.col1 }));
  assert.equal(card(collections, "cashRepayments"), 22_400, "cash repayments are physical cash");
  const accountsNow = data(await report(clients.admin, "accounts", { from: today, to: today, customerId: customers.a.id }));
  assert.equal(card(accountsNow, "balance"), 122_500, "the disbursement credits the account; the cash repayment does not debit it");

  // Reminders at simulated Africa/Accra dates (instalment 1 is fully paid).
  const { schedule } = data(await clients.off1.get(`/api/v1/loans/${loanId}/schedule`)).schedule;
  const [first, second] = schedule;
  const mine = async (type) => (await db.select().from(schema.scheduledReminder).where(and(eq(schema.scheduledReminder.reminderType, type), inArray(schema.scheduledReminder.entityId, schedule.map((s) => s.id)))));
  await runReminders(new Date(`${addIsoDays(second.dueDate, -2)}T23:59:59Z`));
  assert.deepEqual((await mine("upcoming_installment")).map((r) => r.entityId), [second.id]);
  await Promise.all([runReminders(new Date(`${addIsoDays(second.dueDate, 5)}T08:00:00Z`)), runReminders(new Date(`${addIsoDays(second.dueDate, 5)}T08:00:00Z`))]);
  await runReminders(new Date(`${addIsoDays(second.dueDate, 6)}T08:00:00Z`));
  const overdue = await mine("overdue_installment");
  assert.deepEqual(overdue.map((r) => r.entityId), [second.id], "one overdue reminder, never for the paid instalment, never repeated");
  assert.ok(!(await mine("upcoming_installment")).some((r) => r.entityId === first.id));
  const inbox = data(await clients.cust1.get("/api/v1/notifications?category=reminder")).notifications;
  assert.ok(inbox.some((n) => n.entityType === "loan" && n.entityId === loanId));
  assert.ok(!inbox.some((n) => /penalt|legal|court/i.test(n.message)), "reminders are factual and non-threatening");
});

test("cash declaration reminders only for undeclared days with eligible cash", async () => {
  await runReminders();
  const rows = await db.select().from(schema.scheduledReminder).where(and(eq(schema.scheduledReminder.reminderType, "cash_declaration"), inArray(schema.scheduledReminder.recipientUserId, [ids.col1, ids.col2])));
  assert.deepEqual(rows.map((r) => [r.recipientUserId, r.period]), [[ids.col1, yesterday]], "today is not complete; col2 had no cash collections");
  await runReminders();
  assert.equal((await db.select().from(schema.scheduledReminder).where(eq(schema.scheduledReminder.reminderKey, rows[0].reminderKey))).length, 1);
});

test("personal inbox: correct recipients, isolation, unread counts and read state", async () => {
  const list = data(await clients.cust1.get("/api/v1/notifications?pageSize=50"));
  const approvedNote = list.notifications.find((n) => n.entityId === tx.c3b.id && /approved/i.test(n.title));
  assert.ok(approvedNote, "the customer receives the approval of their collection");
  assert.equal(approvedNote.category, "transaction");
  assert.ok(list.unread > 0);
  const colList = data(await clients.col1.get("/api/v1/notifications?category=transaction&pageSize=50")).notifications;
  assert.ok(colList.some((n) => n.entityId === tx.c1.id && /approved/i.test(n.title)));
  assert.ok(!colList.some((n) => n.id === approvedNote.id), "never another user's notification");
  assert.equal((await clients.col2.req("PATCH", `/api/v1/notifications/${approvedNote.id}/read`)).status, 404);
  assert.equal(data(await clients.col2.get("/api/v1/notifications")).notifications.filter((n) => n.entityId === tx.c1.id).length, 0);

  const before = data(await clients.cust1.get("/api/v1/notifications/unread-count")).unread;
  const marked = data(await clients.cust1.req("PATCH", `/api/v1/notifications/${approvedNote.id}/read`));
  assert.equal(marked.unread, before - 1);
  assert.ok(marked.notification.readAt);
  assert.equal(data(await clients.cust1.req("PATCH", `/api/v1/notifications/${approvedNote.id}/read`)).unread, before - 1, "marking again is harmless");
  assert.equal(data(await clients.cust1.get("/api/v1/notifications?state=read")).notifications.some((n) => n.id === approvedNote.id), true);
  await clients.cust1.post("/api/v1/notifications/read-all");
  assert.equal(data(await clients.cust1.get("/api/v1/notifications/unread-count")).unread, 0);

  // One inbox row per event and recipient, even after a repeated approval request.
  await clients.off1.post(`/api/v1/transactions/${tx.c1.id}/approve`, { confirm: true });
  const rows = await db.select().from(schema.userNotification).where(like(schema.userNotification.eventKey, `%/${tx.c1.id}`));
  assert.equal(rows.filter((r) => r.recipientUserId === ids.col1 && r.eventKey.startsWith("collection-approved")).length, 1);
  await assert.rejects(db.update(schema.userNotification).set({ title: "changed" }).where(eq(schema.userNotification.id, approvedNote.id)));
  await assert.rejects(db.delete(schema.userNotification).where(eq(schema.userNotification.id, approvedNote.id)));
});

test("deliveries: accepted, skipped, retryable, permanent and unknown outcomes", async () => {
  const accepted = await db.select().from(schema.notificationDelivery).where(eq(schema.notificationDelivery.eventKey, `transaction-approved/customer/${tx.c3b.id}`));
  assert.deepEqual(accepted.map((d) => [d.channel, d.status]).sort(), [["email", "accepted"], ["sms", "accepted"]]);
  assert.ok(accepted.every((d) => d.recipientRef && !d.recipientRef.includes(people.cust1.email) && !d.recipientRef.includes("241234567")), "recipients are masked");

  const noPhone = await syntheticIntent("nophone", { customerKey: "b" });
  assert.equal((await noPhone.rows()).find((d) => d.channel === "sms").failureCategory, "no_verified_phone");

  await clients.admin.req("PATCH", "/api/v1/admin/settings", { delivery: { bankingSms: false } });
  const disabled = await syntheticIntent("smsoff");
  const sms = (await disabled.rows()).find((d) => d.channel === "sms");
  assert.deepEqual([sms.status, sms.failureCategory], ["skipped", "disabled_by_setting"]);
  await clients.admin.req("PATCH", "/api/v1/admin/settings", { delivery: { bankingSms: true } });

  emailOutbox.failNext("rate_limit_exceeded");
  const retry = await syntheticIntent("retry", { sms: false });
  let [row] = await retry.rows();
  assert.deepEqual([row.status, row.failureCategory, row.attempts], ["retry_scheduled", "rate_limited", 1]);
  assert.ok(row.nextAttemptAt.getTime() - Date.now() >= 25_000, "backoff delays the next attempt");
  await notifications.processDeliveries({ eventKeys: [retry.eventKey] });
  assert.equal((await retry.rows())[0].attempts, 1, "not attempted again before its retry time");

  emailOutbox.failNext("validation_error");
  const permanent = await syntheticIntent("permanent", { sms: false });
  [row] = await permanent.rows();
  assert.deepEqual([row.status, row.failureCategory], ["failed", "rejected"]);
  const denied = await clients.admin.post(`/api/v1/admin/notification-deliveries/${row.id}/retry`);
  assert.equal(code(denied), "NOT_RETRYABLE");
  const audit = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.entityId, row.id), eq(schema.bankingAuditEvent.action, "notification.delivery_retry")));
  assert.equal(audit[0]?.result, "denied", "the refused retry stays audited");

  smsOutbox.failNext("timeout");
  const unknown = await syntheticIntent("unknown");
  const unknownSms = (await unknown.rows()).find((d) => d.channel === "sms");
  assert.deepEqual([unknownSms.status, unknownSms.failureCategory], ["unknown", "timeout"]);
  assert.equal(code(await clients.admin.post(`/api/v1/admin/notification-deliveries/${unknownSms.id}/retry`)), "NOT_RETRYABLE", "an uncertain SMS is never resent blindly");
  smsOutbox.failNext("http_401");
  const creds = await syntheticIntent("creds");
  assert.equal((await creds.rows()).find((d) => d.channel === "sms").failureCategory, "provider_credentials");
});

test("retry limits, manual retry, backoff, concurrent workers and lease recovery", async () => {
  const limited = await syntheticIntent("limit", { sms: false, process: false });
  await db.update(schema.notificationDelivery).set({ maxAttempts: 2 }).where(eq(schema.notificationDelivery.eventKey, limited.eventKey));
  emailOutbox.failNext("api_error");
  await notifications.processDeliveries({ eventKeys: [limited.eventKey] });
  await db.update(schema.notificationDelivery).set({ nextAttemptAt: sql`now()` }).where(eq(schema.notificationDelivery.eventKey, limited.eventKey));
  emailOutbox.failNext("api_error");
  await notifications.processDeliveries({ eventKeys: [limited.eventKey] });
  let [row] = await limited.rows();
  assert.deepEqual([row.status, row.failureCategory, row.attempts], ["failed", "attempts_exhausted", 2]);
  assert.equal(row.attemptLog.length, 2);
  const journalsBefore = await db.select().from(schema.ledgerJournal).where(eq(schema.ledgerJournal.transactionId, tx.c3b.id));
  assert.equal((await clients.off1.post(`/api/v1/admin/notification-deliveries/${row.id}/retry`)).status, 403);
  const listed = data(await clients.admin.get("/api/v1/admin/notification-deliveries?status=failed&channel=email&pageSize=100"));
  assert.ok(listed.deliveries.some((d) => d.id === row.id && d.retryable));
  const listedText = JSON.stringify(listed);
  assert.ok(![people.cust1.email, customers.a.email].some((e) => listedText.includes(e)), "no full addresses in the delivery list");
  const retried = await clients.admin.post(`/api/v1/admin/notification-deliveries/${row.id}/retry`);
  assert.equal(retried.status, 200, retried.text);
  assert.equal(data(retried).delivery.status, "accepted");
  assert.equal((await db.select().from(schema.ledgerJournal).where(eq(schema.ledgerJournal.transactionId, tx.c3b.id))).length, journalsBefore.length, "a notification retry never touches financial records");

  for (let i = 0; i < 20; i += 1) {
    const one = notifications.nextRetryDelayMs(1);
    assert.ok(one >= 30_000 && one <= 60_000);
    const three = notifications.nextRetryDelayMs(3);
    assert.ok(three >= 120_000 && three <= 240_000);
  }
  assert.ok(notifications.nextRetryDelayMs(50) <= 6 * 60 * 60_000, "capped");
  assert.ok(notifications.nextRetryDelayMs(1, 600) >= 600_000, "Retry-After is honoured");

  const concurrent = await syntheticIntent("concurrent", { sms: false, process: false });
  // Another due email to the same customer, as earlier failed attempts leave behind once their backoff elapses.
  const bystander = await syntheticIntent("bystander", { sms: false, process: false });
  emailOutbox.clear();
  await Promise.all([
    notifications.processDeliveries({ eventKeys: [concurrent.eventKey] }),
    notifications.processDeliveries({ eventKeys: [concurrent.eventKey] }),
    notifications.runDeliveryPass(50),
    notifications.processDeliveries({ eventKeys: [bystander.eventKey] }),
  ]);
  [row] = await concurrent.rows();
  assert.deepEqual([row.status, row.attempts], ["accepted", 1]);
  // Counted per delivery (idempotency key), not per address: the unscoped worker legitimately sends other due emails to this customer.
  assert.equal(emailOutbox.all().filter((m) => m.idempotencyKey === concurrent.eventKey).length, 1, "one send despite three workers");
  const [other] = await bystander.rows();
  assert.deepEqual([other.status, other.attempts], ["accepted", 1]);
  assert.equal(emailOutbox.all().filter((m) => m.idempotencyKey === bystander.eventKey).length, 1, "the other customer email is also sent exactly once");

  const stale = await syntheticIntent("stale", { process: false });
  await db
    .update(schema.notificationDelivery)
    .set({ status: "processing", leaseToken: randomUUID(), leaseExpiresAt: sql`now() - interval '1 minute'` })
    .where(eq(schema.notificationDelivery.eventKey, stale.eventKey));
  await notifications.recoverExpiredLeases();
  const recovered = Object.fromEntries((await stale.rows()).map((d) => [d.channel, d.status]));
  assert.deepEqual(recovered, { email: "retry_scheduled", sms: "unknown" }, "emails retry with their idempotency key; SMS is marked unknown");
});

test("audit viewer: both logs, filters, pagination, export, sensitive data and immutability", async () => {
  assert.equal((await clients.off1.get("/api/v1/admin/audit-events")).status, 403);
  assert.equal((await clients.col1.get("/api/v1/admin/audit-events")).status, 403);
  const banking = data(await clients.admin.get(`/api/v1/admin/audit-events?category=banking&reference=${tx.c1.id}&pageSize=50`));
  assert.ok(banking.events.length > 0 && banking.events.every((e) => e.category === "banking"));
  assert.ok(banking.events.some((e) => e.action.startsWith("transaction.")));
  const auth = data(await clients.admin.get(`/api/v1/admin/audit-events?category=authentication&actorId=${ids.col1}&pageSize=50`));
  assert.ok(auth.events.length > 0 && auth.events.every((e) => e.category === "authentication" && e.actorId === ids.col1));
  const deniedOnly = data(await clients.admin.get(`/api/v1/admin/audit-events?result=denied&action=notification.&from=${today}&to=${today}`));
  assert.ok(deniedOnly.events.length >= 1 && deniedOnly.events.every((e) => e.result === "denied"));
  const paged = data(await clients.admin.get(`/api/v1/admin/audit-events?actorId=${ids.admin}&pageSize=1`));
  assert.equal(paged.events.length, 1);
  assert.equal(paged.hasMore, true);
  assert.equal((await clients.admin.get("/api/v1/admin/audit-events?action=drop table")).status, 400);
  const everything = data(await clients.admin.get(`/api/v1/admin/audit-events?from=${today}&pageSize=100`));
  const forbidden = /pass|secret|token|otp|code|cookie|totp|backup|hash/i;
  for (const e of everything.events) assert.ok(!Object.keys(e.metadata).some((k) => forbidden.test(k)), `sensitive key in ${e.action}`);

  const csv = await clients.admin.get(`/api/v1/admin/audit-events?category=banking&reference=${tx.c1.id}&format=csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Occurred,Category,Actor,Role,Action/);
  const exportEvent = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.actorId, ids.admin), eq(schema.bankingAuditEvent.action, "audit.export")));
  assert.equal(exportEvent.length, 1);
  await assert.rejects(db.update(schema.bankingAuditEvent).set({ action: "x" }).where(eq(schema.bankingAuditEvent.id, exportEvent[0].id)));
  await assert.rejects(db.delete(schema.authAuditEvent).where(eq(schema.authAuditEvent.actorUserId, ids.col1)));
});

test("settings: only enforced values, Administrator only, validated and applied", async () => {
  const current = data(await clients.admin.get("/api/v1/admin/settings"));
  assert.equal(current.settings.reports.defaultPeriodDays, 30);
  assert.equal(current.environment.smsProviderEnabled, true, "test capture transport");
  assert.ok(!JSON.stringify(current).match(/apiKey|secret|DATABASE|re_/i), "no credentials in the response");
  assert.equal((await clients.off1.get("/api/v1/admin/settings")).status, 403);
  assert.equal((await clients.off1.req("PATCH", "/api/v1/admin/settings", { reports: { defaultPeriodDays: 7 } })).status, 403);
  assert.equal((await clients.admin.req("PATCH", "/api/v1/admin/settings", { reports: { defaultPeriodDays: 999 } })).status, 400);
  assert.equal((await clients.admin.req("PATCH", "/api/v1/admin/settings", { twoFactor: { required: false } })).status, 400, "security settings are not runtime-configurable");
  const updated = await clients.admin.req("PATCH", "/api/v1/admin/settings", { reports: { defaultPeriodDays: 14 } });
  assert.equal(updated.status, 200, updated.text);
  const defaulted = data(await report(clients.admin, "overview"));
  assert.equal(defaulted.period.from, addIsoDays(today, -13), "the default report period is applied by the server");
  await clients.admin.req("PATCH", "/api/v1/admin/settings", { reports: { defaultPeriodDays: 30 } });
  const audit = await db.select().from(schema.bankingAuditEvent).where(and(eq(schema.bankingAuditEvent.actorId, ids.admin), eq(schema.bankingAuditEvent.action, "settings.update")));
  assert.ok(audit.length >= 3);
});

test("navigation summary: role-scoped badge counts, own data only, no anonymous access", async () => {
  const nav = async (key) => {
    const res = await clients[key].get("/api/v1/navigation/summary");
    assert.equal(res.status, 200, res.text);
    return data(res);
  };
  const [adm0, off10, off20, col10, col20] = await Promise.all(["admin", "off1", "off2", "col1", "col2"].map(nav));
  const pending = await collect("col2", "b", 1_234);
  const [adm1, off11, off21, col11, col21] = await Promise.all(["admin", "off1", "off2", "col1", "col2"].map(nav));
  assert.equal(adm1.pendingVerifications, adm0.pendingVerifications + 1);
  assert.equal(col21.pendingCollections, col20.pendingCollections + 1, "the collector counts their own submission");
  assert.equal(col11.pendingCollections, col10.pendingCollections, "never another collector's work");
  assert.equal(off11.pendingVerifications, off10.pendingVerifications + 1, "unassigned work is open to every officer");
  assert.equal(off21.pendingVerifications, off20.pendingVerifications + 1);
  assert.equal("pendingVerifications" in col11, false, "collectors receive no branch-wide counts");

  assert.equal((await clients.off1.post(`/api/v1/transactions/${pending.id}/claim`)).status, 200);
  const [off12, off22] = await Promise.all(["off1", "off2"].map(nav));
  assert.equal(off12.pendingVerifications, off11.pendingVerifications, "claimed work stays in the claimant's count");
  assert.equal(off22.pendingVerifications, off21.pendingVerifications - 1, "and leaves other officers' counts");

  const cust = await nav("cust1");
  assert.deepEqual(Object.keys(cust).sort(), ["generatedAt", "unreadNotifications"]);
  assert.equal(cust.unreadNotifications, data(await clients.cust1.get("/api/v1/notifications/unread-count")).unread);
  assert.equal((await new TestClient().get("/api/v1/navigation/summary")).status, 401);
});
