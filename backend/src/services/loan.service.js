import { and, asc, count, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { accraToday, canTransitionLoan, LOAN_STATUSES, maskTail, pgErrorCode, REPORTING_TIME_ZONE } from "../libs/banking-rules.js";
import { allocateRepayment, buildSchedule, LOAN_ASSUMPTIONS, LOAN_LIMITS, loanPosition, totalInterest } from "../libs/loan-calculations.js";
import { user } from "../models/auth.schema.js";
import { bankAccount, bankTransaction, customer, customerKyc, loan, loanInstallment, loanRepaymentAllocation } from "../models/banking.schema.js";
import { listEntityEvents, recordBankingEvent } from "./banking-audit.service.js";
import { notifyCustomer, notifyStaff } from "./banking-notification.service.js";
import { conflict, ctxOf, escapeLike, invalid, isStaff, notFound, userName } from "./field-operations.service.js";

/**
 * Phase 9D loan management. Administrators record and submit applications
 * and assign reviewers; an independent Bank Officer appraises, approves,
 * rejects or returns them. Approval moves no money. Disbursement and
 * repayments are canonical bank_transaction rows verified through the
 * existing transaction workflow (transaction.service.js), which calls
 * `planLoanApproval` / `applyLoanApproval` inside its database transaction.
 * Obligations are always derived from instalments minus approved allocations.
 */

const formatGhs = (pesewas) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS_TEXT = { draft: "a draft", pending_review: "pending review", approved: "approved", rejected: "rejected", pending_disbursement: "awaiting disbursement verification", active: "active", completed: "completed" };

/* ------------------------------------------------------------ validation -- */

const reasonText = z.string().trim().min(10, "must be at least 10 characters").max(500);
const terms = {
  customerId: z.uuid(),
  accountId: z.uuid(),
  purpose: z.string().trim().min(3, "must be at least 3 characters").max(80),
  principalPesewas: z
    .number()
    .int("must be whole pesewas")
    .min(LOAN_LIMITS.minPrincipalPesewas, "must be at least GHS 100.00")
    .max(LOAN_LIMITS.maxPrincipalPesewas, "must be at most GHS 100,000.00"),
  annualRateBps: z.number().int("must be whole basis points").min(0).max(LOAN_LIMITS.maxAnnualRateBps, "must be at most 60.00 %"),
  termMonths: z.number().int("must be whole months").min(LOAN_LIMITS.minTermMonths).max(LOAN_LIMITS.maxTermMonths, "must be at most 36 months"),
};

export const createLoanSchema = z.object({ ...terms, submit: z.boolean().default(false), requestKey: z.uuid() }).strict();
export const updateLoanSchema = z
  .object(Object.fromEntries(Object.entries(terms).map(([k, v]) => [k, v.optional()])))
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Provide at least one field to update.");
export const previewSchema = z
  .object({
    principalPesewas: z.coerce.number().pipe(terms.principalPesewas),
    annualRateBps: z.coerce.number().pipe(terms.annualRateBps),
    termMonths: z.coerce.number().pipe(terms.termMonths),
  })
  .strict();
export const loanListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(100).optional().transform((v) => v || undefined),
    status: z.enum([...LOAN_STATUSES, "overdue"]).optional(),
    queue: z.enum(["all", "mine", "unassigned"]).default("all"),
    customerId: z.uuid().optional(),
    sort: z.enum(["newest", "oldest", "principal_desc"]).default("newest"),
  })
  .strict();
export const loanAssignSchema = z.object({ reviewerId: z.string().min(1).max(64), reason: z.string().trim().max(200).optional() }).strict();
export const loanApproveSchema = z.object({ confirm: z.literal(true, "Confirm the approval explicitly."), notes: z.string().trim().max(1000).default("") }).strict();
export const loanRejectSchema = z.object({ reason: reasonText, notes: z.string().trim().max(1000).optional() }).strict();
export const loanReturnSchema = z.object({ reason: reasonText }).strict();
export const disbursementSchema = z.object({ confirm: z.literal(true, "Confirm the disbursement request explicitly.") }).strict();
export const repayableSchema = z.object({ customerId: z.uuid() }).strict();

/* ------------------------------------------------------------ projection -- */

const loanId = sql.raw(`"loan"."id"`);
const today = () => accraToday();

/** Per-loan aggregates in SQL (integer pesewas); zero before disbursement. */
const aggregates = (day) => ({
  scheduledPesewas: sql`(select coalesce(sum(i.total_pesewas), 0)::bigint from loan_installment i where i.loan_id = ${loanId})`.mapWith(Number),
  repaidPrincipalPesewas: sql`(select coalesce(sum(a.principal_pesewas), 0)::bigint from loan_repayment_allocation a where a.loan_id = ${loanId})`.mapWith(Number),
  repaidInterestPesewas: sql`(select coalesce(sum(a.interest_pesewas), 0)::bigint from loan_repayment_allocation a where a.loan_id = ${loanId})`.mapWith(Number),
  scheduledPrincipalPesewas: sql`(select coalesce(sum(i.principal_pesewas), 0)::bigint from loan_installment i where i.loan_id = ${loanId})`.mapWith(Number),
  arrearsPesewas: sql`(select coalesce(sum(i.total_pesewas - coalesce((select sum(a.principal_pesewas + a.interest_pesewas) from loan_repayment_allocation a where a.installment_id = i.id), 0)), 0)::bigint
      from loan_installment i where i.loan_id = ${loanId} and i.due_date < ${day}::date)`.mapWith(Number),
  pendingRepaymentPesewas: sql`(select coalesce(sum(t.amount_pesewas), 0)::bigint from bank_transaction t where t.loan_id = ${loanId} and t.type = 'loan_repayment' and t.status = 'pending_verification')`.mapWith(Number),
  nextDueDate: sql`(select min(i.due_date)::text from loan_installment i where i.loan_id = ${loanId}
      and i.total_pesewas > coalesce((select sum(a.principal_pesewas + a.interest_pesewas) from loan_repayment_allocation a where a.installment_id = i.id), 0))`.mapWith(String),
});

