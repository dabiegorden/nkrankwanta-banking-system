import { apiBlob, apiRequest } from "@/src/services/api-client"
import type { EmailDelivery } from "@/src/services/admin-users.service"

/**
 * Live customer and bank-account API (Phase 9A). The server scopes every
 * response to the signed-in role: Collectors receive minimal fields for
 * assigned customers only; Customers use the self-service endpoints.
 * Balances are aggregated from approved ledger postings (Phase 9C); pending
 * collections are reported separately and never change a balance.
 */

/** Customer records are never suspended; suspension applies to bank accounts and portal sign-in. */
export type LiveCustomerStatus = "pending_kyc" | "active" | "inactive" | "archived"
export type KycStatus = "not_submitted" | "submitted" | "verified" | "rejected"
export type IdType = "ghana_card" | "passport" | "voter_id" | "drivers_licence"
export type CustomerCategory = "individual" | "group" | "business"
export type LiveAccountType = "savings" | "current" | "susu"
export type LiveAccountStatus = "active" | "dormant" | "suspended" | "closed"
export type Delivery = EmailDelivery | "no_recipient" | "not_sent" | "disabled" | "invalid_recipient"

export interface LedgerInfo {
  ledgerConnected: true
  balancePesewas: number
  pendingPesewas: number
}

export interface CustomerRecord {
  id: string
  reference: string
  fullName: string
  phone: string
  address: string
  area: string
  status: LiveCustomerStatus
  accountCount: number
  // Staff-only fields (absent for Collectors).
  dateOfBirth?: string | null
  gender?: "female" | "male" | null
  email?: string | null
  occupation?: string | null
  category?: CustomerCategory
  kycStatus?: KycStatus
  assignedCollectorId?: string | null
  assignedCollectorName?: string | null
  portalUserId?: string | null
  portalLinkedAt?: string | null
  createdAt?: string
}

export interface KycRecord {
  status: KycStatus
  idType: IdType | null
  idReferenceMasked: string | null
  checklist: { idDocumentRecorded: boolean; addressConfirmed: boolean; photoOnFile: boolean; nextOfKinRecorded: boolean }
  submittedBy: string | null
  submittedByName: string | null
  submittedAt: string | null
  reviewedBy: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewNotes: string | null
}

export interface AccountRecord extends Partial<LedgerInfo> {
  id: string
  accountNumber: string
  customerId: string
  customerReference: string
  customerName: string
  type: LiveAccountType
  status: LiveAccountStatus
  customerStatus?: LiveCustomerStatus
  nickname?: string | null
  currency?: "GHS"
  openedOn?: string
  createdByName?: string | null
}

export interface PortalUserSummary {
  id: string
  name: string
  username: string | null
  email?: string
  status: string
  onboardingComplete: boolean
}

export interface BankingEvent {
  id: string
  action: string
  result: string
  actorName: string | null
  actorRole: string
  metadata: Record<string, unknown>
  createdAt: string
}

export type DocumentKind = "id_front" | "id_back" | "passport_photo"

export interface KycDocument {
  id: string
  kind: DocumentKind
  contentType: string
  bytes: number
  width: number | null
  height: number | null
  uploadedAt: string
  uploadedByName: string | null
}

export interface CustomerDetails {
  customer: CustomerRecord
  accounts: AccountRecord[]
  kyc?: KycRecord
  documents?: KycDocument[]
  portalUser?: PortalUserSummary | null
  events?: BankingEvent[]
}

export type Notifications = { email: Delivery; sms: Delivery }

export interface CustomerInput {
  fullName: string
  phone: string
  email?: string | null
  address: string
  area: string
  occupation?: string | null
  dateOfBirth?: string | null
  gender?: "female" | "male" | null
  category: CustomerCategory
}

export interface OwnCustomer {
  id: string
  reference: string
  fullName: string
  email: string | null
  phone: string
  address: string
  area: string
  occupation: string | null
  category: CustomerCategory
  status: LiveCustomerStatus
  kycStatus: KycStatus | null
  registeredAt: string
}

export type OwnAccount = Required<Pick<AccountRecord, "id" | "accountNumber" | "type" | "status" | "currency" | "openedOn">> & LedgerInfo & { nickname: string | null }

const enc = encodeURIComponent

