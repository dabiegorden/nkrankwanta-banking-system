/**
 * Phase 9D loan arithmetic: the single source of every loan figure on the
 * server. Integer pesewas and integer basis points only; BigInt where a
 * product could exceed exact double precision. Ported from the frontend demo
 * rules (frontend/lib/banking-rules.ts) so both portals tell the same story.
 *
 * SIMPLIFIED ACADEMIC ASSUMPTIONS — not an official lending policy:
 * - flat interest on the approved principal for the whole term:
 *   interest = principal × annual rate × months / 12, rounded half-up once;
 * - equal monthly instalments: each takes floor(total / term) of principal
 *   and of interest, the last instalment takes the remainders, so scheduled
 *   principal and interest equal the contractual totals exactly;
 * - due dates: the same day of the month as the disbursement business date
 *   (Africa/Accra), clamped to the last day of shorter months, always
 *   computed from the anchor (never chained, so no drift);
 * - approved repayments settle the oldest unpaid instalment first; within an
 *   instalment a payment is split in that instalment's own principal :
 *   interest proportion (principal share rounded down, the rounding remainder
 *   to interest), computed on the instalment's cumulative paid amount so the
 *   final payment always clears both parts exactly;
 * - no compounding, late fees or penalties.
 */

export const LOAN_LIMITS = Object.freeze({
  /** Technical prototype limits (GHS 100.00 – 100,000.00), not bank lending limits. */
  minPrincipalPesewas: 10_000,
  maxPrincipalPesewas: 10_000_000,
  /** 0 – 60.00 % flat per year, in basis points. */
  maxAnnualRateBps: 6_000,
  minTermMonths: 1,
  maxTermMonths: 36,
});

export const LOAN_ASSUMPTIONS = Object.freeze([
  "Flat interest on the approved principal for the whole term (principal × annual rate × months ÷ 12), rounded to the nearest pesewa once.",
  "Equal monthly instalments; rounding remainders of principal and interest fall in the last instalment.",
  "The first instalment is due one month after the disbursement date (Africa/Accra), on the same day of the month or the last day of a shorter month.",
  "Approved repayments settle the oldest unpaid instalment first, split in that instalment's principal and interest proportion.",
  "Pending or rejected repayments never reduce the obligation; no late fees, penalties or compounding are applied.",
  "Academic prototype assumptions, not an official lending policy of the bank.",
]);

/** Total contractual interest, rounded half-up to whole pesewas. */
export function totalInterest(principalPesewas, annualRateBps, termMonths) {
  const numerator = BigInt(principalPesewas) * BigInt(annualRateBps) * BigInt(termMonths);
  const denominator = 120_000n; // 10,000 bps × 12 months
  return Number((numerator * 2n + denominator) / (denominator * 2n));
}

const pad = (n) => String(n).padStart(2, "0");
const daysInMonth = (year, month0) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

/** Adds whole months to an ISO business date, clamping to the month's last day. */
export function addMonthsClamped(isoDate, months) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month0 = index % 12;
  return `${year}-${pad(month0 + 1)}-${pad(Math.min(d, daysInMonth(year, month0)))}`;
}

/**
 * Contractual (or projected) instalments. Sums are exact:
 * Σ principal = principal, Σ interest = totalInterest.
 */
export function buildSchedule({ principalPesewas, annualRateBps, termMonths }, anchorDate) {
  const interest = totalInterest(principalPesewas, annualRateBps, termMonths);
  const basePrincipal = Math.floor(principalPesewas / termMonths);
  const baseInterest = Math.floor(interest / termMonths);
  const rows = [];
  for (let n = 1; n <= termMonths; n += 1) {
    const last = n === termMonths;
    const p = last ? principalPesewas - basePrincipal * (termMonths - 1) : basePrincipal;
    const i = last ? interest - baseInterest * (termMonths - 1) : baseInterest;
    rows.push({ number: n, dueDate: addMonthsClamped(anchorDate, n), principalPesewas: p, interestPesewas: i, totalPesewas: p + i });
  }
  return rows;
}

/** Principal share of a cumulative paid amount within one instalment. */
const principalShare = (inst, paid) => (inst.totalPesewas === 0 ? 0 : Number((BigInt(inst.principalPesewas) * BigInt(paid)) / BigInt(inst.totalPesewas)));

/**
 * Splits a repayment across instalments, oldest first. `installments` carry
 * their already-paid amount (`paidPesewas`). Returns one allocation per
 * instalment touched; the amounts sum to `amountPesewas` exactly. Throws when
 * the amount exceeds the remaining obligation.
 */
export function allocateRepayment(installments, amountPesewas) {
  let remaining = amountPesewas;
  const allocations = [];
  for (const inst of [...installments].sort((a, b) => a.number - b.number)) {
    if (remaining === 0) break;
    const before = inst.paidPesewas;
    const open = inst.totalPesewas - before;
    if (open <= 0) continue;
    const take = Math.min(open, remaining);
    const after = before + take;
    const principal = principalShare(inst, after) - principalShare(inst, before);
    allocations.push({ installmentId: inst.id, number: inst.number, principalPesewas: principal, interestPesewas: take - principal });
    remaining -= take;
  }
  if (remaining > 0) throw new RangeError("Repayment exceeds the remaining obligation.");
  return allocations;
}

/**
 * Instalment progress and loan position from instalments carrying their
 * allocated principal and interest (`paidPrincipalPesewas`,
 * `paidInterestPesewas`). `today` is the Africa/Accra business date.
 */
export function loanPosition(installments, today) {
  let outstandingPrincipal = 0;
  let remainingInterest = 0;
  let arrears = 0;
  let overdueInstallments = 0;
  let repaid = 0;
  const schedule = installments.map((inst) => {
    const paidPrincipal = inst.paidPrincipalPesewas ?? 0;
    const paidInterest = inst.paidInterestPesewas ?? 0;
    const paid = paidPrincipal + paidInterest;
    const remaining = inst.totalPesewas - paid;
    outstandingPrincipal += inst.principalPesewas - paidPrincipal;
    remainingInterest += inst.interestPesewas - paidInterest;
    repaid += paid;
    const overdue = remaining > 0 && inst.dueDate < today;
    if (overdue) {
      arrears += remaining;
      overdueInstallments += 1;
    }
    const status = remaining === 0 ? "paid" : overdue ? "overdue" : paid > 0 ? "partial" : inst.dueDate <= addMonthsClamped(today, 1) ? "due" : "upcoming";
    return { ...inst, paidPesewas: paid, paidPrincipalPesewas: paidPrincipal, paidInterestPesewas: paidInterest, remainingPesewas: remaining, status };
  });
  const nextDue = schedule.find((s) => s.remainingPesewas > 0) ?? null;
  return {
    schedule,
    repaidPesewas: repaid,
    outstandingPrincipalPesewas: outstandingPrincipal,
    remainingInterestPesewas: remainingInterest,
    outstandingPesewas: outstandingPrincipal + remainingInterest,
    arrearsPesewas: arrears,
    overdueInstallments,
    nextDue: nextDue ? { number: nextDue.number, dueDate: nextDue.dueDate, remainingPesewas: nextDue.remainingPesewas } : null,
  };
}