const staffColumns = (day) => ({
  id: loan.id,
  reference: loan.reference,
  customerId: loan.customerId,
  customerReference: customer.reference,
  customerName: customer.fullName,
  customerStatus: customer.status,
  accountId: loan.accountId,
  accountNumber: bankAccount.accountNumber,
  accountType: bankAccount.type,
  accountStatus: bankAccount.status,
  purpose: loan.purpose,
  requestedPrincipalPesewas: loan.requestedPrincipalPesewas,
  approvedPrincipalPesewas: loan.approvedPrincipalPesewas,
  annualRateBps: loan.annualRateBps,
  interestMethod: loan.interestMethod,
  termMonths: loan.termMonths,
  repaymentFrequency: loan.repaymentFrequency,
  status: loan.status,
  recordedBy: loan.recordedBy,
  recordedByName: userName(loan.recordedBy),
  submittedAt: loan.submittedAt,
  assignedReviewerId: loan.assignedReviewerId,
  assignedReviewerName: userName(loan.assignedReviewerId),
  reviewedBy: loan.reviewedBy,
  reviewedByName: userName(loan.reviewedBy),
  reviewedAt: loan.reviewedAt,
  reviewDecision: loan.reviewDecision,
  decisionReason: loan.decisionReason,
  appraisalNotes: loan.appraisalNotes,
  disbursementTransactionId: loan.disbursementTransactionId,
  disbursementRequest: sql`(select t.id || '|' || t.reference || '|' || t.status || '|' || t.initiated_by from bank_transaction t
      where t.loan_id = ${loanId} and t.type = 'loan_disbursement' order by t.submitted_at desc limit 1)`.mapWith(String),
  disbursedAt: loan.disbursedAt,
  disbursedOn: loan.disbursedOn,
  completedAt: loan.completedAt,
  createdAt: loan.createdAt,
  updatedAt: loan.updatedAt,
  ...aggregates(day),
});

/** Shapes a loan row: masked account, contractual totals and derived obligation figures. */
function presentLoan({ accountNumber, disbursementRequest, ...row }) {
  const principal = row.approvedPrincipalPesewas ?? row.requestedPrincipalPesewas;
  const interest = totalInterest(principal, row.annualRateBps, row.termMonths);
  const disbursed = ["active", "completed"].includes(row.status);
  const [reqId, reqReference, reqStatus, reqBy] = disbursementRequest ? disbursementRequest.split("|") : [];
  const scheduledInterest = row.scheduledPesewas - row.scheduledPrincipalPesewas;
  return {
    ...row,
    accountNumberMasked: maskTail(accountNumber),
    displayStatus: row.status === "active" && row.arrearsPesewas > 0 ? "overdue" : row.status,
    totalInterestPesewas: interest,
    totalPayablePesewas: principal + interest,
    repaidPesewas: row.repaidPrincipalPesewas + row.repaidInterestPesewas,
    outstandingPrincipalPesewas: disbursed ? row.scheduledPrincipalPesewas - row.repaidPrincipalPesewas : 0,
    remainingInterestPesewas: disbursed ? scheduledInterest - row.repaidInterestPesewas : 0,
    outstandingPesewas: disbursed ? row.scheduledPesewas - row.repaidPrincipalPesewas - row.repaidInterestPesewas : 0,
    nextDueDate: row.nextDueDate || null,
    disbursement: reqId ? { transactionId: reqId, reference: reqReference, status: reqStatus, requestedBy: reqBy } : null,
  };
}

/** Customers never see internal reasons, appraisal notes, staff identities or customer-record internals. */
const OWN_HIDDEN = ["recordedBy", "recordedByName", "assignedReviewerId", "assignedReviewerName", "reviewedBy", "reviewedByName", "decisionReason", "appraisalNotes", "customerStatus", "accountStatus", "disbursementTransactionId"];
function presentOwnLoan(row) {
  const shaped = presentLoan(row);
  for (const key of OWN_HIDDEN) delete shaped[key];
  if (shaped.disbursement) shaped.disbursement = { reference: shaped.disbursement.reference, status: shaped.disbursement.status };
  return shaped;
}

const base = (day) =>
  db.select(staffColumns(day)).from(loan).innerJoin(customer, eq(customer.id, loan.customerId)).innerJoin(bankAccount, eq(bankAccount.id, loan.accountId));

const SORTS = { newest: [desc(loan.createdAt), desc(loan.id)], oldest: [asc(loan.createdAt), asc(loan.id)], principal_desc: [desc(loan.requestedPrincipalPesewas), desc(loan.createdAt)] };

const overdueSql = (day) =>
  sql`${loan.status} = 'active' and exists (select 1 from loan_installment i where i.loan_id = ${loanId} and i.due_date < ${day}::date
    and i.total_pesewas > coalesce((select sum(a.principal_pesewas + a.interest_pesewas) from loan_repayment_allocation a where a.installment_id = i.id), 0))`;

export async function listLoans(query, actor, ownCustomerId) {
  const day = today();
  const filters = [ownCustomerId ? and(eq(loan.customerId, ownCustomerId), sql`${loan.status} <> 'draft'`) : undefined];
  if (query.status === "overdue") filters.push(overdueSql(day));
  else if (query.status) filters.push(eq(loan.status, query.status));
  if (!ownCustomerId && query.customerId) filters.push(eq(loan.customerId, query.customerId));
  if (!ownCustomerId && query.queue === "mine") filters.push(eq(loan.assignedReviewerId, actor.id));
  if (!ownCustomerId && query.queue === "unassigned") filters.push(isNull(loan.assignedReviewerId));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    filters.push(or(ilike(loan.reference, pattern), ilike(loan.purpose, pattern), ...(ownCustomerId ? [] : [ilike(customer.fullName, pattern), ilike(customer.reference, pattern)])));
  }
  const where = and(...filters.filter(Boolean));
  const scope = ownCustomerId ? and(eq(loan.customerId, ownCustomerId), sql`${loan.status} <> 'draft'`) : undefined;
  const [rows, [{ total }], statusCounts] = await Promise.all([
    base(day).where(where).orderBy(...SORTS[query.sort ?? "newest"]).limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(loan).innerJoin(customer, eq(customer.id, loan.customerId)).where(where),
    db.select({ status: loan.status, total: count() }).from(loan).where(scope).groupBy(loan.status),
  ]);
  return {
    loans: rows.map(ownCustomerId ? presentOwnLoan : presentLoan),
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: Object.fromEntries(statusCounts.map((r) => [r.status, r.total])),
    assumptions: LOAN_ASSUMPTIONS,
  };
}

