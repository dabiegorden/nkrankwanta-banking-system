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
  { id: "customers.read", label: "View customer records (Collectors: assigned customers only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "customers.manage", label: "Register, edit, change status (active / inactive / archived) and assign Collectors", roles: ["administrator"] },
  { id: "customers.delete", label: "Delete a customer record made in error (only without bank accounts; audit kept)", roles: ["administrator"] },
  { id: "customers.portal_link", label: "Link a Customer portal account to a customer record", roles: ["administrator"] },
  { id: "kyc.record", label: "Capture KYC details and upload Ghana Card and passport photograph", roles: ["bank_officer"] },
  { id: "kyc.documents.view", label: "View KYC documents (every view is audited)", roles: ["administrator", "bank_officer"] },
  { id: "kyc.review", label: "Verify or reject KYC captured by a Bank Officer; customer is emailed the outcome", roles: ["administrator"] },
  { id: "devices.own", label: "View and block own sign-in devices", roles: ROLES },
  { id: "admin.users.devices", label: "View and block another user's sign-in devices", roles: ["administrator"] },
  { id: "accounts.read", label: "View bank accounts (Collectors: assigned customers only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "accounts.manage", label: "Open, edit, suspend, close or delete (no transactions) bank accounts", roles: ["administrator"] },
  { id: "portal.suspend", label: "Suspend or reactivate a customer's portal sign-in", roles: ["administrator"] },
  { id: "customer.self", label: "View own linked customer record and accounts", roles: ["customer"] },
  { id: "collectors.read", label: "View Collectors with their field workload and submitted collection totals", roles: ["administrator", "bank_officer"] },
  { id: "collectors.profile", label: "Update a Collector's operational profile (operating area, notes)", roles: ["administrator"] },
  { id: "assignments.read", label: "View field assignments and visits (Collectors: their own only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "assignments.manage", label: "Create, edit, reassign and cancel field assignments", roles: ["administrator"] },
  { id: "assignments.work", label: "Start own assignments and record field visits", roles: ["collector"] },
  { id: "assignments.review", label: "Complete nonfinancial visits or return visits for follow-up (10-500 character notes)", roles: ["bank_officer"] },
  { id: "collections.submit", label: "Submit deposit collections as pending verification (no approval, no balance change)", roles: ["collector"] },
  { id: "collections.read", label: "View pending collections and acknowledgments (Collectors: their own only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "customer.collections", label: "View own submitted collections and their verification status", roles: ["customer"] },
]);
