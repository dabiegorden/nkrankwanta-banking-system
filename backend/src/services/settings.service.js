import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config/env.js";
import { db } from "../config/db.js";
import { systemSetting } from "../models/banking.schema.js";
import { recordBankingEvent } from "./banking-audit.service.js";

/**
 * Phase 9F Administrator settings. Only settings with server enforcement
 * exist here; infrastructure, credentials, 2FA, audit logging and database
 * constraints are never runtime-configurable. Runtime switches can only
 * restrict delivery further: SMS still needs SMS_ENABLED and a verified phone.
 */
export const SETTING_DEFAULTS = Object.freeze({
  reports: { defaultPeriodDays: 30 },
  delivery: { bankingEmail: true, bankingSms: true },
  reminders: {
    upcomingInstallment: true,
    upcomingDaysAhead: 3,
    overdueInstallment: true,
    cashDeclaration: true,
    cashDeclarationLookbackDays: 7,
    pendingReviews: true,
  },
});

const schemas = {
  reports: z.object({ defaultPeriodDays: z.number().int().min(1).max(366) }).strict(),
  delivery: z.object({ bankingEmail: z.boolean(), bankingSms: z.boolean() }).strict(),
  reminders: z
    .object({
      upcomingInstallment: z.boolean(),
      upcomingDaysAhead: z.number().int().min(1).max(14),
      overdueInstallment: z.boolean(),
      cashDeclaration: z.boolean(),
      cashDeclarationLookbackDays: z.number().int().min(1).max(14),
      pendingReviews: z.boolean(),
    })
    .strict(),
};

export const updateSettingsSchema = z
  .object({ reports: schemas.reports.partial().optional(), delivery: schemas.delivery.partial().optional(), reminders: schemas.reminders.partial().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one setting group.");

/** Effective settings: stored values merged over defaults (unknown stored keys are ignored). */
export async function getSettings(executor = db) {
  const rows = await executor.select().from(systemSetting).where(inArray(systemSetting.key, Object.keys(SETTING_DEFAULTS)));
  const result = {};
  for (const [key, defaults] of Object.entries(SETTING_DEFAULTS)) {
    const stored = rows.find((r) => r.key === key)?.value ?? {};
    const merged = { ...defaults, ...Object.fromEntries(Object.entries(stored).filter(([k]) => k in defaults)) };
    result[key] = schemas[key].safeParse(merged).success ? merged : { ...defaults };
  }
  return result;
}

/** Read-only server facts shown beside the settings (no secrets or credentials). */
export const settingsEnvironment = () => ({
  smsProviderEnabled: config.sms.transport !== "disabled",
  deliveryWorkerEnabled: config.workers.notificationsEnabled,
  remindersWorkerEnabled: config.workers.remindersEnabled,
  maxDeliveryAttempts: config.workers.maxAttempts,
  timeZone: "Africa/Accra",
});

export async function readSettings() {
  return { settings: await getSettings(), environment: settingsEnvironment() };
}

export async function updateSettings(input, context) {
  const { actor } = context;
  await db.transaction(async (tx) => {
    const current = await getSettings(tx);
    for (const [key, patch] of Object.entries(input)) {
      if (!patch) continue;
      const next = schemas[key].parse({ ...current[key], ...patch });
      await tx
        .insert(systemSetting)
        .values({ key, value: next, updatedBy: actor.id })
        .onConflictDoUpdate({ target: systemSetting.key, set: { value: next, updatedBy: actor.id, updatedAt: sql`now()` } });
      await recordBankingEvent(tx, { actor, correlationId: context.requestId, action: "settings.update", entityType: "system_setting", entityId: key, metadata: { before: current[key], after: next } });
    }
  });
  return readSettings();
}