export const customerAccountsService = {
  listCustomers: (query: { page: number; pageSize: number; search?: string; status?: string; kycStatus?: string; collectorId?: string; sort?: string }) =>
    apiRequest<{ customers: CustomerRecord[]; total: number; page: number; pageSize: number; counts: Record<string, number> }>("/customers", { query }),
  getCustomer: (id: string) => apiRequest<CustomerDetails>(`/customers/${enc(id)}`),
  createCustomer: (input: CustomerInput & { requestKey: string }) =>
    apiRequest<{ customer: CustomerRecord; duplicate: boolean; notifications: Notifications }>("/customers", { method: "POST", body: input }),
  updateCustomer: (id: string, input: Partial<CustomerInput>) =>
    apiRequest<{ customer: CustomerRecord }>(`/customers/${enc(id)}`, { method: "PATCH", body: input }),
  setCustomerStatus: (id: string, status: LiveCustomerStatus, reason: string) =>
    apiRequest<{ customer: CustomerRecord; notifications: Notifications }>(`/customers/${enc(id)}/status`, { method: "PATCH", body: { status, reason } }),
  /** Permanently deletes a record made in error (refused when bank accounts exist). */
  deleteCustomer: (id: string, reason: string) => apiRequest<{ deleted: true }>(`/customers/${enc(id)}`, { method: "DELETE", body: { reason } }),
  assignCollector: (id: string, collectorId: string | null) =>
    apiRequest<{ customer: CustomerRecord }>(`/customers/${enc(id)}/collector`, { method: "PATCH", body: { collectorId } }),
  portalCandidates: (search?: string) => apiRequest<{ users: PortalUserSummary[] }>("/customers/portal-candidates", { query: { search } }),
  linkPortal: (id: string, target: { userId: string } | { provision: { username: string } }) =>
    apiRequest<{ customer: CustomerRecord; portalUser: PortalUserSummary; onboardingEmail?: EmailDelivery }>(`/customers/${enc(id)}/portal-link`, {
      method: "POST",
      body: { ...target, confirm: true },
    }),
  submitKyc: (id: string, input: { idType: IdType; idReference: string } & KycRecord["checklist"]) =>
    apiRequest<{ kyc: KycRecord }>(`/customers/${enc(id)}/kyc`, { method: "PATCH", body: input }),
  reviewKyc: (id: string, decision: "verified" | "rejected", notes: string) =>
    apiRequest<{ kyc: KycRecord }>(`/customers/${enc(id)}/kyc/review`, { method: "POST", body: { decision, notes } }),
  uploadDocument: (id: string, kind: DocumentKind, file: Blob) =>
    apiRequest<{ document: KycDocument }>(`/customers/${enc(id)}/kyc/documents/${kind}`, { method: "POST", file }),
  documentImage: (id: string, documentId: string) => apiBlob(`/customers/${enc(id)}/kyc/documents/${enc(documentId)}/content`),

  listAccounts: (query: { page: number; pageSize: number; search?: string; type?: string; status?: string; sort?: string }) =>
    apiRequest<{ accounts: AccountRecord[]; total: number; page: number; pageSize: number; counts: Record<string, number> }>("/accounts", { query }),
  openAccount: (input: { customerId: string; type: LiveAccountType; nickname?: string; requestKey: string }) =>
    apiRequest<{ account: AccountRecord; duplicate: boolean; notifications: Notifications }>("/accounts", { method: "POST", body: input }),
  updateAccount: (id: string, nickname: string) => apiRequest<{ account: AccountRecord }>(`/accounts/${enc(id)}`, { method: "PATCH", body: { nickname } }),
  /** Permanently deletes an account opened in error (no transactions). */
  deleteAccount: (id: string, reason: string) => apiRequest<{ deleted: true }>(`/accounts/${enc(id)}`, { method: "DELETE", body: { reason } }),
  setAccountStatus: (id: string, status: LiveAccountStatus, reason: string) =>
    apiRequest<{ account: AccountRecord; notifications: Notifications }>(`/accounts/${enc(id)}/status`, { method: "PATCH", body: { status, reason } }),

  me: () => apiRequest<{ linked: boolean; customer: OwnCustomer | null }>("/customer/me"),
  myAccounts: () => apiRequest<{ accounts: OwnAccount[] }>("/customer/accounts"),
}

export const CUSTOMER_STATUS_LABELS: Record<LiveCustomerStatus, { label: string; tone: "success" | "info" | "warning" | "neutral" | "danger" }> = {
  pending_kyc: { label: "KYC pending", tone: "info" },
  active: { label: "Active", tone: "success" },
  inactive: { label: "Inactive", tone: "neutral" },
  archived: { label: "Archived", tone: "neutral" },
}

export const KYC_STATUS_LABELS: Record<KycStatus, { label: string; tone: "success" | "info" | "warning" | "neutral" | "danger" }> = {
  not_submitted: { label: "Not submitted", tone: "neutral" },
  submitted: { label: "Awaiting review", tone: "info" },
  verified: { label: "Verified", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
}

export const ACCOUNT_STATUS_LABELS: Record<LiveAccountStatus, { label: string; tone: "success" | "info" | "warning" | "neutral" | "danger" }> = {
  active: { label: "Active", tone: "success" },
  dormant: { label: "Dormant", tone: "neutral" },
  suspended: { label: "Suspended", tone: "warning" },
  closed: { label: "Closed", tone: "neutral" },
}

export const ACCOUNT_TYPE_LABELS: Record<LiveAccountType, string> = { savings: "Savings", current: "Current", susu: "Susu / Collection" }

export const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  id_front: "Ghana Card (front)",
  id_back: "Ghana Card (back)",
  passport_photo: "Passport photograph",
}

export const ID_TYPE_LABELS: Record<IdType, string> = {
  ghana_card: "Ghana Card",
  passport: "Passport",
  voter_id: "Voter ID",
  drivers_licence: "Driver's licence",
}

/** Truthful, user-facing summary of a notification outcome. */
export function describeNotice(n: Notifications): string {
  const email: Record<string, string> = {
    sent: "Email accepted by the provider.",
    captured: "Email captured by the test transport (not delivered).",
    duplicate: "No duplicate email was sent.",
    failed: "The email notice could not be sent.",
    no_recipient: "No email address on record; no email sent.",
  }
  return email[n.email] ?? "No email sent."
}