async function findLoan(id, scope) {
  if (!z.uuid().safeParse(id).success) throw notFound("loan");
  const [row] = await base(today())
    .where(and(eq(loan.id, id), scope))
    .limit(1);
  if (!row) throw notFound("loan");
  return row;
}

/** Instalments with their approved allocations (integer pesewas, ISO dates). */
async function installmentsOf(executor, id) {
  const { rows } = await executor.execute(sql`
    select i.id, i.number, i.due_date::text as due_date, i.principal_pesewas, i.interest_pesewas, i.total_pesewas,
           coalesce(sum(a.principal_pesewas), 0)::bigint as paid_principal, coalesce(sum(a.interest_pesewas), 0)::bigint as paid_interest
    from loan_installment i left join loan_repayment_allocation a on a.installment_id = i.id
    where i.loan_id = ${id} group by i.id order by i.number`);
  return rows.map((r) => ({
    id: r.id,
    number: Number(r.number),
    dueDate: r.due_date,
    principalPesewas: Number(r.principal_pesewas),
    interestPesewas: Number(r.interest_pesewas),
    totalPesewas: Number(r.total_pesewas),
    paidPrincipalPesewas: Number(r.paid_principal),
    paidInterestPesewas: Number(r.paid_interest),
  }));
}

/** Contractual schedule after disbursement; a projected one (anchored today) before. */
async function scheduleOf(row) {
  if (["active", "completed"].includes(row.status)) {
    const position = loanPosition(await installmentsOf(db, row.id), today());
    return { projected: false, anchorDate: row.disbursedOn, ...position };
  }
  const principal = row.approvedPrincipalPesewas ?? row.requestedPrincipalPesewas;
  const anchorDate = today();
  const projected = buildSchedule({ principalPesewas: principal, annualRateBps: row.annualRateBps, termMonths: row.termMonths }, anchorDate);
  return { projected: true, anchorDate, ...loanPosition(projected, anchorDate) };
}

/** Repayment transactions of a loan, with their allocation split once approved. */
async function repaymentsOf(id, own) {
  const { rows } = await db.execute(sql`
    select t.id, t.reference, t.amount_pesewas, t.status, t.collection_method, t.collected_at, t.submitted_at, t.reviewed_at,
           t.collector_id, (select name from "user" u where u.id = t.collector_id) as collector_name,
           (select name from "user" u where u.id = t.reviewed_by) as reviewed_by_name,
           (select coalesce(sum(a.principal_pesewas), 0) from loan_repayment_allocation a where a.transaction_id = t.id)::bigint as principal,
           (select coalesce(sum(a.interest_pesewas), 0) from loan_repayment_allocation a where a.transaction_id = t.id)::bigint as interest,
           (select r.id from financial_receipt r where r.transaction_id = t.id) as receipt_id,
           (select r.reference from financial_receipt r where r.transaction_id = t.id) as receipt_reference
    from bank_transaction t where t.loan_id = ${id} and t.type = 'loan_repayment'
    order by t.submitted_at desc limit 200`);
  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    amountPesewas: Number(r.amount_pesewas),
    status: r.status,
    method: r.collection_method,
    collectedAt: r.collected_at ? new Date(r.collected_at).toISOString() : null,
    submittedAt: new Date(r.submitted_at).toISOString(),
    decidedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    collectorName: r.collector_name,
    ...(own ? {} : { reviewedByName: r.reviewed_by_name }),
    principalPesewas: Number(r.principal),
    interestPesewas: Number(r.interest),
    receiptId: r.receipt_id,
    receiptReference: r.receipt_reference,
  }));
}

/** Reviewer checks for an application decision (re-checked inside the decision transaction). */
async function appraisalChecks(row, actor) {
  const [kyc] = await db.select({ status: customerKyc.status }).from(customerKyc).where(eq(customerKyc.customerId, row.customerId)).limit(1);
  const exposure = await db
    .select({ total: count() })
    .from(loan)
    .where(and(eq(loan.customerId, row.customerId), sql`${loan.status} in ('approved', 'pending_disbursement', 'active')`, sql`${loan.id} <> ${row.id}`));
  return [
    { id: "pending", label: "Awaiting a review decision", ok: row.status === "pending_review" },
    { id: "maker_checker", label: "You did not record this application", ok: row.recordedBy !== actor.id },
    { id: "reviewer", label: "Review is unassigned or assigned to you", ok: !row.assignedReviewerId || row.assignedReviewerId === actor.id },
    { id: "customer_active", label: "Customer is active", ok: row.customerStatus === "active" },
    { id: "kyc_verified", label: "Customer KYC is verified", ok: kyc?.status === "verified" },
    { id: "account_active", label: "Designated account is active", ok: row.accountStatus === "active" },
    { id: "terms", label: "Terms within the prototype's technical limits", ok: true },
    { id: "exposure", label: `Other live loans: ${exposure[0].total}`, ok: true, warning: exposure[0].total > 0 },
  ];
}

export async function getLoan(id, actor) {
  const row = await findLoan(id);
  const [schedule, repayments, events, checks] = await Promise.all([
    scheduleOf(row),
    repaymentsOf(id, false),
    listEntityEvents("loan", id, 40),
    actor.role === "bank_officer" && row.status === "pending_review" ? appraisalChecks(row, actor) : Promise.resolve(null),
  ]);
  return { loan: presentLoan(row), schedule, repayments, events, checks, assumptions: LOAN_ASSUMPTIONS, timeZone: REPORTING_TIME_ZONE };
}

export const getLoanSchedule = async (id) => ({ schedule: await scheduleOf(await findLoan(id)), assumptions: LOAN_ASSUMPTIONS });
export const getLoanRepayments = async (id) => (await findLoan(id), { repayments: await repaymentsOf(id, false) });

