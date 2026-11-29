/** Human-readable labels and badge tones for every domain status and type. */
import type { ReviewStanding } from "@/lib/banking-workflow"
import type {
  ApprovalAction,
  EscalationCategory,
  AccountStatus,
  AccountType,
  AssignmentPriority,
  AssignmentPurpose,
  AssignmentStatus,
  AuditResult,
  CollectionMethod,
  CustomerStatus,
  EntityType,
  EvidenceStatus,
  ExceptionSeverity,
  ExceptionStatus,
  ExceptionType,
  LoanStatus,
  NotificationCategory,
  ReconciliationStatus,
  TransactionStatus,
  TransactionType,
  UserStatus,
  VisitOutcome,
} from "@/src/types/banking.types"

/** Fictional service areas used for customers, collectors and field visits. */
export const SERVICE_AREAS = [
  "Central Market",
  "Zongo Quarters",
  "Station Road",
  "New Town",
  "Hospital Area",
  "Lorry Park",
  "Old Town",
  "Estate Junction",
  "Cocoa Shed Road",
  "School Lane",
] as const

export type Tone = "success" | "warning" | "danger" | "info" | "violet" | "neutral" | "primary"

export type LabelTone = { label: string; tone: Tone }

export const USER_STATUS: Record<UserStatus, LabelTone> = {
  active: { label: "Active", tone: "success" },
  suspended: { label: "Suspended", tone: "warning" },
  archived: { label: "Archived", tone: "neutral" },
}

export const CUSTOMER_STATUS: Record<CustomerStatus, LabelTone> = {
  active: { label: "Active", tone: "success" },
  pending_kyc: { label: "KYC pending", tone: "info" },
  suspended: { label: "Suspended", tone: "warning" },
}

export const ACCOUNT_STATUS: Record<AccountStatus, LabelTone> = {
  active: { label: "Active", tone: "success" },
  dormant: { label: "Dormant", tone: "neutral" },
  suspended: { label: "Suspended", tone: "warning" },
}

export const ACCOUNT_TYPE: Record<AccountType, string> = {
  savings: "Savings",
  current: "Current",
  susu: "Susu / Collection",
}

export const LOAN_STATUS: Record<LoanStatus, LabelTone> = {
  draft: { label: "Draft", tone: "neutral" },
  pending_review: { label: "Pending review", tone: "info" },
  approved: { label: "Approved", tone: "violet" },
  rejected: { label: "Rejected", tone: "danger" },
  disbursed: { label: "Disbursed", tone: "violet" },
  active: { label: "Active", tone: "success" },
  overdue: { label: "Overdue", tone: "warning" },
  completed: { label: "Completed", tone: "neutral" },
}

export const ASSIGNMENT_STATUS: Record<AssignmentStatus, LabelTone> = {
  assigned: { label: "Assigned", tone: "info" },
  in_progress: { label: "In progress", tone: "violet" },
  submitted: { label: "Submitted", tone: "primary" },
  completed: { label: "Completed", tone: "success" },
  overdue: { label: "Overdue", tone: "warning" },
  cancelled: { label: "Cancelled", tone: "neutral" },
}

export const ASSIGNMENT_PURPOSE: Record<AssignmentPurpose, string> = {
  deposit_collection: "Deposit collection",
  loan_repayment: "Loan repayment",
  kyc_follow_up: "KYC follow-up",
  account_follow_up: "Account follow-up",
}

export const ASSIGNMENT_PRIORITY: Record<AssignmentPriority, LabelTone> = {
  low: { label: "Low", tone: "neutral" },
  normal: { label: "Normal", tone: "info" },
  high: { label: "High", tone: "warning" },
  urgent: { label: "Urgent", tone: "danger" },
}

