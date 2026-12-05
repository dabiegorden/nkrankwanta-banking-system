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
  { id: "collections.submit", label: "Submit deposit collections and loan repayments as pending verification (no approval, no balance change)", roles: ["collector"] },
  { id: "collections.read", label: "View pending collections and acknowledgments (Collectors: their own only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "customer.collections", label: "View own submitted collections and their verification status", roles: ["customer"] },
  { id: "transactions.read", label: "View transactions, review history and ledger journals (Collectors: own collections only)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "transactions.assign_reviewer", label: "Assign or reassign an eligible Bank Officer to a pending review", roles: ["administrator"] },
  { id: "transactions.verify", label: "Claim, approve or reject pending transactions (never own submissions; recent sign-in required)", roles: ["bank_officer"] },
  { id: "transactions.reversal_request", label: "Request a full reversal of an approved collection (needs independent Bank Officer approval)", roles: ["administrator"] },
  { id: "collections.correct", label: "Submit one corrected collection when a Bank Officer requested a correction", roles: ["collector"] },
  { id: "receipts.read", label: "View and print final receipts (Collectors: own collections; Customers: own)", roles: ["administrator", "bank_officer", "collector", "customer"] },
  { id: "statements.read", label: "Generate ledger-based account statements (Customers: own accounts)", roles: ["administrator", "bank_officer", "customer"] },
  { id: "customer.verify", label: "Verify own transaction references (read-only)", roles: ["customer"] },
  { id: "loans.read", label: "View loan applications, schedules, repayments and portfolio figures", roles: ["administrator", "bank_officer"] },
  { id: "loans.manage", label: "Record, edit (drafts only) and submit loan applications; assign a reviewing Bank Officer", roles: ["administrator"] },
  { id: "loans.review", label: "Claim, approve, reject or return loan applications (never own records; approval moves no money)", roles: ["bank_officer"] },
  { id: "loans.disbursement_request", label: "Request a loan disbursement (needs independent Bank Officer verification)", roles: ["administrator", "bank_officer"] },
  { id: "loans.repayable", label: "See minimal active-loan details for allocated customers to record repayments", roles: ["collector"] },
  { id: "customer.loans", label: "View own loans, schedules, approved repayments and receipts", roles: ["customer"] },
  { id: "reconciliation.declare", label: "Declare own daily cash collections for reconciliation (server-calculated totals; no approval power)", roles: ["collector"] },
  { id: "reconciliation.read", label: "View cash declarations and reconciliation outcomes (Collectors: own only, without internal notes)", roles: ["administrator", "bank_officer", "collector"] },
  { id: "reconciliation.assign", label: "Assign an eligible Bank Officer to reconcile a declaration", roles: ["administrator"] },
  { id: "reconciliation.review", label: "Count cash, match, flag, resolve (supported explanation only) or escalate declarations; never own; recent sign-in", roles: ["bank_officer"] },
  { id: "exceptions.manage", label: "Report, assign, annotate and escalate operational exceptions", roles: ["administrator", "bank_officer"] },
  { id: "exceptions.resolve", label: "Resolve an assigned exception once its underlying issue is settled (recent sign-in)", roles: ["bank_officer"] },
  { id: "exceptions.clarify", label: "Answer clarification requests on own cash declarations", roles: ["collector"] },
  { id: "reports.institution", label: "Run institution-wide reports (transactions, customers, accounts, loans, collectors, reconciliation, exceptions) and export CSV", roles: ["administrator", "bank_officer"] },
  { id: "reports.own", label: "Run own collection and cash reconciliation reports and export CSV", roles: ["collector"] },
  { id: "notifications.own", label: "Read and mark own in-app notifications", roles: ROLES },
  { id: "notifications.deliveries", label: "Review email and SMS delivery records and retry eligible failures (recent sign-in)", roles: ["administrator"] },
  { id: "audit.read", label: "Review and export authentication and banking audit logs (read-only)", roles: ["administrator"] },
  { id: "settings.manage", label: "Change enforced report, delivery and reminder settings (recent sign-in)", roles: ["administrator"] },
]);