/** The signed-in Customer's own loan (drafts are internal and never shown). */
export async function getOwnLoan(id, customerId) {
  const row = await findLoan(id, and(eq(loan.customerId, customerId), sql`${loan.status} <> 'draft'`));
  const [schedule, repayments] = await Promise.all([scheduleOf(row), repaymentsOf(id, true)]);
  return { loan: presentOwnLoan(row), schedule, repayments, assumptions: LOAN_ASSUMPTIONS, timeZone: REPORTING_TIME_ZONE };
}

export function previewLoan({ principalPesewas, annualRateBps, termMonths }) {
  const anchorDate = today();
  const schedule = buildSchedule({ principalPesewas, annualRateBps, termMonths }, anchorDate);
  const interest = totalInterest(principalPesewas, annualRateBps, termMonths);
  return { projected: true, anchorDate, totalInterestPesewas: interest, totalPayablePesewas: principalPesewas + interest, schedule, assumptions: LOAN_ASSUMPTIONS };
}

/**
 * Collector view: active loans of a customer allocated to them, with only
 * what a repayment collection needs (no history, terms or internal notes).
 */
export async function listRepayableLoans({ customerId }, actor) {
  const [owner] = await db.select({ assignedCollectorId: customer.assignedCollectorId }).from(customer).where(eq(customer.id, customerId)).limit(1);
  if (!owner || owner.assignedCollectorId !== actor.id) throw notFound("customer");
  const rows = await base(today()).where(and(eq(loan.customerId, customerId), eq(loan.status, "active")));
  return {
    loans: rows.map((r) => {
      const p = presentLoan(r);
      return {
        id: p.id,
        reference: p.reference,
        accountId: p.accountId,
        accountNumberMasked: p.accountNumberMasked,
        displayStatus: p.displayStatus,
        outstandingPesewas: p.outstandingPesewas,
        pendingRepaymentPesewas: p.pendingRepaymentPesewas,
        collectablePesewas: Math.max(0, p.outstandingPesewas - p.pendingRepaymentPesewas),
        arrearsPesewas: p.arrearsPesewas,
        nextDueDate: p.nextDueDate,
      };
    }),
  };
}

/* ------------------------------------------------------- application flow -- */

const lockLoan = async (tx, id) => {
  const [row] = await tx.select().from(loan).where(eq(loan.id, id)).for("update").limit(1);
  if (!row) throw notFound("loan");
  return row;
};

const notStatus = (row, wanted) => conflict("LOAN_STATUS_CONFLICT", `This loan is ${STATUS_TEXT[row.status]}; it must be ${STATUS_TEXT[wanted]}.`);

/** Borrower eligibility: active customer with verified KYC and the customer's own active account. */
async function assertBorrowerEligible(tx, customerId, accountId) {
  const [owner] = await tx
    .select({ status: customer.status, kycStatus: customerKyc.status })
    .from(customer)
    .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
    .where(eq(customer.id, customerId))
    .for("share", { of: customer })
    .limit(1);
  if (!owner) throw invalid({ customerId: "Select an existing customer." });
  if (owner.status !== "active" || owner.kycStatus !== "verified") throw conflict("CUSTOMER_NOT_ELIGIBLE", "Loans need an active customer with verified KYC.");
  const [account] = await tx.select({ customerId: bankAccount.customerId, status: bankAccount.status }).from(bankAccount).where(eq(bankAccount.id, accountId)).for("share").limit(1);
  if (!account || account.customerId !== customerId) throw invalid({ accountId: "Select one of this customer's accounts." });
  if (account.status !== "active") throw conflict("ACCOUNT_NOT_ELIGIBLE", `The designated account is ${account.status}; loans need an active account.`);
}

/** Active Bank Officer with 2FA, not the recorder, holding (or free to take) the review. */
async function assertLoanReviewer(tx, row, actor) {
  const [me] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, actor.id)).for("share").limit(1);
  if (me?.role !== "bank_officer" || me.status !== "active" || me.twoFactorEnabled !== true) {
    throw new AppError(403, "REVIEWER_NOT_ELIGIBLE", "Only an active Bank Officer with two-factor authentication can review loan applications.");
  }
  if (row.recordedBy === actor.id) throw new AppError(403, "SELF_APPROVAL_FORBIDDEN", "A loan application must be reviewed by someone other than the person who recorded it.");
  if (row.assignedReviewerId && row.assignedReviewerId !== actor.id) {
    throw conflict("REVIEW_ASSIGNED_ELSEWHERE", "This application is assigned to another Bank Officer. Ask an Administrator to reassign it.");
  }
}

async function auditDenied(context, action, id, error) {
  if (error instanceof AppError && [403, 409].includes(error.status)) {
    await recordBankingEvent(db, { ...ctxOf(context), action, entityType: "loan", entityId: id, result: "denied", metadata: { reason: error.code } }).catch(() => {});
  }
}

/** Runs a loan mutation in one transaction; refused attempts are audited. */
async function mutate(id, action, context, work) {
  try {
    return await db.transaction(work);
  } catch (error) {
    if (id) await auditDenied(context, action, id, error);
    throw error;
  }
}

const termsMeta = (v) => ({ principalPesewas: v.requestedPrincipalPesewas ?? v.principalPesewas, annualRateBps: v.annualRateBps, termMonths: v.termMonths, purpose: v.purpose });

/** Post-commit customer notice about the application (no internal notes or reasons). */
async function noticeCustomer(loanRow, event, extra = {}) {
  const [owner] = await db.select().from(customer).where(eq(customer.id, loanRow.customerId)).limit(1);
  if (!owner) return { email: "no_recipient", sms: "not_sent" };
  const principal = loanRow.approvedPrincipalPesewas ?? loanRow.requestedPrincipalPesewas;
  return notifyCustomer(owner, {
    template: "loanNotice",
    data: { event, loanReference: loanRow.reference, amount: formatGhs(principal), ...extra },
    sms: {
      application_submitted: `NKB: loan application ${loanRow.reference} (${formatGhs(principal)}) was submitted for review. No funds have moved.`,
      approved: `NKB: loan ${loanRow.reference} (${formatGhs(principal)}) was approved. Funds are credited only after a separate disbursement verification.`,
      rejected: `NKB: loan application ${loanRow.reference} was not approved. Contact the bank for details.`,
    }[event],
    key: `loan-${event}/${loanRow.id}${extra.keySuffix ?? ""}`,
    entity: { type: "loan", id: loanRow.id },
  });
}

