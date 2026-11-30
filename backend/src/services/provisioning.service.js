import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ROLES } from "../libs/access.js";
import { auth } from "../libs/auth.js";
import { recordAuthEvent } from "./audit.service.js";
import { normalizeGhanaPhone } from "./sms.service.js";

/**
 * Server-only account provisioning. Public sign-up is disabled, so this is the
 * only way accounts are created. Passwords are hashed by Better Auth's own
 * password hasher and stored in a standard "credential" account record.
 * New accounts start with an unverified email/phone and no 2FA, so the first
 * sign-in must complete email verification and authenticator enrollment.
 */
export const provisionSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().trim().toLowerCase(),
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.]{3,30}$/, "3-30 letters, numbers, underscores or dots"),
  password: z.string().min(12, "must be at least 12 characters").max(128),
  role: z.enum(ROLES),
  phoneNumber: z
    .string()
    .trim()
    .optional()
    .transform((value, ctx) => {
      if (!value) return undefined;
      const normalized = normalizeGhanaPhone(value);
      if (!normalized) ctx.addIssue({ code: "custom", message: "must be a valid Ghanaian mobile number" });
      return normalized ?? undefined;
    }),
});

const fieldErrors = (error) => Object.fromEntries(error.issues.map((issue) => [issue.path.join("."), issue.message]));

const isUniqueViolation = (error) => error?.code === "23505" || error?.cause?.code === "23505";

/**
 * Creates one account. Returns { status: "created", userId } or a refusal.
 * `actorUserId` attributes the audit event to the provisioning Administrator.
 */
export async function createProvisionedUser(input, { actorUserId, headers } = {}) {
  const parsed = provisionSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid", fields: fieldErrors(parsed.error) };
  const data = parsed.data;
  const ctx = await auth.$context;

  if (await ctx.internalAdapter.findUserByEmail(data.email)) return { status: "conflict", reason: "email_in_use" };
  const usernameOwner = await ctx.adapter.findOne({ model: "user", where: [{ field: "username", value: data.username.toLowerCase() }] });
  if (usernameOwner) return { status: "conflict", reason: "username_in_use" };

  const passwordHash = await ctx.password.hash(data.password);
  let user;
  try {
    user = await ctx.internalAdapter.createUser({
      name: data.name,
      email: data.email,
      emailVerified: false,
      username: data.username.toLowerCase(),
      displayUsername: data.username,
      role: data.role,
      status: "active",
      phoneNumber: data.phoneNumber ?? null,
      phoneNumberVerified: false,
    });
  } catch (error) {
    // A concurrent request claimed the email or username first.
    if (isUniqueViolation(error)) return { status: "conflict", reason: "email_or_username_in_use" };
    throw error;
  }

  try {
    await ctx.internalAdapter.createAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: passwordHash });
  } catch (error) {
    await ctx.internalAdapter.deleteUser(user.id).catch(() => {});
    throw error;
  }

  await recordAuthEvent({
    event: "account.provisioned",
    outcome: "success",
    actorUserId: actorUserId ?? user.id,
    headers,
    metadata: { role: data.role, targetUserId: user.id },
  });
  return { status: "created", userId: user.id };
}

const initialAdminFromEnv = () => ({
  name: process.env.INITIAL_ADMIN_NAME,
  email: process.env.INITIAL_ADMIN_EMAIL,
  username: process.env.INITIAL_ADMIN_USERNAME,
  password: process.env.INITIAL_ADMIN_PASSWORD,
  phoneNumber: process.env.INITIAL_ADMIN_PHONE || undefined,
  role: "administrator",
});

/**
 * Idempotent bootstrap of the first Administrator. Never overwrites a
 * password, never promotes an existing account, and refuses when a different
 * Administrator already exists.
 */
export async function provisionInitialAdministrator(input = initialAdminFromEnv()) {
  const missing = Object.entries({
    INITIAL_ADMIN_NAME: input.name,
    INITIAL_ADMIN_EMAIL: input.email,
    INITIAL_ADMIN_USERNAME: input.username,
    INITIAL_ADMIN_PASSWORD: input.password,
  })
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length) return { status: "missing_configuration", missing };

  const parsed = provisionSchema.safeParse({ ...input, role: "administrator" });
  if (!parsed.success) return { status: "invalid", fields: fieldErrors(parsed.error) };
  const { email, username } = parsed.data;
  const ctx = await auth.$context;

  const byEmail = (await ctx.internalAdapter.findUserByEmail(email))?.user;
  const byUsername = await ctx.adapter.findOne({ model: "user", where: [{ field: "username", value: username.toLowerCase() }] });

  if (byEmail || byUsername) {
    const sameAccount = byEmail && byUsername && byEmail.id === byUsername.id;
    if (sameAccount && byEmail.role === "administrator") return { status: "already_provisioned", userId: byEmail.id };
    await recordAuthEvent({ event: "admin.bootstrap", outcome: "denied", metadata: { reason: "identity_in_use" } });
    return { status: "conflict", reason: "email_or_username_belongs_to_another_account" };
  }

  const existingAdmins = await ctx.adapter.findMany({ model: "user", where: [{ field: "role", value: "administrator" }], limit: 1 });
  if (existingAdmins.length) {
    await recordAuthEvent({ event: "admin.bootstrap", outcome: "denied", metadata: { reason: "administrator_exists" } });
    return { status: "administrator_exists" };
  }

  const result = await createProvisionedUser({ ...input, role: "administrator" });
  if (result.status === "created") {
    await recordAuthEvent({ event: "admin.bootstrap", outcome: "success", actorUserId: result.userId });
  }
  return result;
}

// `npm run seed:admin` — explicit, server-only invocation.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { closeDatabase } = await import("../config/db.js");
  let exitCode = 0;
  try {
    const result = await provisionInitialAdministrator();
    console.log(`[seed:admin] ${JSON.stringify(result)}`);
    if (!["created", "already_provisioned"].includes(result.status)) exitCode = 1;
    if (result.status === "created") {
      console.log("[seed:admin] Administrator created. Remove or rotate INITIAL_ADMIN_PASSWORD in src/.env now.");
      console.log("[seed:admin] First sign-in requires email verification and authenticator (TOTP) enrollment.");
    }
  } catch (error) {
    console.error(`[seed:admin] Failed: ${error?.code ?? error?.name ?? "error"}`);
    exitCode = 1;
  } finally {
    await closeDatabase().catch(() => {});
  }
  process.exit(exitCode);
}
