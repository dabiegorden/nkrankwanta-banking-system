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
  /** Verification, ledger and receipts (Phase 9C). Decisions also refresh field work and accounts. */
  transactions: {
    all: ["transactions"] as const,
    list: (params: Record<string, unknown>) => ["transactions", "list", params] as const,
    detail: (id: string) => ["transactions", "detail", id] as const,
    receipts: (params: Record<string, unknown>) => ["transactions", "receipts", params] as const,
    receipt: (id: string) => ["transactions", "receipt", id] as const,
    statement: (accountId: string, from: string, to: string) => ["transactions", "statement", accountId, from, to] as const,
    mine: (params: Record<string, unknown>) => ["transactions", "mine", params] as const,
    verify: (reference: string) => ["transactions", "verify", reference] as const,
  },
  /** Loans (Phase 9D). Disbursement and repayment decisions also refresh transactions and accounts. */
  loans: {
    all: ["loans"] as const,
    list: (params: Record<string, unknown>) => ["loans", "list", params] as const,
    detail: (id: string) => ["loans", "detail", id] as const,
    summary: ["loans", "summary"] as const,
    repayable: (customerId: string) => ["loans", "repayable", customerId] as const,
    mine: (params: Record<string, unknown>) => ["loans", "mine", params] as const,
    mineDetail: (id: string) => ["loans", "mine-detail", id] as const,
  },
  /** Daily cash declarations and reconciliation (Phase 9E): operational, never balances. */
  reconciliation: {
    all: ["reconciliation"] as const,
    list: (params: Record<string, unknown>) => ["reconciliation", "list", params] as const,
    detail: (id: string) => ["reconciliation", "detail", id] as const,
    summary: ["reconciliation", "summary"] as const,
    preview: (date: string) => ["reconciliation", "preview", date] as const,
  },
  exceptions: {
    all: ["exceptions"] as const,
    list: (params: Record<string, unknown>) => ["exceptions", "list", params] as const,
    detail: (id: string) => ["exceptions", "detail", id] as const,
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
  /** Reports, inbox, deliveries, audit and settings (Phase 9F). */
  reports: {
    all: ["reports"] as const,
    catalogue: ["reports", "catalogue"] as const,
    run: (id: string, params: Record<string, unknown>) => ["reports", "run", id, params] as const,
  },
  notifications: {
    all: ["notifications"] as const,
    unread: ["notifications", "unread"] as const,
    list: (params: Record<string, unknown>) => ["notifications", "list", params] as const,
  },
  deliveries: (params: Record<string, unknown>) => ["deliveries", params] as const,
  auditEvents: (params: Record<string, unknown>) => ["audit-events", params] as const,
  settings: ["settings"] as const,
  /** Sidebar badge counts; refreshed after every successful change (see useApiAction). */
  navigation: ["navigation"] as const,
  permissions: ["permissions"] as const,
}