export const TRANSACTION_STATUS: Record<TransactionStatus, LabelTone> = {
  pending_verification: { label: "Pending verification", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  reversed: { label: "Reversed", tone: "neutral" },
}

export const TRANSACTION_TYPE: Record<TransactionType, string> = {
  field_collection: "Field collection",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  loan_repayment: "Loan repayment",
  loan_disbursement: "Loan disbursement",
  adjustment: "Adjustment",
  reversal: "Reversal",
}

export const COLLECTION_METHOD: Record<CollectionMethod, string> = {
  cash: "Cash",
  mobile_money: "Mobile money (reference only)",
}

export const VISIT_OUTCOME: Record<VisitOutcome, LabelTone> = {
  customer_visited: { label: "Customer visited", tone: "success" },
  collection_received: { label: "Collection received", tone: "primary" },
  customer_unavailable: { label: "Customer unavailable", tone: "warning" },
  follow_up_required: { label: "Follow-up required", tone: "info" },
  no_collection: { label: "No collection received", tone: "neutral" },
  unable_to_complete: { label: "Unable to complete visit", tone: "danger" },
}

export const EVIDENCE_STATUS: Record<EvidenceStatus, string> = {
  none: "No evidence recorded",
  notes_only: "Visit notes only",
  reference_recorded: "Fictional reference recorded",
}

export const APPROVAL_ACTION: Record<ApprovalAction, LabelTone> = {
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  escalated: { label: "Escalated", tone: "warning" },
  reviewer_assigned: { label: "Reviewer assigned", tone: "info" },
  correction_requested: { label: "Correction requested", tone: "primary" },
}

/** Exception categories a reviewing officer can choose when escalating. */
export const ESCALATION_CATEGORY: Record<EscalationCategory, string> = {
  duplicate_suspected: "Suspected duplicate",
  missing_data: "Missing or unclear evidence",
  validation_failure: "Invalid amount or failed validation",
  overdue_approval: "Overdue review",
}

export const RECONCILIATION_STATUS: Record<ReconciliationStatus, LabelTone> = {
  pending: { label: "Pending", tone: "info" },
  matched: { label: "Matched", tone: "success" },
  discrepancy: { label: "Discrepancy", tone: "danger" },
  under_review: { label: "Under review", tone: "warning" },
  resolved: { label: "Resolved", tone: "neutral" },
}

export const EXCEPTION_TYPE: Record<ExceptionType, string> = {
  duplicate_suspected: "Suspected duplicate",
  missing_data: "Missing data",
  reconciliation_discrepancy: "Reconciliation discrepancy",
  overdue_approval: "Overdue approval",
  overdue_assignment: "Overdue assignment",
  validation_failure: "Validation failure",
}

export const EXCEPTION_SEVERITY: Record<ExceptionSeverity, LabelTone> = {
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "info" },
  high: { label: "High", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
}

export const EXCEPTION_STATUS: Record<ExceptionStatus, LabelTone> = {
  open: { label: "Open", tone: "info" },
  investigating: { label: "Investigating", tone: "violet" },
  escalated: { label: "Escalated", tone: "warning" },
  resolved: { label: "Resolved", tone: "success" },
}

export const AUDIT_RESULT: Record<AuditResult, LabelTone> = {
  success: { label: "Success", tone: "success" },
  denied: { label: "Denied", tone: "danger" },
  failed: { label: "Failed", tone: "warning" },
}

export const ENTITY_TYPE: Record<EntityType, string> = {
  user: "User",
  customer: "Customer",
  account: "Account",
  loan: "Loan",
  assignment: "Field assignment",
  transaction: "Transaction",
  reconciliation: "Reconciliation",
  exception: "Exception",
  settings: "Settings",
  system: "System",
}

export const NOTIFICATION_CATEGORY: Record<NotificationCategory, string> = {
  transaction: "Transactions",
  loan: "Loans",
  customer: "Customers",
  assignment: "Assignments",
  reconciliation: "Reconciliation",
  exception: "Exceptions",
  system: "System",
}

/** Typed Object.entries for label maps, used to build filter options. */
export function optionsOf<K extends string>(map: Record<K, LabelTone | string>): { value: K; label: string }[] {
  return (Object.keys(map) as K[]).map((value) => {
    const entry = map[value]
    return { value, label: typeof entry === "string" ? entry : entry.label }
  })
}

/** How the signed-in reviewer stands towards a pending item. */
export const REVIEW_STANDING: Record<ReviewStanding, LabelTone> = {
  assigned_to_me: { label: "Assigned to you", tone: "primary" },
  unassigned: { label: "Unassigned", tone: "info" },
  assigned_to_other: { label: "Assigned to another officer", tone: "neutral" },
  own_submission: { label: "Your submission", tone: "warning" },
}
