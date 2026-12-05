import { apiDownload, apiRequest } from "@/src/services/api-client"

/**
 * Live reports API (Phase 9F). Every figure is calculated by the server in
 * integer pesewas from one database snapshot; the client only displays it.
 * Collectors always receive their own field work, whatever they request.
 */

export type ReportId =
  | "overview"
  | "transactions"
  | "collections"
  | "customers"
  | "accounts"
  | "loans"
  | "repayments"
  | "collectors"
  | "reconciliation"
  | "exceptions"
export type ReportFilter = "type" | "status" | "method" | "accountType" | "category" | "severity" | "collectorId" | "customerId"
export type Granularity = "daily" | "weekly" | "monthly"
export type ReportSort = "newest" | "oldest" | "amount_desc"
export type ValueKind = "count" | "money" | "date" | "datetime"

export interface ReportDefinition {
  id: ReportId
  title: string
  basis: string
  filters: ReportFilter[]
  statuses: string[]
  categories: string[]
  types: string[]
}

export interface ReportCard {
  key: string
  label: string
  value: number
  kind: ValueKind
  hint?: string
}

export interface ReportBreakdown {
  key: string
  title: string
  kind: ValueKind
  items: { label: string; count: number; amountPesewas?: number }[]
}

export interface ReportPayload {
  report: ReportId
  title: string
  basis: string
  notice: string
  period: { from: string; to: string; timeZone: string; endExclusive: string }
  generatedAt: string
  filters: Partial<Record<ReportFilter, string>>
  summary: ReportCard[]
  breakdowns: ReportBreakdown[]
  series: { granularity: Granularity; keys: { key: string; label: string }[]; points: { period: string; values: Record<string, number> }[] } | null
  columns: { key: string; label: string; kind?: ValueKind }[]
  rows: Record<string, string | number | boolean | null>[]
  total: number
  page: number
  pageSize: number
}

export type ReportQuery = {
  from?: string
  to?: string
  granularity?: Granularity
  sort?: ReportSort
  page?: number
  pageSize?: number
} & Partial<Record<ReportFilter, string>>

export const reportsService = {
  catalogue: () => apiRequest<{ reports: ReportDefinition[] }>("/reports"),
  run: (id: ReportId, query: ReportQuery) => apiRequest<ReportPayload>(`/reports/${id}`, { query }),
  /** Server-generated CSV of every filtered row (not just the visible page); audited. */
  exportCsv: (id: ReportId, query: ReportQuery) => apiDownload(`/reports/${id}`, { ...query, page: undefined, pageSize: undefined, format: "csv" }, `nkb-${id}.csv`),
}
