/**
 * Query keys for every live API resource, in one place so mutations can
 * invalidate exactly what they change. Each key starts with its resource,
 * so invalidating ["customers"] refreshes all customer lists and details.
 */
export const queryKeys = {
  customers: {
    all: ["customers"] as const,
    list: (params: Record<string, unknown>) => ["customers", "list", params] as const,
    detail: (id: string) => ["customers", "detail", id] as const,
    portalCandidates: ["customers", "portal-candidates"] as const,
    documentImage: (customerId: string, documentId: string) => ["customers", "document-image", customerId, documentId] as const,
  },
  accounts: {
    all: ["accounts"] as const,
    list: (params: Record<string, unknown>) => ["accounts", "list", params] as const,
  },
  self: {
    customer: ["self", "customer"] as const,
    accounts: ["self", "accounts"] as const,
    devices: ["self", "devices"] as const,
    sessions: ["self", "sessions"] as const,
  },
  users: {
    all: ["users"] as const,
    list: (params: Record<string, unknown>) => ["users", "list", params] as const,
    detail: (id: string) => ["users", "detail", id] as const,
    devices: (id: string) => ["users", "devices", id] as const,
    collectors: ["users", "active-collectors"] as const,
  },
  securityEvents: (params: Record<string, unknown>) => ["security-events", params] as const,
  permissions: ["permissions"] as const,
}
