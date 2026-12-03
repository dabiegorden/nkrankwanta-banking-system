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
  operations: ["operations"] as const,
  collectors: {
    all: ["collectors"] as const,
    list: (params: Record<string, unknown>) => ["collectors", "list", params] as const,
    detail: (id: string) => ["collectors", "detail", id] as const,
  },
  /** Field work: assignments, visits and collections change together, so they share one root. */
  field: {
    all: ["field"] as const,
    assignments: (params: Record<string, unknown>) => ["field", "assignments", params] as const,
    assignment: (id: string) => ["field", "assignment", id] as const,
    visits: (params: Record<string, unknown>) => ["field", "visits", params] as const,
    collections: (params: Record<string, unknown>) => ["field", "collections", params] as const,
    collection: (id: string) => ["field", "collection", id] as const,
    acknowledgment: (id: string) => ["field", "acknowledgment", id] as const,
    daily: (params: Record<string, unknown>) => ["field", "daily", params] as const,
    mine: (params: Record<string, unknown>) => ["field", "mine", params] as const,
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
