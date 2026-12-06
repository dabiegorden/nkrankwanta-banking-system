import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { ChartColumn, CircleAlert, Download, FileBarChart, Info, RotateCw } from "lucide-react"

import { ChartDataTable } from "@/components/dashboard/DashboardCharts"
import { LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { formatDateTime, formatGhs, formatGhsCompact, formatNumber } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { customerAccountsService } from "@/src/services/customer-accounts.service"
import { fieldOperationsService } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"
import {
  reportsService,
  type Granularity,
  type ReportCard,
  type ReportDefinition,
  type ReportFilter,
  type ReportId,
  type ReportPayload,
  type ReportQuery,
  type ReportSort,
  type ValueKind,
} from "@/src/services/reports.service"

const PAGE_SIZE = 25
const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ")
const options = (values: readonly string[]) => values.map((value) => ({ value, label: humanize(value) }))
const FIXED_OPTIONS: Partial<Record<ReportFilter, readonly string[]>> = {
  method: ["cash", "mobile_money"],
  accountType: ["savings", "current", "susu"],
  severity: ["low", "medium", "high", "critical"],
}
const FILTER_LABEL: Partial<Record<ReportFilter, string>> = { type: "Type", status: "Status", method: "Method", accountType: "Account type", category: "Category", severity: "Severity" }

function formatValue(value: unknown, kind: ValueKind | undefined): string {
  if (value === null || value === undefined || value === "") return "—"
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (kind === "money") return formatGhs(Number(value))
  if (kind === "datetime") return formatDateTime(Date.parse(String(value)))
  if (kind === "count") return formatNumber(Number(value))
  return typeof value === "string" && /^[a-z]+(_[a-z]+)+$/.test(value) ? humanize(value) : String(value)
}

/** Options for a report filter, from the server's catalogue where it lists them. */
function filterOptions(def: ReportDefinition, key: ReportFilter): string[] {
  if (key === "status") return def.statuses
  if (key === "type") return def.types
  if (key === "category") return def.categories
  return [...(FIXED_OPTIONS[key] ?? [])]
}

function SummaryCards({ cards }: { cards: ReportCard[] }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <div key={card.key} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-4">
          <dt className="text-[0.8rem] font-medium text-subtle-foreground">{card.label}</dt>
          <dd className="truncate font-heading text-xl font-extrabold tracking-tight tabular-nums">{formatValue(card.value, card.kind)}</dd>
          {card.hint && <dd className="text-xs text-muted-foreground">{card.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}

function SeriesChart({ payload }: { payload: ReportPayload }) {
  const series = payload.series
  if (!series || series.points.length === 0) return null
  const money = payload.report !== "customers"
  const config = Object.fromEntries(series.keys.map((k, i) => [k.key, { label: k.label, color: `var(--chart-${i + 1})` }])) satisfies ChartConfig
  const data = series.points.map((p) => ({ period: p.period, ...p.values }))
  return (
    <SectionCard title={`Trend (${series.granularity})`} icon={ChartColumn}>
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <BarChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="period" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
          <YAxis tickLine={false} axisLine={false} width={money ? 64 : 36} tickFormatter={(v: number) => (money ? formatGhsCompact(v) : formatNumber(v))} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent formatter={money ? (value, name) => `${config[String(name)]?.label ?? name}: ${formatGhs(Number(value))}` : undefined} />} />
          <ChartLegend content={<ChartLegendContent />} />
          {series.keys.map((k) => (
            <Bar key={k.key} dataKey={k.key} fill={`var(--color-${k.key})`} radius={[3, 3, 0, 0]} />
          ))}
        </BarChart>
      </ChartContainer>
      <ChartDataTable
        caption={`${payload.title} by ${series.granularity} period`}
        headers={["Period", ...series.keys.map((k) => k.label)]}
        rows={series.points.map((p) => [p.period, ...series.keys.map((k) => (money ? formatGhs(p.values[k.key] ?? 0) : formatNumber(p.values[k.key] ?? 0)))])}
      />
    </SectionCard>
  )
}

function Breakdowns({ payload }: { payload: ReportPayload }) {
  const visible = payload.breakdowns.filter((b) => b.items.length > 0)
  if (visible.length === 0) return null
  return (
    <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
      {visible.map((b) => (
        <SectionCard key={b.key} title={b.title} icon={FileBarChart}>
          <table className="w-full text-sm">
            <caption className="sr-only">{b.title}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 text-left font-medium">
                  Item
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Count
                </th>
                {b.kind === "money" && (
                  <th scope="col" className="py-1 text-right font-medium">
                    Amount
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {b.items.map((item) => (
                <tr key={item.label} className="border-t border-border">
                  <td className="py-1.5">{formatValue(item.label, undefined)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatNumber(item.count)}</td>
                  {b.kind === "money" && <td className="py-1.5 text-right tabular-nums">{formatGhs(item.amountPesewas ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      ))}
    </div>
  )
}

/**
 * Live reports (Phase 9F) for Administrators, Bank Officers and Collectors.
 * The server decides which reports a role may run, applies the filters,
 * calculates every figure and generates the CSV; Collectors only ever see
 * their own field work.
 */
export function LiveReportsPage({ description = "Operational reports calculated by the server from approved ledger postings and recorded operations." }: { description?: string }) {
  const catalogue = useQuery({ queryKey: queryKeys.reports.catalogue, queryFn: () => unwrap(reportsService.catalogue()), staleTime: 5 * 60_000 })
  const reports = catalogue.data?.reports ?? []
  const [selected, setSelected] = useState<ReportId | "">("")
  const def = reports.find((r) => r.id === selected) ?? reports[0]
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [granularity, setGranularity] = useState<Granularity>("daily")
  const [sort, setSort] = useState<ReportSort>("newest")
  const [filters, setFilters] = useState<Partial<Record<ReportFilter, string>>>({})
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)

  const shownFilters = (def?.filters ?? []).filter((f) => FILTER_LABEL[f] && (def ? filterOptions(def, f).length > 0 : false))
  // Collector and customer filters: Administrators and Bank Officers only, for reports that support them.
  const office = useAuthStore((s) => s.user?.role === "administrator" || s.user?.role === "bank_officer")
  const recordFilters = (["collectorId", "customerId"] as const).filter((f) => office && def?.filters.includes(f))
  const [customerSearch, setCustomerSearch] = useState("")
  const collectorOptions = useQuery({
    queryKey: [...queryKeys.collectors.list({ page: 1, pageSize: 100 }), "report-filter"],
    queryFn: async () => (await unwrap(fieldOperationsService.listCollectors({ page: 1, pageSize: 100 }))).collectors.map((c) => ({ value: c.id, label: c.name })),
    enabled: recordFilters.includes("collectorId"),
    staleTime: 5 * 60_000,
  })
  const customerQuery = customerSearch.trim()
  const customerOptions = useQuery({
    queryKey: [...queryKeys.customers.list({ page: 1, pageSize: 20, search: customerQuery }), "report-filter"],
    queryFn: async () => (await unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 20, search: customerQuery }))).customers.map((c) => ({ value: c.id, label: `${c.fullName} (${c.reference})` })),
    enabled: recordFilters.includes("customerId") && customerQuery.length >= 2,
    staleTime: 60_000,
  })
  const query: ReportQuery = {
    from: from || undefined,
    to: to || undefined,
    granularity,
    sort,
    page,
    pageSize: PAGE_SIZE,
    ...Object.fromEntries([...shownFilters, ...recordFilters].map((f) => [f, filters[f] || undefined])),
  }
  const result = useQuery({
    queryKey: queryKeys.reports.run(def?.id ?? "", query),
    queryFn: () => unwrap(reportsService.run(def!.id, query)),
    enabled: Boolean(def),
    placeholderData: keepPreviousData,
    staleTime: 0,
  })
  const payload = result.data?.report === def?.id ? result.data : undefined

  function change(update: () => void) {
    update()
    setPage(1)
  }

  async function exportCsv() {
    if (!def) return
    setExporting(true)
    const outcome = await reportsService.exportCsv(def.id, query)
    setExporting(false)
    toast.add(outcome.ok ? { title: "Report exported", description: outcome.data.fileName, type: "success" } : { title: "Export not completed", description: outcome.error.message, type: "error" })
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description={description}
        actions={
          <>
            <Button variant="secondary" onClick={() => void result.refetch()} disabled={!def}>
              <RotateCw aria-hidden="true" />
              Refresh
            </Button>
            <Button onClick={() => void exportCsv()} disabled={!payload || exporting}>
              <Download aria-hidden="true" />
              {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          </>
        }
      />

      {catalogue.isError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Reports could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(catalogue.error).message}</AlertDescription>
        </Alert>
      )}

      {def && (
        <section aria-label="Report options" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <SelectFilter
              label="Report"
              value={def.id}
              onChange={(v) =>
                change(() => {
                  setSelected(v as ReportId)
                  setFilters({})
                })
              }
              options={reports.map((r) => ({ value: r.id, label: r.title }))}
              allLabel="Choose a report"
            />
            <DateFilter label="From" value={from} onChange={(v) => change(() => setFrom(v))} />
            <DateFilter label="To" value={to} onChange={(v) => change(() => setTo(v))} />
            <SelectFilter label="Chart grouping" value={granularity === "daily" ? "" : granularity} onChange={(v) => setGranularity((v || "daily") as Granularity)} options={options(["weekly", "monthly"])} allLabel="Daily" />
            <SelectFilter
              label="Sort rows"
              value={sort === "newest" ? "" : sort}
              onChange={(v) => change(() => setSort((v || "newest") as ReportSort))}
              options={[
                { value: "oldest", label: "Oldest first" },
                { value: "amount_desc", label: "Largest amount first" },
              ]}
              allLabel="Newest first"
            />
            {shownFilters.map((f) => (
              <SelectFilter key={f} label={FILTER_LABEL[f]!} value={filters[f] ?? ""} onChange={(v) => change(() => setFilters((s) => ({ ...s, [f]: v })))} options={options(filterOptions(def, f))} allLabel="All" />
            ))}
            {recordFilters.includes("collectorId") && (
              <SelectFilter label="Collector" value={filters.collectorId ?? ""} onChange={(v) => change(() => setFilters((s) => ({ ...s, collectorId: v })))} options={collectorOptions.data ?? []} allLabel={collectorOptions.isError ? "All (list unavailable)" : "All collectors"} />
            )}
            {recordFilters.includes("customerId") && (
              <>
                <SearchFilter label="Find customer" value={customerSearch} onChange={setCustomerSearch} placeholder="Name or reference (2+ characters)" />
                <SelectFilter
                  label="Customer"
                  value={filters.customerId ?? ""}
                  onChange={(v) => change(() => setFilters((s) => ({ ...s, customerId: v })))}
                  options={[...(customerOptions.data ?? []), ...(filters.customerId && !customerOptions.data?.some((o) => o.value === filters.customerId) ? [{ value: filters.customerId, label: "Selected customer" }] : [])]}
                  allLabel="All customers"
                />
              </>
            )}
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {def.basis} Dates are Africa/Accra business days{payload ? ` (${payload.period.from} to ${payload.period.to}, end inclusive)` : ""}. Leave the dates empty for the default period.
            </span>
          </p>
        </section>
      )}

      {(catalogue.isPending || (def && result.isPending)) && (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading report…</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}
      {result.isError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>The report could not be generated</AlertTitle>
          <AlertDescription>{apiErrorOf(result.error).message}</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="secondary" onClick={() => void result.refetch()}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      )}

      {payload && (
        <div className="flex flex-col gap-4" aria-busy={result.isFetching}>
          <p className="text-xs text-muted-foreground">
            Generated {formatDateTime(Date.parse(payload.generatedAt))}. {payload.notice}
          </p>
          <SummaryCards cards={payload.summary} />
          <SeriesChart payload={payload} />
          <Breakdowns payload={payload} />
          <section aria-label={`${payload.title} records`} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
            {payload.rows.length === 0 ? (
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileBarChart aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No records in this period</EmptyTitle>
                  <EmptyDescription>Try a wider date range or different filters.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <caption className="sr-only">{payload.title}</caption>
                    <TableHeader>
                      <TableRow>
                        {payload.columns.map((c) => (
                          <TableHead key={c.key} className={c.kind === "money" || c.kind === "count" ? "text-right" : undefined}>
                            {c.label}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {payload.rows.map((row, i) => (
                        <TableRow key={String(row.id ?? i)}>
                          {payload.columns.map((c) => (
                            <TableCell key={c.key} className={c.kind === "money" || c.kind === "count" ? "text-right tabular-nums" : "whitespace-nowrap"}>
                              {formatValue(row[c.key], c.kind)}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <LivePagination total={payload.total} page={page} pageSize={PAGE_SIZE} noun="records" onPage={setPage} />
              </>
            )}
          </section>
        </div>
      )}
    </>
  )
}

/** Collector view: the same reports, limited by the server to the Collector's own field work. */
export const LiveCollectorReportsPage = () => <LiveReportsPage description="Your own collections and cash declarations, calculated by the server. Only your field work is included." />
