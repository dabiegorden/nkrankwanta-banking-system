import { apiDownload, apiRequest } from "@/src/services/api-client"
import type { UserRole } from "@/src/types/auth.types"

/**
 * Persistent in-app notifications, delivery management, unified audit logs and
 * enforced settings (Phase 9F). Each user sees only their own inbox; delivery,
 * audit and settings endpoints are Administrator-only on the server.
 */

export type InboxCategory = "customer" | "account" | "field" | "transaction" | "loan" | "reconciliation" | "exception" | "reminder"
export type InboxEntityType = "customer" | "account" | "loan" | "assignment" | "transaction" | "reconciliation" | "exception" | "user"

export interface InboxNotification {
  id: string
  category: InboxCategory
  priority: "low" | "normal" | "high"
  title: string
  message: string
  entityType: InboxEntityType | null
  entityId: string | null
  createdAt: string
  readAt: string | null
}

export const INBOX_CATEGORY: Record<InboxCategory, string> = {
  customer: "Customers",
  account: "Accounts",
  field: "Field work",
  transaction: "Transactions",
  loan: "Loans",
  reconciliation: "Reconciliation",
  exception: "Exceptions",
  reminder: "Reminders",
}

export type DeliveryStatus = "pending" | "processing" | "accepted" | "retry_scheduled" | "failed" | "unknown" | "skipped"

export interface NotificationDelivery {
  id: string
  eventKey: string
  channel: "email" | "sms"
  recipientRef: string | null
  recipientType: string
  template: string
  status: DeliveryStatus
  attempts: number
  maxAttempts: number
  nextAttemptAt: string | null
  lastAttemptAt: string | null
  failureCategory: string | null
  createdAt: string
  retryable: boolean
}

export interface AuditEvent {
  id: string
  category: "authentication" | "banking"
  occurredAt: string
  actorId: string | null
  actorName: string | null
  actorRole: UserRole | null
  action: string
  entityType: string
  entityId: string | null
  result: string
  correlationId: string | null
  ipAddress: string | null
  metadata: Record<string, unknown>
}

export type AuditQuery = {
  category?: "authentication" | "banking"
  from?: string
  to?: string
  role?: string
  action?: string
  result?: string
  reference?: string
  page: number
  pageSize: number
}

export interface SystemSettings {
  reports: { defaultPeriodDays: number }
  delivery: { bankingEmail: boolean; bankingSms: boolean }
  reminders: {
    upcomingInstallment: boolean
    upcomingDaysAhead: number
    overdueInstallment: boolean
    cashDeclaration: boolean
    cashDeclarationLookbackDays: number
    pendingReviews: boolean
  }
}

export interface SettingsResponse {
  settings: SystemSettings
  environment: { smsProviderEnabled: boolean; deliveryWorkerEnabled: boolean; remindersWorkerEnabled: boolean; maxDeliveryAttempts: number; timeZone: string }
}

type Query = Record<string, string | number | undefined>
export type SettingsPatch = { [K in keyof SystemSettings]?: Partial<SystemSettings[K]> }

/** Role-scoped sidebar counts from GET /navigation/summary. Keys absent for a role are not counted for it. */
export interface NavigationSummary {
  generatedAt: string
  unreadNotifications: number
  pendingVerifications?: number
  pendingLoans?: number
  awaitingReconciliation?: number
  openExceptions?: number
  openAssignments?: number
  pendingCollections?: number
}
export type NavigationCount = Exclude<keyof NavigationSummary, "generatedAt">

export const notificationsService = {
  navigationSummary: () => apiRequest<NavigationSummary>("/navigation/summary"),
  inbox: (query: { page: number; pageSize: number; category?: string; state?: "unread" | "read" }) =>
    apiRequest<{ notifications: InboxNotification[]; total: number; unread: number; page: number; pageSize: number; generatedAt: string }>("/notifications", { query }),
  unreadCount: () => apiRequest<{ unread: number }>("/notifications/unread-count"),
  markRead: (id: string) => apiRequest<{ notification: InboxNotification; unread: number }>(`/notifications/${id}/read`, { method: "PATCH" }),
  markAllRead: () => apiRequest<{ updated: number; unread: number }>("/notifications/read-all", { method: "POST" }),

  deliveries: (query: Query) =>
    apiRequest<{ deliveries: NotificationDelivery[]; total: number; page: number; pageSize: number; counts: Record<string, number> }>("/admin/notification-deliveries", { query }),
  retryDelivery: (id: string) => apiRequest<{ delivery: NotificationDelivery }>(`/admin/notification-deliveries/${id}/retry`, { method: "POST" }),

  auditEvents: (query: AuditQuery) => apiRequest<{ events: AuditEvent[]; hasMore: boolean; page: number; pageSize: number; generatedAt: string }>("/admin/audit-events", { query }),
  exportAudit: (query: Omit<AuditQuery, "page" | "pageSize">) => apiDownload("/admin/audit-events", { ...query, format: "csv" }, "nkb-audit.csv"),

  settings: () => apiRequest<SettingsResponse>("/admin/settings"),
  updateSettings: (patch: SettingsPatch) => apiRequest<SettingsResponse>("/admin/settings", { method: "PATCH", body: patch }),
}
