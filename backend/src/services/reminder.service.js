import { sql } from "drizzle-orm";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { accraToday, addIsoDays, formatGhs, REPORTING_TIME_ZONE } from "../libs/banking-rules.js";
import { scheduledReminder } from "../models/banking.schema.js";
import { deliverIntents, recordIntents } from "./banking-notification.service.js";
import { eligibleCollections } from "./reconciliation.service.js";
import { getSettings } from "./settings.service.js";

/**
 * Phase 9F scheduled operational reminders (explicitly enabled with
 * REMINDERS_ENABLED=true; never started under tests). Every reminder is
 * keyed by type/recipient/entity/period in `scheduled_reminder`; the unique
 * key and the reminder's intents commit together, so a reminder is generated
 * once even across restarts and several server instances. Messages are
 * factual and never mention penalties or collection deadlines.
 */
const BATCH_LIMIT = 200;

/**
 * Unpaid instalment remainder = contractual total minus approved allocations
 * (pending repayments never count). Instalments already reminded for the
 * period are skipped in SQL, so old reminders never crowd out new ones.
 */
const installmentCandidates = (type, period, where) =>
  db.execute(sql`
    with paid as (
      select installment_id, sum(principal_pesewas + interest_pesewas) as amount from loan_repayment_allocation group by installment_id
    )
    select s.id as installment_id, s.due_date::text as due_date, s.total_pesewas - coalesce(paid.amount, 0) as remaining,
           l.id as loan_id, l.reference as loan_reference, l.customer_id
    from loan_installment s
    join loan l on l.id = s.loan_id
    left join paid on paid.installment_id = s.id
    where l.status = 'active' and s.total_pesewas - coalesce(paid.amount, 0) > 0 and ${where}
      and not exists (select 1 from scheduled_reminder r where r.reminder_key = ${type} || '/customer/' || l.customer_id || '/installment/' || s.id || '/' || ${period})
    order by s.due_date, s.id
    limit ${BATCH_LIMIT}`);

/** Inserts reminder keys and the intents of the newly generated ones in one transaction. */
async function generate(type, candidates) {
  if (!candidates.length) return [];
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(scheduledReminder)
      .values(candidates.map((c) => c.reminder))
      .onConflictDoNothing({ target: scheduledReminder.reminderKey })
      .returning({ key: scheduledReminder.reminderKey });
    const fresh = new Set(inserted.map((r) => r.key));
    const intents = candidates.filter((c) => fresh.has(c.reminder.reminderKey)).map((c) => c.intent);
    await recordIntents(tx, intents);
    return intents.map((i) => i.eventKey);
  });
}

const customerReminder = (type, row, period, event, sms) => {
  const reminderKey = `${type}/customer/${row.customer_id}/installment/${row.installment_id}/${period}`;
  return {
    reminder: { reminderKey, reminderType: type, recipientCustomerId: row.customer_id, entityType: "loan_installment", entityId: row.installment_id, period },
    intent: {
      eventKey: `reminder/${reminderKey}`,
      transactionId: null,
      recipient: "customer",
      template: "operationalReminder",
      payload: {
        recipientId: row.customer_id,
        data: { event, reference: row.loan_reference, dueDate: row.due_date, amount: formatGhs(row.remaining) },
        sms,
        entity: { type: "loan", id: row.loan_id },
      },
    },
  };
};

async function upcomingInstallments(today, daysAhead) {
  const { rows } = await installmentCandidates("upcoming_installment", sql`s.due_date::text`, sql`s.due_date between ${today}::date and ${addIsoDays(today, daysAhead)}::date`);
  return generate(
    "upcoming_installment",
    rows.map((r) => customerReminder("upcoming_installment", r, r.due_date, "upcoming_installment", `NKB: reminder - loan ${r.loan_reference} instalment of ${formatGhs(r.remaining)} is due on ${r.due_date}.`)),
  );
}

/** One overdue reminder per instalment (period "overdue"), never repeated. */
async function overdueInstallments(today) {
  const { rows } = await installmentCandidates("overdue_installment", "overdue", sql`s.due_date < ${today}::date`);
  return generate(
    "overdue_installment",
    rows.map((r) => customerReminder("overdue_installment", r, "overdue", "overdue_installment", `NKB: our records show ${formatGhs(r.remaining)} unpaid on loan ${r.loan_reference} (due ${r.due_date}). If already paid, please ignore or contact the bank.`)),
  );
}

/**
 * Collectors with synchronized cash collections on a past date (within the
 * look-back window, excluding today) that are not yet declared. Days without
 * eligible cash collections are never flagged.
 */