export async function createLoan(input, context) {
  const { actor } = context;
  const { requestKey, submit, principalPesewas, ...values } = input;
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: loan.id, recordedBy: loan.recordedBy }).from(loan).where(eq(loan.requestKey, requestKey)).limit(1);
      if (existing) {
        if (existing.recordedBy !== actor.id) throw conflict("DUPLICATE_REQUEST", "This request was already used.");
        return { id: existing.id, duplicate: true };
      }
      await assertBorrowerEligible(tx, values.customerId, values.accountId);
      const now = new Date();
      const [created] = await tx
        .insert(loan)
        .values({ ...values, requestedPrincipalPesewas: principalPesewas, status: submit ? "pending_review" : "draft", submittedAt: submit ? now : null, recordedBy: actor.id, requestKey })
        .onConflictDoNothing({ target: loan.requestKey })
        .returning({ id: loan.id, reference: loan.reference });
      if (!created) return { id: null, duplicate: true };
      const meta = { reference: created.reference, customerId: values.customerId, accountId: values.accountId, ...termsMeta({ ...values, principalPesewas }) };
      await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.create", entityType: "loan", entityId: created.id, metadata: { ...meta, status: submit ? "pending_review" : "draft" } });
      if (submit) await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.submit", entityType: "loan", entityId: created.id, metadata: { reference: created.reference } });
      return { id: created.id, duplicate: false, submitted: submit };
    });
  } catch (error) {
    if (pgErrorCode(error) !== "23505") throw error;
    outcome = { id: null, duplicate: true };
  }
  if (!outcome.id) {
    // A concurrent identical request created it first.
    const [existing] = await db.select({ id: loan.id, recordedBy: loan.recordedBy }).from(loan).where(eq(loan.requestKey, requestKey)).limit(1);
    if (!existing || existing.recordedBy !== actor.id) throw conflict("DUPLICATE_REQUEST", "This request was already used.");
    outcome = { id: existing.id, duplicate: true };
  }
  const row = await findLoan(outcome.id);
  const notifications = !outcome.duplicate && outcome.submitted ? await noticeCustomer(row, "application_submitted") : undefined;
  return { loan: presentLoan(row), duplicate: outcome.duplicate, ...(notifications ? { notifications } : {}) };
}

