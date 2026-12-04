// Phase 9D integration tests: loan applications, independent appraisal,
// two-stage disbursement, repayment schedules, collector repayments,
// verification with principal/interest allocation and loan completion.
// Runs only on the disposable Neon test branch (TEST_DATABASE_URL): loan and
// financial records are append-only, so nothing created here is deleted.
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
const calc = await import("../src/libs/loan-calculations.js");

const SUFFIX = randomBytes(4).toString("hex");
const DOMAIN = "nkb-test.invalid";
const ids = {};
const customers = {};
const accounts = {};
const loans = {};
const tx = {};
let server;

class TestClient extends Client {
  req(method, path, body, options = {}) {
    const ip = `10.94.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    return super.req(method, path, body, { ...options, headers: { "X-Forwarded-For": ip, ...(options.headers ?? {}) } });
  }
}

const person = (key, role) => ({ name: `T9D ${key} ${SUFFIX}`, email: `t9d${key}-${SUFFIX}@${DOMAIN}`, username: `t9d_${key}_${SUFFIX}`, password: `Test-${randomBytes(9).toString("base64url")}-pass`, role });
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
const data = (res) => res.body?.data;
const code = (res) => res.body?.error?.code;

async function signInFully(client, acct) {
  assert.equal((await client.post("/api/auth/sign-in/username", { username: acct.username, password: acct.password })).status, 200);
  const enable = await client.post("/api/auth/two-factor/enable", { password: acct.password });
  assert.equal((await client.post("/api/auth/two-factor/verify-totp", { code: totpFromUri(enable.body.totpURI) })).status, 200);
}

async function makeCustomer(key, collector, portal, { kyc = "verified" } = {}) {
  const [row] = await db
    .insert(schema.customer)
    .values({ fullName: `T9D Customer ${key} ${SUFFIX}`, phone: "+233201234567", email: `t9dc${key}-${SUFFIX}@${DOMAIN}`, address: "4 Station Road", area: "Nkrankwanta Central", status: kyc === "verified" ? "active" : "pending_kyc", assignedCollectorId: collector, registeredBy: ids.admin, portalUserId: portal, portalLinkedAt: portal ? new Date() : null, portalLinkedBy: portal ? ids.admin : null })
    .returning();
  await db.insert(schema.customerKyc).values({ customerId: row.id, status: kyc, submittedBy: ids.off1, reviewedBy: kyc === "verified" ? ids.admin : null });
  customers[key] = row;
  const [account] = await db.insert(schema.bankAccount).values({ customerId: row.id, type: "savings", createdBy: ids.admin }).returning();
  accounts[key] = account;
}

const application = (customerKey, extra = {}) => ({
  customerId: customers[customerKey].id,
  accountId: accounts[customerKey].id,
  purpose: "Trading stock",
  principalPesewas: 120_000,
  annualRateBps: 2_400,
  termMonths: 6,
  submit: true,
  requestKey: randomUUID(),
  ...extra,
});

async function createLoan(customerKey, extra) {
  const res = await clients.admin.post("/api/v1/loans", application(customerKey, extra));
  assert.equal(res.status, 201, res.text);
  return data(res).loan;
}

const repay = (collectorKey, loanRow, amountPesewas, extra = {}) =>
  clients[collectorKey].post("/api/v1/collections", {
    clientSubmissionId: randomUUID(),
    customerId: loanRow.customerId,
    accountId: loanRow.accountId,
    type: "loan_repayment",
    loanId: loanRow.id,
    amountPesewas,
    method: "cash",
    collectedAt: new Date(Date.now() - 300_000).toISOString(),
    notes: "",
    ...extra,
  });

const balance = async (key) => data(await clients.off1.get(`/api/v1/accounts/${accounts[key].id}/summary`)).balance.balancePesewas;
const approveTx = (client, id) => client.post(`/api/v1/transactions/${id}/approve`, { confirm: true });
const loanOf = async (id) => data(await clients.off1.get(`/api/v1/loans/${id}`));
const journalsOf = (transactionId) => db.select().from(schema.ledgerJournal).where(eq(schema.ledgerJournal.transactionId, transactionId));
const postingsOf = (transactionId) => db.select().from(schema.ledgerPosting).where(eq(schema.ledgerPosting.transactionId, transactionId));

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
  await makeCustomer("k", ids.col1, null, { kyc: "submitted" });
});

after(async () => {
  const uids = Object.values(ids);
  if (uids.length) await db.delete(schema.session).where(inArray(schema.session.userId, uids));
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
});

test("loan arithmetic: exact flat interest, reconciled schedule, month-end dates, oldest-first allocation", () => {
  assert.equal(calc.totalInterest(120_000, 2_400, 6), 14_400);
  assert.equal(calc.totalInterest(10_001, 2_400, 1), 200, "half-up rounding once");
  const schedule = calc.buildSchedule({ principalPesewas: 100_001, annualRateBps: 1_999, termMonths: 7 }, "2026-01-31");
  assert.equal(schedule.reduce((n, s) => n + s.principalPesewas, 0), 100_001);
  assert.equal(schedule.reduce((n, s) => n + s.interestPesewas, 0), calc.totalInterest(100_001, 1_999, 7));
  assert.deepEqual(schedule.slice(0, 3).map((s) => s.dueDate), ["2026-02-28", "2026-03-31", "2026-04-30"]);
  const open = calc.buildSchedule({ principalPesewas: 120_000, annualRateBps: 2_400, termMonths: 6 }, "2026-01-15").map((s, i) => ({ ...s, id: i, paidPesewas: 0 }));
  const split = calc.allocateRepayment(open, 30_000);
  assert.deepEqual(split.map((a) => [a.number, a.principalPesewas, a.interestPesewas]), [[1, 20_000, 2_400], [2, 6_785, 815]]);
  assert.throws(() => calc.allocateRepayment(open, 134_401), RangeError);
  const position = calc.loanPosition(open.map((s, i) => ({ ...s, paidPrincipalPesewas: i === 0 ? 20_000 : 0, paidInterestPesewas: i === 0 ? 2_400 : 0 })), "2026-03-20");
  assert.equal(position.arrearsPesewas, 22_400, "only the unpaid overdue instalment is arrears");
  assert.equal(position.overdueInstallments, 1);
  assert.equal(position.outstandingPrincipalPesewas, 100_000);
  assert.equal(position.remainingInterestPesewas, 12_000);
});

test("applications are validated, scoped to Administrators and idempotent", async () => {
  assert.equal(code(await clients.admin.post("/api/v1/loans", application("k"))), "CUSTOMER_NOT_ELIGIBLE");
  assert.equal((await clients.admin.post("/api/v1/loans", application("a", { accountId: accounts.b.id }))).status, 400);
  assert.equal((await clients.admin.post("/api/v1/loans", application("a", { principalPesewas: 9_999 }))).status, 400);
  assert.equal((await clients.admin.post("/api/v1/loans", application("a", { annualRateBps: 6_001 }))).status, 400);
  assert.equal((await clients.admin.post("/api/v1/loans", application("a", { termMonths: 37 }))).status, 400);
  assert.equal((await clients.off1.post("/api/v1/loans", application("a"))).status, 403);
  assert.equal((await clients.col1.post("/api/v1/loans", application("a"))).status, 403);
  assert.equal((await clients.col1.get("/api/v1/loans")).status, 403);

  const body = application("a", { submit: false });
  const [first, second] = await Promise.all([clients.admin.post("/api/v1/loans", body), clients.admin.post("/api/v1/loans", body)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201], "concurrent retries create one application");
  assert.equal(data(first).loan.id, data(second).loan.id);
  assert.match(data(first).loan.reference, /^LN-\d{6}$/);
  loans.main = data(first).loan;
  assert.equal(loans.main.status, "draft");

  const edited = await clients.admin.req("PATCH", `/api/v1/loans/${loans.main.id}`, { principalPesewas: 120_000, purpose: "Trading stock (edited)" });
  assert.equal(edited.status, 200, edited.text);
  const submitted = await clients.admin.post(`/api/v1/loans/${loans.main.id}/submit`);
  assert.equal(data(submitted).loan.status, "pending_review");
  assert.equal(code(await clients.admin.req("PATCH", `/api/v1/loans/${loans.main.id}`, { termMonths: 12 })), "LOAN_NOT_EDITABLE");
  const preview = data(await clients.off1.get("/api/v1/loans/preview?principalPesewas=120000&annualRateBps=2400&termMonths=6"));
  assert.equal(preview.totalInterestPesewas, 14_400);
  assert.equal(preview.schedule.length, 6);
});

test("independent appraisal: no self or admin approval, assignment respected, concurrent decisions resolve once, no money moves", async () => {
  const id = loans.main.id;
  assert.equal((await clients.admin.post(`/api/v1/loans/${id}/approve`, { confirm: true })).status, 403);
  assert.equal((await clients.admin.post(`/api/v1/loans/${id}/assign-reviewer`, { reviewerId: ids.col1 })).status, 400);
  assert.equal((await clients.admin.post(`/api/v1/loans/${id}/assign-reviewer`, { reviewerId: ids.off2 })).status, 200);
  assert.equal(code(await clients.off1.post(`/api/v1/loans/${id}/approve`, { confirm: true })), "REVIEW_ASSIGNED_ELSEWHERE");
  const detail = await loanOf(id);
  assert.equal(detail.schedule.projected, true, "schedule before disbursement is a projection");
  const [a, b] = await Promise.all([clients.off2.post(`/api/v1/loans/${id}/approve`, { confirm: true, notes: "Stable trading history" }), clients.off2.post(`/api/v1/loans/${id}/approve`, { confirm: true })]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal([data(a).duplicate, data(b).duplicate].filter(Boolean).length, 1, "one decision, one idempotent replay");
  assert.equal(data(a).loan.status, "approved");
  assert.equal(data(a).loan.approvedPrincipalPesewas, 120_000);
  const moved = await db.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.loanId, id));
  assert.equal(moved.length, 0, "approval creates no transaction");
  assert.equal(await balance("a"), 0);
  assert.equal(code(await clients.off3.post(`/api/v1/loans/${id}/reject`, { reason: "Changed my mind about this one" })), "ALREADY_DECIDED");
  const [db1] = await db.select().from(schema.loan).where(eq(schema.loan.id, id));
  await assert.rejects(db.update(schema.loan).set({ approvedPrincipalPesewas: 1 }).where(eq(schema.loan.id, id)), "approved terms are immutable in the database");
  assert.equal(db1.approvedPrincipalPesewas, 120_000);
  await assert.rejects(db.delete(schema.loan).where(eq(schema.loan.id, id)), "loans are never deleted");
});

test("rejections and returns keep history; customers never see internal reasons", async () => {
  loans.rejected = await createLoan("a", { purpose: "Second application" });
  assert.equal(code(await clients.off1.post(`/api/v1/loans/${loans.rejected.id}/reject`, { reason: "short" })), "VALIDATION_ERROR");
  const rejected = await clients.off1.post(`/api/v1/loans/${loans.rejected.id}/reject`, { reason: "Internal: insufficient trading records", notes: "internal note" });
  assert.equal(data(rejected).loan.status, "rejected");
  loans.returned = await createLoan("a", { purpose: "Third application" });
  const returned = await clients.off1.post(`/api/v1/loans/${loans.returned.id}/return`, { reason: "Correct the purpose and term please" });
  assert.equal(data(returned).loan.status, "draft");
  assert.equal(data(await clients.admin.post(`/api/v1/loans/${loans.returned.id}/submit`)).loan.status, "pending_review");

  const own = data(await clients.cust1.get("/api/v1/customer/loans"));
  const mine = own.loans.find((l) => l.id === loans.rejected.id);
  assert.equal(mine.status, "rejected");
  for (const hidden of ["decisionReason", "appraisalNotes", "reviewedByName", "recordedBy"]) assert.equal(mine[hidden], undefined, hidden);
  assert.ok(!JSON.stringify(own).includes("Internal: insufficient"));
  assert.equal((await clients.cust2.get(`/api/v1/customer/loans/${loans.main.id}`)).status, 404, "other customers' loans look absent");
  const events = data(await clients.off1.get(`/api/v1/loans/${loans.returned.id}`)).events.map((e) => e.action);
  for (const action of ["loan.create", "loan.submit", "loan.return"]) assert.ok(events.includes(action), action);
});

test("two-stage disbursement: requester cannot verify, one posting, balanced journal, contractual schedule", async () => {
  const id = loans.main.id;
  assert.equal(code(await clients.admin.post(`/api/v1/loans/${loans.returned.id}/disbursement`, { confirm: true })), "LOAN_NOT_APPROVED");
  const requested = await clients.off2.post(`/api/v1/loans/${id}/disbursement`, { confirm: true });
  assert.equal(requested.status, 201, requested.text);
  const again = await clients.off2.post(`/api/v1/loans/${id}/disbursement`, { confirm: true });
  assert.equal(data(again).duplicate, true);
  assert.equal(data(again).transactionId, data(requested).transactionId);
  assert.equal(code(await clients.off1.post(`/api/v1/loans/${id}/disbursement`, { confirm: true })), "DISBURSEMENT_EXISTS");
  tx.disbursement = data(requested).transactionId;
  assert.equal(data(requested).loan.status, "pending_disbursement");
  assert.equal(await balance("a"), 0, "a pending disbursement credits nothing");

  assert.equal(code(await approveTx(clients.off2, tx.disbursement)), "SELF_APPROVAL_FORBIDDEN");
  const review = data(await clients.off1.get(`/api/v1/transactions/${tx.disbursement}`));
  assert.equal(review.loan.reference, loans.main.reference);
  assert.ok(review.validation.every((c) => c.ok), JSON.stringify(review.validation));
  const [x, y] = await Promise.all([approveTx(clients.off1, tx.disbursement), approveTx(clients.off3, tx.disbursement)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409], "concurrent verifications post once");
  assert.equal(await balance("a"), 120_000);
  assert.equal((await journalsOf(tx.disbursement)).length, 1);
  const postings = await postingsOf(tx.disbursement);
  assert.deepEqual(postings.map((p) => `${p.ledgerAccount}:${p.direction}:${p.amountPesewas}`).sort(), ["customer_deposits:credit:120000", "loan_principal_receivable:debit:120000"]);

  const detail = await loanOf(id);
  assert.equal(detail.loan.status, "active");
  assert.equal(detail.schedule.projected, false);
  assert.equal(detail.schedule.schedule.length, 6);
  assert.equal(detail.schedule.anchorDate, detail.loan.disbursedOn);
  assert.equal(detail.loan.outstandingPrincipalPesewas, 120_000);
  assert.equal(detail.loan.remainingInterestPesewas, 14_400);
  assert.equal(detail.loan.arrearsPesewas, 0);
  await assert.rejects(db.update(schema.loanInstallment).set({ dueDate: "2020-01-01" }).where(eq(schema.loanInstallment.loanId, id)), "instalments are append-only");
  assert.equal(code(await clients.admin.post(`/api/v1/transactions/${tx.disbursement}/reversal`, { reason: "Attempting to reverse a disbursement" })), "REVERSAL_NOT_SUPPORTED");
});

test("a rejected disbursement returns the loan to approved for a new request", async () => {
  loans.second = await createLoan("b", { principalPesewas: 50_000, termMonths: 3 });
  await clients.off1.post(`/api/v1/loans/${loans.second.id}/approve`, { confirm: true });
  const req = await clients.off1.post(`/api/v1/loans/${loans.second.id}/disbursement`, { confirm: true });
  const rejected = await clients.off2.post(`/api/v1/transactions/${data(req).transactionId}/reject`, { reason: "Disbursement paperwork incomplete" });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal((await loanOf(loans.second.id)).loan.status, "approved");
  assert.equal(await balance("b"), 0);
  assert.equal((await clients.off1.post(`/api/v1/loans/${loans.second.id}/disbursement`, { confirm: true })).status, 201);
});

test("collector repayments: scoped, minimal, capped, idempotent offline sync, pending never reduces the loan", async () => {
  const loanRow = (await loanOf(loans.main.id)).loan;
  loans.mainRow = loanRow;
  const visible = data(await clients.col1.get(`/api/v1/loans/repayable?customerId=${customers.a.id}`)).loans;
  assert.equal(visible.length, 1);
  assert.deepEqual(Object.keys(visible[0]).sort(), ["accountId", "accountNumberMasked", "arrearsPesewas", "collectablePesewas", "displayStatus", "id", "nextDueDate", "outstandingPesewas", "pendingRepaymentPesewas", "reference"]);
  assert.equal((await clients.col2.get(`/api/v1/loans/repayable?customerId=${customers.a.id}`)).status, 404);
  assert.equal((await repay("col2", loanRow, 1_000)).status, 404, "cross-collector repayment refused");
  assert.equal((await repay("col1", loanRow, 134_401)).status, 400, "over the obligation");
  assert.equal(code(await repay("col1", loanRow, 1_000, { loanId: loans.rejected.id })), "LOAN_NOT_ELIGIBLE", "only active loans take repayments");

  const r1 = await repay("col1", loanRow, 30_000);
  assert.equal(r1.status, 201, r1.text);
  tx.r1 = data(r1).collection;
  assert.equal(tx.r1.loanReference, loanRow.reference);
  assert.equal(tx.r1.receiptId, null);
  // A queued record is replayed byte-for-byte, so its collection time is fixed too.
  const offline = { clientSubmissionId: randomUUID(), collectedAt: new Date(Date.now() - 300_000).toISOString(), queuedAt: new Date(Date.now() - 200_000).toISOString() };
  const r2 = await repay("col1", loanRow, 10_000, offline);
  const r2again = await repay("col1", loanRow, 10_000, offline);
  assert.equal(r2.status, 201);
  assert.equal(data(r2again).duplicate, true);
  assert.equal(data(r2again).collection.id, data(r2).collection.id);
  tx.r2 = data(r2).collection;
  assert.equal(code(await repay("col1", loanRow, 10_001, offline)), "IDEMPOTENCY_CONFLICT");
  assert.equal((await repay("col1", loanRow, 134_400 - 40_000 + 1)).status, 400, "pending repayments count against the collectable amount");

  const own = data(await clients.cust1.get(`/api/v1/customer/loans/${loanRow.id}`));
  assert.equal(own.loan.outstandingPesewas, 134_400, "pending repayments do not reduce the obligation");
  assert.equal(own.loan.pendingRepaymentPesewas, 40_000);
  assert.ok(own.repayments.some((r) => r.id === tx.r1.id && r.status === "pending_verification" && r.receiptId === null));
  assert.equal(await balance("a"), 120_000, "repayments never touch the deposit account");
});

test("repayment verification allocates oldest-first, posts once, issues the receipt and rejects overpayments", async () => {
  const review = data(await clients.off1.get(`/api/v1/transactions/${tx.r1.id}`));
  assert.deepEqual(review.loan.proposedAllocation, { principalPesewas: 26_785, interestPesewas: 3_215, installments: [1, 2] });
  assert.equal(code(await approveTx(clients.col1, tx.r1.id)), "FORBIDDEN");
  const approved = await approveTx(clients.off2, tx.r1.id);
  assert.equal(approved.status, 200, approved.text);
  assert.equal(data(await approveTx(clients.off2, tx.r1.id)).duplicate, true);
  const postings = await postingsOf(tx.r1.id);
  assert.deepEqual(postings.map((p) => `${p.ledgerAccount}:${p.direction}:${p.amountPesewas}`).sort(), ["field_cash_clearing:debit:30000", "loan_interest_income:credit:3215", "loan_principal_receivable:credit:26785"]);
  const allocations = await db.select().from(schema.loanRepaymentAllocation).where(eq(schema.loanRepaymentAllocation.transactionId, tx.r1.id));
  assert.equal(allocations.length, 2);
  const detail = await loanOf(loans.main.id);
  assert.equal(detail.loan.outstandingPrincipalPesewas, 120_000 - 26_785);
  assert.equal(detail.loan.remainingInterestPesewas, 14_400 - 3_215);
  assert.deepEqual(detail.schedule.schedule.slice(0, 2).map((s) => s.status), ["paid", "partial"]);
  assert.equal(await balance("a"), 120_000);

  const custReceipt = await clients.cust1.get(`/api/v1/customer/receipts/${tx.r1.id}`);
  assert.equal(custReceipt.status, 200, custReceipt.text);
  assert.equal(data(custReceipt).receipt.loanReference, loans.main.reference);
  assert.equal(data(custReceipt).receipt.principalPesewas, 26_785);
  assert.equal((await clients.col1.get(`/api/v1/receipts/${tx.r1.id}`)).status, 200);
  assert.equal((await clients.col2.get(`/api/v1/receipts/${tx.r1.id}`)).status, 404);
  assert.equal(code(await clients.admin.post(`/api/v1/transactions/${tx.r1.id}/reversal`, { reason: "Attempting a repayment reversal" })), "REVERSAL_NOT_SUPPORTED");

  // A repayment rejected with a correction changes nothing; the corrected submission keeps the loan.
  const rejected = await clients.off1.post(`/api/v1/transactions/${tx.r2.id}/reject`, { reason: "Amount does not match the cash count", requestCorrection: true, instructions: "Resubmit with the counted amount of 9,000 pesewas" });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal((await loanOf(loans.main.id)).loan.repaidPesewas, 30_000);
  assert.equal(code(await repay("col1", loans.mainRow, 9_000, { correctsTransactionId: tx.r2.id, loanId: loans.rejected.id })), "LOAN_NOT_ELIGIBLE");
  const corrected = await repay("col1", loans.mainRow, 9_000, { correctsTransactionId: tx.r2.id });
  assert.equal(corrected.status, 201, corrected.text);
  tx.r2c = data(corrected).collection;

  // An overpayment slipping past submission (direct insert) is refused at approval time and rolls back completely.
  const [sneaky] = await db
    .insert(schema.bankTransaction)
    .values({ customerId: customers.a.id, accountId: accounts.a.id, type: "loan_repayment", direction: "credit", amountPesewas: 200_000, channel: "branch", initiatedBy: ids.admin, notes: "test overpayment", loanId: loans.main.id })
    .returning();
  assert.equal(code(await approveTx(clients.off3, sneaky.id)), "OVERPAYMENT");
  assert.equal((await journalsOf(sneaky.id)).length, 0);
  assert.equal((await loanOf(loans.main.id)).loan.repaidPesewas, 30_000);
  assert.equal((await clients.off3.post(`/api/v1/transactions/${sneaky.id}/reject`, { reason: "Exceeds the remaining loan obligation" })).status, 200);
});

test("final repayment completes the loan at exactly zero; statements and notifications stay consistent", async () => {
  assert.equal((await approveTx(clients.off3, tx.r2c.id)).status, 200);
  const remaining = (await loanOf(loans.main.id)).loan.outstandingPesewas;
  assert.equal(remaining, 134_400 - 39_000);
  const last = await repay("col1", loans.mainRow, remaining);
  assert.equal(last.status, 201, last.text);
  const done = await approveTx(clients.off1, data(last).collection.id);
  assert.equal(done.status, 200, done.text);
  const detail = await loanOf(loans.main.id);
  assert.equal(detail.loan.status, "completed");
  assert.equal(detail.loan.outstandingPesewas, 0);
  assert.equal(detail.loan.outstandingPrincipalPesewas, 0);
  assert.equal(detail.loan.remainingInterestPesewas, 0);
  assert.ok(detail.schedule.schedule.every((s) => s.status === "paid" && s.remainingPesewas === 0));
  const totals = await db
    .select({ p: sql`sum(principal_pesewas)`.mapWith(Number), i: sql`sum(interest_pesewas)`.mapWith(Number) })
    .from(schema.loanRepaymentAllocation)
    .where(eq(schema.loanRepaymentAllocation.loanId, loans.main.id));
  assert.deepEqual(totals[0], { p: 120_000, i: 14_400 });
  assert.equal(code(await repay("col1", loans.mainRow, 100)), "LOAN_NOT_ELIGIBLE");
  assert.equal(data(await clients.col1.get(`/api/v1/loans/repayable?customerId=${customers.a.id}`)).loans.length, 0);

  const statement = data(await clients.cust1.get(`/api/v1/customer/accounts/${accounts.a.id}/statement?from=${detail.loan.disbursedOn}&to=${detail.loan.disbursedOn}`)).statement;
  assert.equal(statement.closingBalancePesewas, 120_000);
  assert.deepEqual(statement.lines.map((l) => l.type), ["loan_disbursement"], "repayments are external cash, never on the deposit statement");

  const events = (await loanOf(loans.main.id)).events.map((e) => e.action);
  for (const action of ["loan.approve", "loan.disbursement_request", "loan.disburse", "loan.repayment_allocate", "loan.complete"]) assert.ok(events.includes(action), action);
  const intents = await db.select().from(schema.bankingNotificationIntent).where(sql`${schema.bankingNotificationIntent.template} = 'loanNotice' and ${schema.bankingNotificationIntent.payload}->>'recipientId' = ${customers.a.id}`);
  const kinds = intents.map((i) => i.payload.data.event);
  for (const kind of ["disbursed", "repayment_approved", "repayment_rejected", "completed"]) assert.ok(kinds.includes(kind), kind);
  assert.ok(emailOutbox.all().some((m) => m.template === "loanNotice" && m.data.event === "completed"));
  assert.ok(!emailOutbox.all().some((m) => m.template === "loanNotice" && /insufficient trading|internal note/i.test(m.text)));
});

test("portfolio statistics are server-side aggregates", async () => {
  assert.equal((await clients.col1.get("/api/v1/loans/summary")).status, 403);
  const summary = data(await clients.admin.get("/api/v1/loans/summary")).summary;
  assert.equal(summary.connected, true);
  assert.ok(summary.completed >= 1 && summary.rejected >= 1 && summary.pendingDisbursement >= 1 && summary.pendingReview >= 1);
  assert.ok(summary.disbursedPrincipalPesewas >= 120_000);
  assert.ok(summary.repaidInterestPesewas >= 14_400);
  assert.equal(summary.outstandingPesewas, summary.outstandingPrincipalPesewas + summary.remainingInterestPesewas);
  const ops = data(await clients.off1.get("/api/v1/operations/summary"));
  assert.equal(ops.loans.connected, true);
  const filtered = data(await clients.off1.get(`/api/v1/loans?status=completed&search=${encodeURIComponent(loans.main.reference)}`));
  assert.equal(filtered.total, 1);
});

test("unauthorized access to loan records is refused", async () => {
  assert.equal((await clients.cust1.get("/api/v1/loans")).status, 403);
  assert.equal((await clients.col1.get(`/api/v1/loans/${loans.main.id}`)).status, 403);
  assert.equal((await clients.cust1.get(`/api/v1/customer/loans/${randomUUID()}`)).status, 404);
  assert.equal((await clients.cust2.post(`/api/v1/loans/${loans.main.id}/approve`, { confirm: true })).status, 403);
  const own = data(await clients.cust2.get("/api/v1/customer/loans"));
  assert.ok(own.loans.every((l) => l.customerId === customers.b.id));
  assert.ok(!own.loans.some((l) => l.status === "draft"));
});
