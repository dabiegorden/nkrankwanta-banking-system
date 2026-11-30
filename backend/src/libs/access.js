/** Single authoritative role and account-status model (matches the frontend role ids). */
export const ROLES = Object.freeze(["administrator", "bank_officer", "collector", "customer"]);

export const ACCOUNT_STATUSES = Object.freeze(["active", "inactive", "suspended", "archived"]);

/**
 * Roles an Administrator may provision through the API. Additional
 * Administrators are only created through the explicit server-side bootstrap.
 */
export const PROVISIONABLE_ROLES = Object.freeze(["bank_officer", "collector", "customer"]);

export const ROLE_LABELS = Object.freeze({
  administrator: "Administrator",
  bank_officer: "Bank Officer",
  collector: "Collector",
  customer: "Customer",
});

/**
 * Permissions the server enforces today (Phase 8B). Banking permissions are
 * added here as their APIs are implemented; the Roles page renders this list
 * read-only so it never shows controls without server enforcement.
 */
export const ENFORCED_PERMISSIONS = Object.freeze([
  { id: "auth.sign_in", label: "Sign in with password and mandatory authenticator", roles: ROLES },
  { id: "profile.read", label: "View own profile and security status", roles: ROLES },
  { id: "security.change_password", label: "Change own password", roles: ROLES },
  { id: "security.sessions", label: "View and revoke own sessions", roles: ROLES },
  { id: "admin.users.read", label: "List and view portal user accounts", roles: ["administrator"] },
  { id: "admin.users.provision", label: "Provision Bank Officer, Collector and Customer accounts", roles: ["administrator"] },
  { id: "admin.users.update", label: "Update user name and phone number", roles: ["administrator"] },
  { id: "admin.users.status", label: "Activate, deactivate, suspend or archive accounts", roles: ["administrator"] },
  { id: "admin.users.sessions", label: "Revoke another user's sessions", roles: ["administrator"] },
  { id: "admin.security_events.read", label: "Review authentication security events", roles: ["administrator"] },
]);