/** Edits a draft application. Submitted, decided and disbursed terms are never edited. */
export async function updateLoan(id, input, context) {
  await findLoan(id);
  await mutate(id, "loan.update", context, async (tx) => {
    const row = await lockLoan(tx, id);
    if (row.status !== "draft") throw conflict("LOAN_NOT_EDITABLE", `This loan is ${STATUS_TEXT[row.status]}; only draft applications can be edited.`);
    const next = {
      customerId: input.customerId ?? row.customerId,
      accountId: input.accountId ?? row.accountId,
      purpose: input.purpose ?? row.purpose,
      requestedPrincipalPesewas: input.principalPesewas ?? row.requestedPrincipalPesewas,
      annualRateBps: input.annualRateBps ?? row.annualRateBps,
      termMonths: input.termMonths ?? row.termMonths,
    };
    if (next.customerId !== row.customerId || next.accountId !== row.accountId) await assertBorrowerEligible(tx, next.customerId, next.accountId);
    await tx.update(loan).set(next).where(eq(loan.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.update", entityType: "loan", entityId: id, metadata: { reference: row.reference, before: termsMeta(row), after: termsMeta(next) } });
  });
  return { loan: presentLoan(await findLoan(id)) };
}

export async function submitLoan(id, context) {
  await findLoan(id);
  const outcome = await mutate(id, "loan.submit", context, async (tx) => {
    const row = await lockLoan(tx, id);
    if (row.status === "pending_review") return { duplicate: true };
    if (!canTransitionLoan(row.status, "pending_review")) throw notStatus(row, "draft");
    await assertBorrowerEligible(tx, row.customerId, row.accountId);
    await tx.update(loan).set({ status: "pending_review", submittedAt: new Date(), reviewedBy: null, reviewedAt: null, reviewDecision: null }).where(eq(loan.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.submit", entityType: "loan", entityId: id, metadata: { reference: row.reference, resubmission: row.reviewDecision === "returned" } });
    return { duplicate: false };
  });
  const row = await findLoan(id);
  const notifications = outcome.duplicate ? undefined : await noticeCustomer(row, "application_submitted", { keySuffix: `/${row.submittedAt?.getTime?.() ?? ""}` });
  return { loan: presentLoan(row), duplicate: outcome.duplicate, ...(notifications ? { notifications } : {}) };
}

/** Administrator assigns an eligible Bank Officer (never the recorder) to a pending application. */
export async function assignLoanReviewer(id, { reviewerId, reason }, context) {
  await findLoan(id);
  let changed = false;
  await mutate(id, "loan.assign_reviewer", context, async (tx) => {
    const row = await lockLoan(tx, id);
    if (row.status !== "pending_review") throw notStatus(row, "pending_review");
    const [officer] = await tx.select({ role: user.role, status: user.status, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, reviewerId)).for("share").limit(1);
    if (officer?.role !== "bank_officer" || officer.status !== "active" || officer.twoFactorEnabled !== true) {
      throw invalid({ reviewerId: "Choose an active Bank Officer with two-factor authentication." });
    }
    if (reviewerId === row.recordedBy) throw conflict("MAKER_CANNOT_REVIEW", "The person who recorded an application cannot review it.");
    if (row.assignedReviewerId === reviewerId) return;
    await tx.update(loan).set({ assignedReviewerId: reviewerId, assignedReviewerAt: new Date(), assignedReviewerBy: context.actor.id }).where(eq(loan.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.assign_reviewer", entityType: "loan", entityId: id, metadata: { reference: row.reference, reviewerId, previousReviewerId: row.assignedReviewerId, reason } });
    changed = true;
  });
  const row = await findLoan(id);
  if (changed) await notifyStaff(reviewerId, { template: "loanStaffNotice", data: { event: "review_assigned", loanReference: row.reference }, key: `loan-review-assigned/${id}/${reviewerId}`, entity: { type: "loan", id } });
  return { loan: presentLoan(row) };
}

export async function claimLoanReview(id, context) {
  await findLoan(id);
  await mutate(id, "loan.claim", context, async (tx) => {
    const row = await lockLoan(tx, id);
    if (row.status !== "pending_review") throw notStatus(row, "pending_review");
    await assertLoanReviewer(tx, row, context.actor);
    if (row.assignedReviewerId === context.actor.id) return;
    await tx.update(loan).set({ assignedReviewerId: context.actor.id, assignedReviewerAt: new Date(), assignedReviewerBy: context.actor.id }).where(eq(loan.id, id));
    await recordBankingEvent(tx, { ...ctxOf(context), action: "loan.claim", entityType: "loan", entityId: id, metadata: { reference: row.reference } });
  });
  return { loan: presentLoan(await findLoan(id)) };
}

/**
 * Independent appraisal decision. Approval confirms the requested terms and
 * permits the separate disbursement workflow; it posts nothing. A repeated
 * identical decision by the same officer returns the original outcome.
 */
async function decide(id, decision, { reason = null, notes = "" }, context) {
  const { actor } = context;
  await findLoan(id);
  const target = { approve: "approved", reject: "rejected", return: "draft" }[decision];
  const outcome = await mutate(id, `loan.${decision}`, context, async (tx) => {
    const row = await lockLoan(tx, id);
    const recorded = { approve: "approved", reject: "rejected", return: "returned" }[decision];
    if (row.reviewedBy === actor.id && row.reviewDecision === recorded && row.status !== "pending_review") return { duplicate: true };
    if (row.status !== "pending_review") throw conflict("ALREADY_DECIDED", `This application is ${STATUS_TEXT[row.status]}; it is not awaiting a review decision.`);
    await assertLoanReviewer(tx, row, actor);
    if (decision === "approve") await assertBorrowerEligible(tx, row.customerId, row.accountId);
    const now = new Date();
    const updated = await tx
      .update(loan)
      .set({
        status: target,
        reviewedBy: actor.id,
        reviewedAt: now,
        reviewDecision: recorded,
        decisionReason: reason,
        appraisalNotes: notes || row.appraisalNotes,
        assignedReviewerId: actor.id,
        assignedReviewerAt: row.assignedReviewerAt ?? now,
        assignedReviewerBy: row.assignedReviewerBy ?? actor.id,
        ...(decision === "approve" ? { approvedPrincipalPesewas: row.requestedPrincipalPesewas } : {}),
      })
      .where(and(eq(loan.id, id), eq(loan.status, "pending_review")))
      .returning({ id: loan.id });
    if (!updated.length) throw conflict("ALREADY_DECIDED", "This application was decided by someone else.");
    await recordBankingEvent(tx, {
      ...ctxOf(context),
      action: `loan.${decision}`,
      entityType: "loan",
      entityId: id,
      metadata: { reference: row.reference, decision: recorded, reason, notes: notes || null, moneyMoved: false, ...(decision === "approve" ? { approvedPrincipalPesewas: row.requestedPrincipalPesewas } : {}) },
    });
    return { duplicate: false, recordedBy: row.recordedBy };
  });
  const row = await findLoan(id);
  let notifications;
  if (!outcome.duplicate) {
    notifications =
      decision === "return"
        ? await notifyStaff(outcome.recordedBy, { template: "loanStaffNotice", data: { event: "returned", loanReference: row.reference, reason }, key: `loan-returned/${id}/${row.reviewedAt?.getTime?.()}`, entity: { type: "loan", id } })
        : await noticeCustomer(row, decision === "approve" ? "approved" : "rejected");
  }
  return { loan: presentLoan(row), duplicate: outcome.duplicate, ...(notifications ? { notifications } : {}) };
}

export const approveLoan = (id, { notes }, context) => decide(id, "approve", { notes }, context);
export const rejectLoan = (id, { reason, notes }, context) => decide(id, "reject", { reason, notes }, context);
export const returnLoan = (id, { reason }, context) => decide(id, "return", { reason }, context);

/**
 * Disbursement request: one pending canonical loan_disbursement transaction
 * for the approved principal to the designated account. It needs independent
 * verification by a different Bank Officer (transactions/:id/approve). One
 * open disbursement per loan (unique index); a repeat by the requester
 * returns the existing request.
 */
export async function requestDisbursement(id, context) {
  const { actor } = context;
  await findLoan(id);
  let outcome;
  try {
    outcome = await mutate(id, "loan.disbursement_request", context, async (tx) => {
      const row = await lockLoan(tx, id);
      if (row.status === "pending_disbursement") {
        const [open] = await tx
          .select({ id: bankTransaction.id, initiatedBy: bankTransaction.initiatedBy })
          .from(bankTransaction)
          .where(and(eq(bankTransaction.loanId, id), eq(bankTransaction.type, "loan_disbursement"), eq(bankTransaction.status, "pending_verification")))
          .limit(1);
        if (open?.initiatedBy === actor.id) return { transactionId: open.id, duplicate: true };
        throw conflict("DISBURSEMENT_EXISTS", "A disbursement for this loan is already awaiting verification.");
      }
      if (row.status !== "approved") throw conflict("LOAN_NOT_APPROVED", `This loan is ${STATUS_TEXT[row.status]}; only approved, undisbursed loans can be disbursed.`);
      await assertBorrowerEligible(tx, row.customerId, row.accountId);
      await tx.update(loan).set({ status: "pending_disbursement" }).where(eq(loan.id, id));
      const [created] = await tx
        .insert(bankTransaction)
        .values({
          customerId: row.customerId,
          accountId: row.accountId,
          type: "loan_disbursement",
          direction: "credit",
          amountPesewas: row.approvedPrincipalPesewas,
          channel: "branch",
          initiatedBy: actor.id,
          notes: `Disbursement of loan ${row.reference}`,
          loanId: id,
        })
        .returning({ id: bankTransaction.id, reference: bankTransaction.reference });
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "loan.disbursement_request",
        entityType: "loan",
        entityId: id,
        metadata: { reference: row.reference, transactionReference: created.reference, amountPesewas: row.approvedPrincipalPesewas },
      });
      await recordBankingEvent(tx, {
        ...ctxOf(context),
        action: "disbursement.create",
        entityType: "bank_transaction",
        entityId: created.id,
        metadata: { reference: created.reference, loanReference: row.reference, amountPesewas: row.approvedPrincipalPesewas, status: "pending_verification" },
      });
      return { transactionId: created.id, duplicate: false };
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw conflict("DISBURSEMENT_EXISTS", "A disbursement for this loan is already pending or approved.");
    throw error;
  }
  return { loan: presentLoan(await findLoan(id)), transactionId: outcome.transactionId, duplicate: outcome.duplicate };
}

/* ------------------------------------------- verification integration ---- */

/**
 * Inside the verification transaction, before the decision is written: locks
 * the loan (serializing every decision on it), revalidates eligibility and
 * computes the balanced postings. Repayments are checked against the
 * remaining obligation from approved allocations only, so a repayment
 * approved meanwhile is always taken into account.
 */
export async function planLoanApproval(tx, row) {
  const current = await lockLoan(tx, row.loanId);
  if (row.type === "loan_disbursement") {
    if (current.status !== "pending_disbursement") throw conflict("LOAN_NOT_ELIGIBLE", `The loan is ${STATUS_TEXT[current.status]}; it is not awaiting disbursement.`);
    if (row.amountPesewas !== current.approvedPrincipalPesewas) throw conflict("AMOUNT_NOT_ELIGIBLE", "The disbursement amount does not match the approved principal.");
    await assertBorrowerEligible(tx, current.customerId, current.accountId);
    return {
      loan: current,
      postings: [
        { ledgerAccount: "loan_principal_receivable", bankAccountId: null, direction: "debit", amountPesewas: row.amountPesewas },
        { ledgerAccount: "customer_deposits", bankAccountId: row.accountId, direction: "credit", amountPesewas: row.amountPesewas },
      ],
    };
  }
  if (current.status === "completed") throw conflict("LOAN_SETTLED", "This loan is already fully repaid. Reject the repayment.");
  if (current.status !== "active") throw conflict("LOAN_NOT_ELIGIBLE", `The loan is ${STATUS_TEXT[current.status]}; repayments apply only to active loans.`);
  const installments = await installmentsOf(tx, current.id);
  const open = installments.map((i) => ({ ...i, paidPesewas: i.paidPrincipalPesewas + i.paidInterestPesewas }));
  const outstanding = open.reduce((n, i) => n + i.totalPesewas - i.paidPesewas, 0);
  if (row.amountPesewas > outstanding) {
    throw conflict("OVERPAYMENT", `The repayment (${formatGhs(row.amountPesewas)}) exceeds the remaining obligation (${formatGhs(outstanding)}). Reject it so the Collector can correct it.`);
  }
  const allocations = allocateRepayment(open, row.amountPesewas);
  const principal = allocations.reduce((n, a) => n + a.principalPesewas, 0);
  const interest = row.amountPesewas - principal;
  const postings = [{ ledgerAccount: "field_cash_clearing", bankAccountId: null, direction: "debit", amountPesewas: row.amountPesewas }];
  if (principal > 0) postings.push({ ledgerAccount: "loan_principal_receivable", bankAccountId: null, direction: "credit", amountPesewas: principal });
  if (interest > 0) postings.push({ ledgerAccount: "loan_interest_income", bankAccountId: null, direction: "credit", amountPesewas: interest });
  return { loan: current, allocations, principal, interest, completes: row.amountPesewas === outstanding, postings };
}

/** After the decision and journal: activates a disbursed loan or records a repayment's allocations. */
export async function applyLoanApproval(tx, row, plan, { actor, now, correlationId }) {
  const audit = (action, entityType, entityId, metadata) => recordBankingEvent(tx, { actor, correlationId, action, entityType, entityId, metadata });
  const current = plan.loan;
  if (row.type === "loan_disbursement") {
    const disbursedOn = accraToday(now);
    await tx.update(loan).set({ status: "active", disbursementTransactionId: row.id, disbursedAt: now, disbursedOn }).where(eq(loan.id, current.id));
    const schedule = buildSchedule({ principalPesewas: current.approvedPrincipalPesewas, annualRateBps: current.annualRateBps, termMonths: current.termMonths }, disbursedOn);
    await tx.insert(loanInstallment).values(schedule.map((s) => ({ loanId: current.id, ...s })));
    await audit("loan.disburse", "loan", current.id, { reference: current.reference, transactionReference: row.reference, amountPesewas: row.amountPesewas, disbursedOn, firstDueDate: schedule[0].dueDate, installments: schedule.length });
    return { firstDueDate: schedule[0].dueDate };
  }
  await tx
    .insert(loanRepaymentAllocation)
    .values(plan.allocations.map((a) => ({ transactionId: row.id, loanId: current.id, installmentId: a.installmentId, principalPesewas: a.principalPesewas, interestPesewas: a.interestPesewas, allocatedAt: now })));
  await audit("loan.repayment_allocate", "loan", current.id, {
    reference: current.reference,
    transactionReference: row.reference,
    amountPesewas: row.amountPesewas,
    principalPesewas: plan.principal,
    interestPesewas: plan.interest,
    installments: plan.allocations.map((a) => a.number),
  });
  if (plan.completes) {
    await tx.update(loan).set({ status: "completed", completedAt: now }).where(eq(loan.id, current.id));
    await audit("loan.complete", "loan", current.id, { reference: current.reference, finalTransaction: row.reference });
  }
  return {};
}

/** A rejected disbursement returns the loan to approved so a new request can be made. */
export async function revertDisbursementRequest(tx, row, { actor, correlationId, reason }) {
  const current = await lockLoan(tx, row.loanId);
  if (current.status === "pending_disbursement") await tx.update(loan).set({ status: "approved" }).where(eq(loan.id, current.id));
  await recordBankingEvent(tx, { actor, correlationId, action: "loan.disbursement_reject", entityType: "loan", entityId: current.id, metadata: { reference: current.reference, transactionReference: row.reference, reason } });
}

/** Loan context for a reviewer opening a loan transaction: obligation and proposed allocation. */
export async function loanReviewContext(row) {
  const [current] = await db.select().from(loan).where(eq(loan.id, row.loanId)).limit(1);
  if (!current) return { loan: null, checks: [] };
  const installments = await installmentsOf(db, current.id);
  const position = loanPosition(installments, today());
  const context = {
    id: current.id,
    reference: current.reference,
    status: current.status,
    approvedPrincipalPesewas: current.approvedPrincipalPesewas,
    outstandingPrincipalPesewas: position.outstandingPrincipalPesewas,
    remainingInterestPesewas: position.remainingInterestPesewas,
    outstandingPesewas: position.outstandingPesewas,
    arrearsPesewas: position.arrearsPesewas,
    proposedAllocation: null,
  };
  if (row.type === "loan_disbursement") {
    return {
      loan: context,
      checks: [
        { id: "loan_status", label: "Loan approved and awaiting disbursement", ok: current.status === "pending_disbursement" },
        { id: "amount", label: "Amount equals the approved principal", ok: row.amountPesewas === current.approvedPrincipalPesewas },
        { id: "account_active", label: "Designated account is active", ok: row.accountStatus === "active" },
        { id: "customer_active", label: "Customer is active", ok: row.customerStatus === "active" },
      ],
    };
  }
  const covered = current.status === "active" && row.amountPesewas <= position.outstandingPesewas;
  if (covered && row.status === "pending_verification") {
    const allocations = allocateRepayment(installments.map((i) => ({ ...i, paidPesewas: i.paidPrincipalPesewas + i.paidInterestPesewas })), row.amountPesewas);
    const principal = allocations.reduce((n, a) => n + a.principalPesewas, 0);
    context.proposedAllocation = { principalPesewas: principal, interestPesewas: row.amountPesewas - principal, installments: allocations.map((a) => a.number) };
  }
  return {
    loan: context,
    checks: [
      { id: "loan_status", label: "Loan is active", ok: current.status === "active" },
      { id: "obligation", label: "Amount does not exceed the remaining obligation", ok: covered },
    ],
  };
}

/* -------------------------------------------------------- portfolio stats -- */

/** Institution-wide loan figures, aggregated in PostgreSQL (integer pesewas). */
export async function loanPortfolioSummary() {
  const day = today();
  const { rows } = await db.execute(sql`
    with paid as (
      select installment_id, sum(principal_pesewas) as p, sum(interest_pesewas) as i from loan_repayment_allocation group by installment_id
    ), inst as (
      select s.loan_id, s.due_date, s.principal_pesewas - coalesce(paid.p, 0) as open_p, s.interest_pesewas - coalesce(paid.i, 0) as open_i
      from loan_installment s left join paid on paid.installment_id = s.id
    )
    select
      (select count(*)::int from loan where status <> 'draft') as applications,
      (select count(*)::int from loan where status = 'draft') as drafts,
      (select count(*)::int from loan where status = 'pending_review') as pending_review,
      (select count(*)::int from loan where status = 'approved') as approved_awaiting_request,
      (select count(*)::int from loan where status = 'pending_disbursement') as pending_disbursement,
      (select count(*)::int from loan where status = 'active') as active,
      (select count(*)::int from loan where status = 'completed') as completed,
      (select count(*)::int from loan where status = 'rejected') as rejected,
      (select coalesce(sum(approved_principal_pesewas), 0)::bigint from loan where status in ('active', 'completed')) as disbursed_principal,
      (select coalesce(sum(open_p), 0)::bigint from inst) as outstanding_principal,
      (select coalesce(sum(open_i), 0)::bigint from inst) as remaining_interest,
      (select coalesce(sum(open_p + open_i), 0)::bigint from inst where due_date < ${day}::date) as arrears,
      (select count(*)::int from inst where due_date < ${day}::date and open_p + open_i > 0) as overdue_installments,
      (select count(distinct loan_id)::int from inst where due_date < ${day}::date and open_p + open_i > 0) as overdue_loans,
      (select count(*)::int from bank_transaction where type = 'loan_repayment' and status = 'approved') as approved_repayments,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where type = 'loan_repayment' and status = 'approved') as approved_repayment_pesewas,
      (select coalesce(sum(principal_pesewas), 0)::bigint from loan_repayment_allocation) as repaid_principal,
      (select coalesce(sum(interest_pesewas), 0)::bigint from loan_repayment_allocation) as repaid_interest,
      (select count(*)::int from bank_transaction where type = 'loan_repayment' and status = 'pending_verification') as pending_repayments,
      (select coalesce(sum(amount_pesewas), 0)::bigint from bank_transaction where type = 'loan_repayment' and status = 'pending_verification') as pending_repayment_pesewas`);
  const r = rows[0];
  const n = (v) => Number(v ?? 0);
  return {
    connected: true,
    date: day,
    timeZone: REPORTING_TIME_ZONE,
    generatedAt: new Date().toISOString(),
    applications: n(r.applications),
    drafts: n(r.drafts),
    pendingReview: n(r.pending_review),
    approvedAwaitingRequest: n(r.approved_awaiting_request),
    pendingDisbursement: n(r.pending_disbursement),
    active: n(r.active),
    completed: n(r.completed),
    rejected: n(r.rejected),
    disbursedPrincipalPesewas: n(r.disbursed_principal),
    outstandingPrincipalPesewas: n(r.outstanding_principal),
    remainingInterestPesewas: n(r.remaining_interest),
    outstandingPesewas: n(r.outstanding_principal) + n(r.remaining_interest),
    arrearsPesewas: n(r.arrears),
    overdueInstallments: n(r.overdue_installments),
    overdueLoans: n(r.overdue_loans),
    approvedRepayments: n(r.approved_repayments),
    approvedRepaymentPesewas: n(r.approved_repayment_pesewas),
    repaidPrincipalPesewas: n(r.repaid_principal),
    repaidInterestPesewas: n(r.repaid_interest),
    pendingRepayments: n(r.pending_repayments),
    pendingRepaymentPesewas: n(r.pending_repayment_pesewas),
  };
}
