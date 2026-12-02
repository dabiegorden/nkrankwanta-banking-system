/**
 * Central banking state model for customers, KYC and bank accounts (Phase 9A).
 * Database CHECK constraints mirror these values (src/models/banking.schema.js).
 *
 * Suspension applies to accounts, never to the customer record itself:
 * - bank accounts can be suspended (ACCOUNT_STATUSES), and
 * - the customer's portal sign-in account can be suspended (user status).
 * The customer record is only pending KYC, active, inactive or archived.
 * An inactive or archived customer cannot open or reactivate bank accounts.
 *
 * Records created in error can be deleted permanently (customers without bank
 * accounts, accounts without transactions); the audit trail is always kept.
 */
export const CUSTOMER_STATUSES = Object.freeze(["pending_kyc", "active", "inactive", "archived"]);
export const CUSTOMER_CATEGORIES = Object.freeze(["individual", "group", "business"]);
export const GENDERS = Object.freeze(["female", "male"]);
export const KYC_STATUSES = Object.freeze(["not_submitted", "submitted", "verified", "rejected"]);
export const ID_TYPES = Object.freeze(["ghana_card", "passport", "voter_id", "drivers_licence"]);
export const ACCOUNT_TYPES = Object.freeze(["savings", "current", "susu"]);
export const ACCOUNT_STATUSES = Object.freeze(["active", "dormant", "suspended", "closed"]);

/** Allowed customer transitions. "active" additionally requires verified KYC. Archived is terminal. */
export const CUSTOMER_TRANSITIONS = Object.freeze({
  pending_kyc: ["active", "inactive", "archived"],
  active: ["inactive", "archived"],
  inactive: ["active", "archived"],
  archived: [],
});

/** Allowed account transitions. "active" additionally requires an active customer. Closed is terminal. */
export const ACCOUNT_TRANSITIONS = Object.freeze({
  active: ["dormant", "suspended", "closed"],
  dormant: ["active", "suspended", "closed"],
  suspended: ["active", "dormant", "closed"],
  closed: [],
});

/** Staff roles that may read customer and account records (collectors are further scoped). */
export const STAFF_READERS = Object.freeze(["administrator", "bank_officer", "collector"]);

/** Masks an identification reference or account number, keeping the last characters. */
export const maskTail = (value, keep = 4) => (value ? `${"•".repeat(Math.max(3, value.length - keep))}${value.slice(-keep)}` : null);

export const pgErrorCode = (error) => error?.code ?? error?.cause?.code;
