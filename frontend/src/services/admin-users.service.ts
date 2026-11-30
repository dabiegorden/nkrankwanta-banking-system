import { apiRequest } from "@/src/services/api-client"
import type { AccountStatus, UserRole } from "@/src/types/auth.types"

/**
 * Live Administrator API for portal (authentication) accounts. These are
 * identities only — not bank customer, officer or collector domain records.
 */

export type ProvisionableRole = Exclude<UserRole, "administrator">

export interface PortalUser {
  id: string
  name: string
  email: string
  username: string | null
  role: UserRole
  status: AccountStatus
  emailVerified: boolean
  twoFactorEnabled: boolean
  phoneNumber: string | null
  phoneNumberVerified: boolean
  onboardingComplete: boolean
  createdAt: string
  updatedAt: string
}

export interface SecurityEvent {
  id: string
  event: string
  outcome: string
  actorUserId: string | null
  actorName: string | null
  actorRole: string | null
  requestId: string | null
  ipAddress: string | null
  metadata: Record<string, unknown>
  createdAt: string
}

export type EmailDelivery = "sent" | "captured" | "duplicate" | "failed"

export interface UserListQuery {
  page: number
  pageSize: number
  search?: string
  role?: UserRole
  status?: AccountStatus
}

export const adminUsersService = {
  list: (query: UserListQuery) =>
    apiRequest<{ users: PortalUser[]; total: number; page: number; pageSize: number }>("/admin/users", {
      query: { ...query },
    }),

  get: (id: string) =>
    apiRequest<{ user: PortalUser; activeSessions: number; recentEvents: SecurityEvent[] }>(`/admin/users/${encodeURIComponent(id)}`),

  provision: (input: { name: string; email: string; username: string; role: ProvisionableRole; phoneNumber?: string }) =>
    apiRequest<{ user: PortalUser; onboardingEmail: EmailDelivery }>("/admin/users", { method: "POST", body: input }),

  update: (id: string, input: { name?: string; phoneNumber?: string | null }) =>
    apiRequest<{ user: PortalUser }>(`/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),

  setStatus: (id: string, status: AccountStatus, reason: string) =>
    apiRequest<{ user: PortalUser; revokedSessions: number }>(`/admin/users/${encodeURIComponent(id)}/status`, {
      method: "POST",
      body: { status, reason },
    }),

  revokeSessions: (id: string) =>
    apiRequest<{ revokedSessions: number }>(`/admin/users/${encodeURIComponent(id)}/revoke-sessions`, { method: "POST" }),

  resendOnboarding: (id: string) =>
    apiRequest<{ onboardingEmail: EmailDelivery }>(`/admin/users/${encodeURIComponent(id)}/resend-onboarding`, { method: "POST" }),

  securityEvents: (query: { limit: number; offset: number; outcome?: string; category?: string; actorUserId?: string }) =>
    apiRequest<{ events: SecurityEvent[]; hasMore: boolean }>("/admin/security-events", { query: { ...query } }),

  permissions: () =>
    apiRequest<{ roles: Record<UserRole, string>; permissions: Array<{ id: string; label: string; roles: UserRole[] }> }>(
      "/admin/permissions"
    ),
}

/** Truthful, user-facing description of an onboarding email outcome. */
export function describeDelivery(delivery: EmailDelivery): { ok: boolean; message: string } {
  switch (delivery) {
    case "sent":
      return { ok: true, message: "The onboarding email was accepted by the email provider." }
    case "captured":
      return { ok: true, message: "The onboarding email was captured by the test mail transport (not delivered)." }
    case "duplicate":
      return { ok: true, message: "An onboarding email was already sent in the last 10 minutes; no duplicate was sent." }
    case "failed":
      return { ok: false, message: "The account exists, but the onboarding email could not be sent. Try “Resend onboarding” later." }
  }
}