async function cashDeclarations(today, lookbackDays) {
  const { rows } = await db.execute(sql`
    select distinct t.collector_id, (t.collected_at at time zone ${REPORTING_TIME_ZONE})::date::text as day
    from bank_transaction t
    join "user" u on u.id = t.collector_id and u.status = 'active'
    where t.channel = 'field' and t.collection_method = 'cash'
      and (t.collected_at at time zone ${REPORTING_TIME_ZONE})::date between ${addIsoDays(today, -lookbackDays)}::date and ${addIsoDays(today, -1)}::date
      and not exists (select 1 from reconciliation_batch_item i where i.transaction_id = t.id)
      and not exists (
        select 1 from scheduled_reminder r
        where r.reminder_key = 'cash_declaration/user/' || t.collector_id || '/declaration/' || t.collector_id || '/' || (t.collected_at at time zone ${REPORTING_TIME_ZONE})::date::text
      )
    limit ${BATCH_LIMIT}`);
  const candidates = [];
  for (const { collector_id: collectorId, day } of rows) {
    if (!(await eligibleCollections(db, collectorId, day)).length) continue;
    const reminderKey = `cash_declaration/user/${collectorId}/declaration/${collectorId}/${day}`;
    candidates.push({
      reminder: { reminderKey, reminderType: "cash_declaration", recipientUserId: collectorId, entityType: "collection_date", entityId: day, period: day },
      intent: { eventKey: `reminder/${reminderKey}`, transactionId: null, recipient: "collector", template: "operationalReminder", payload: { recipientId: collectorId, data: { event: "cash_declaration", reportingDate: day } } },
    });
  }
  return generate("cash_declaration", candidates);
}

/** Daily note to each active Bank Officer with review items assigned to them. */
async function pendingReviews(today) {
  const { rows } = await db.execute(sql`
    select u.id,
      (select count(*) from bank_transaction t where t.assigned_reviewer_id = u.id and t.status = 'pending_verification')
      + (select count(*) from loan l where l.assigned_reviewer_id = u.id and l.status = 'pending_review')
      + (select count(*) from reconciliation_batch b where b.assigned_reviewer_id = u.id and b.status in ('submitted', 'under_review')) as items
    from "user" u
    where u.role = 'bank_officer' and u.status = 'active'
    limit ${BATCH_LIMIT}`);
  return generate(
    "pending_reviews",
    rows
      .filter((r) => Number(r.items) > 0)
      .map((r) => {
        const reminderKey = `pending_reviews/user/${r.id}/officer/${r.id}/${today}`;
        return {
          reminder: { reminderKey, reminderType: "pending_reviews", recipientUserId: r.id, entityType: "review_queue", entityId: r.id, period: today },
          intent: { eventKey: `reminder/${reminderKey}`, transactionId: null, recipient: "staff", template: "operationalReminder", payload: { recipientId: r.id, data: { event: "pending_reviews", count: Number(r.items) } } },
        };
      }),
  );
}

/**
 * One reminder pass for the Africa/Accra business date of `now`. Enabled
 * categories come from the Administrator settings. Returns the number of
 * reminders generated per category.
 */
export async function runReminders(now = new Date()) {
  const settings = (await getSettings()).reminders;
  const today = accraToday(now);
  const keys = {
    upcomingInstallment: settings.upcomingInstallment ? await upcomingInstallments(today, settings.upcomingDaysAhead) : [],
    overdueInstallment: settings.overdueInstallment ? await overdueInstallments(today) : [],
    cashDeclaration: settings.cashDeclaration ? await cashDeclarations(today, settings.cashDeclarationLookbackDays) : [],
    pendingReviews: settings.pendingReviews ? await pendingReviews(today) : [],
  };
  const all = Object.values(keys).flat();
  // Delivery happens after the reminder transactions committed; failures stay queued for the retry worker.
  for (let i = 0; i < all.length; i += 25) await deliverIntents(all.slice(i, i + 25));
  return { date: today, generated: Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, v.length])) };
}

let timer = null;
let running = false;

/** Starts the opt-in reminder scheduler (REMINDERS_ENABLED=true; never under tests). Requires a running server. */
export function startReminderScheduler() {
  if (!config.workers.remindersEnabled || timer) return false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runReminders();
    } catch (error) {
      console.error(`[reminders] pass failed: ${error?.code ?? error?.name ?? "error"}`);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, config.workers.reminderIntervalMs);
  setTimeout(tick, 5_000).unref();
  return true;
}

export function stopReminderScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
