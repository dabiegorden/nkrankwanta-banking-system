import { useMemo, useState, type CSSProperties } from "react"
import { Download, FileBarChart2, Play, Printer, RotateCcw } from "lucide-react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { SelectField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { MiniStat } from "@/components/dashboard/RecordList"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { DateFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { optionsOf, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, pesewasToDecimal } from "@/lib/banking-rules"
import { activeOfficerUsers, collectorName } from "@/lib/banking-selectors"
import { csvFileName, downloadCsv, toCsv } from "@/lib/csv"
import { formatDate, formatDateTime, formatGhs, formatGhsCompact, fromDateInputValue, toDateInputValue } from "@/lib/format"
import { getReport, type ReportFilters, type ReportId, type ReportResult } from "@/lib/reports"
import { cn } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"

type Draft = { reportId: ReportId; from: string; to: string; collectorId: string; officerId: string; customerId: string; status: string; type: string; granularity: "daily" | "monthly" }

const PREVIEW_ROWS = 100

/**
 * Report builder, preview, CSV download and print for one portal. Each
 * portal passes only the reports its role may run; every report reads the
 * same records and selectors as the dashboards.
 */
export function ReportWorkspace({ reportIds, defaultReport = reportIds[0], description }: { reportIds: readonly ReportId[]; defaultReport?: ReportId; description: string }) {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const defaults = (reportId: ReportId): Draft => ({
    reportId,
    from: toDateInputValue(now - data.settings.reportPeriodDays * DAY_MS),
    to: toDateInputValue(now),
    collectorId: "",
    officerId: "",
    customerId: "",
    status: "",
    type: "",
    granularity: "daily",
  })
  const [draft, setDraft] = useState<Draft>(() => defaults(defaultReport))
  const [applied, setApplied] = useState<{ draft: Draft; generatedAt: number } | null>(null)

  const definition = getReport(draft.reportId)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const has = (kind: (typeof definition.filters)[number]) => definition.filters.includes(kind)

  const result = useMemo<ReportResult | null>(() => {
    if (!applied) return null
    const d = applied.draft
    const filters: ReportFilters = {
      from: fromDateInputValue(d.from),
      to: fromDateInputValue(d.to),
      collectorId: d.collectorId,
      officerId: d.officerId,
      customerId: d.customerId,
      status: d.status,
      type: d.type,
      granularity: d.granularity,
    }
    return getReport(d.reportId).build(data, filters, applied.generatedAt)
  }, [applied, data])

  const appliedDefinition = applied ? getReport(applied.draft.reportId) : null
  const dateError = has("date") && draft.from && draft.to && fromDateInputValue(draft.from) > fromDateInputValue(draft.to) ? "The start date is after the end date." : null

  function generate() {
    if (dateError) return
    setApplied({ draft, generatedAt: Date.now() })
  }

  function exportCsv() {
    if (!result || !appliedDefinition) return
    const headers = result.columns.map((c) => c.label)
    const rows = result.rows.map((row) => result.columns.map((c) => (c.money ? pesewasToDecimal(Number(row[c.key])) : row[c.key])))
    const summary = [[], ["Summary"], ...result.summary.map((s) => [s.label, s.value]), [], ["Fictional academic demonstration data — not official bank figures."]]
    downloadCsv(csvFileName(`report-${appliedDefinition.id}`), toCsv(headers, [...rows, ...summary]))
    void run((s) => s.recordExport("system", `Exported report "${appliedDefinition.title}"`, result.rows.length), "Report CSV downloaded and recorded in audit log", { toastError: false })
  }

  const periodLabel = applied ? `${applied.draft.from ? formatDate(fromDateInputValue(applied.draft.from)) : "Start"} – ${applied.draft.to ? formatDate(fromDateInputValue(applied.draft.to)) : "today"}` : ""
  const officerOptions = [
    ...(draft.reportId === "workload" ? [{ value: "unassigned", label: "Unassigned" }] : []),
    ...activeOfficerUsers(data).map((u) => ({ value: u.id, label: u.displayName })),
  ]

  return (
    <>
      <PageHeader title="Reports & Analytics" description={description} />
      <DemoNotice title="Academic demonstration" className="print:hidden">
        Reports use fictional demonstration records stored in this browser. They are not official Nkrankwanta Community Bank figures, statements or regulatory reports.
      </DemoNotice>

      <SectionCard title="Report builder" icon={FileBarChart2} className="print:hidden">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            generate()
          }}
        >
          <SelectField
            label="Report"
            value={draft.reportId}
            onChange={(e) => setDraft(defaults(e.target.value as ReportId))}
            options={reportIds.map((id) => ({ value: id, label: getReport(id).title }))}
            description={definition.description}
            className="max-w-xl"
          />
          <div className="flex flex-wrap items-end gap-3">
            {has("date") && (
              <>
                <DateFilter label={`${definition.dateBasis ?? "Date"} from`} value={draft.from} onChange={(v) => set("from", v)} />
                <DateFilter label="To" value={draft.to} onChange={(v) => set("to", v)} />
              </>
            )}
            {has("granularity") && (
              <SelectFilter
                label="Group by"
                value={draft.granularity}
                onChange={(v) => set("granularity", (v || "daily") as Draft["granularity"])}
                options={[{ value: "monthly", label: "Month" }]}
                allLabel="Day"
              />
            )}
            {has("type") && <SelectFilter label="Transaction type" value={draft.type} onChange={(v) => set("type", v)} options={optionsOf(TRANSACTION_TYPE)} allLabel="All types" />}
            {has("collector") && (
              <SelectFilter label="Collector" value={draft.collectorId} onChange={(v) => set("collectorId", v)} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            )}
            {has("officer") && <SelectFilter label="Reviewing officer" value={draft.officerId} onChange={(v) => set("officerId", v)} options={officerOptions} allLabel="Any officer" />}
            {has("customer") && (
              <SelectFilter
                label="Customer"
                value={draft.customerId}
                onChange={(v) => set("customerId", v)}
                options={[...data.customers].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.id}` }))}
                allLabel="All customers"
                className="max-w-64"
              />
            )}
            {has("status") && definition.statusOptions && (
              <SelectFilter label="Status" value={draft.status} onChange={(v) => set("status", v)} options={definition.statusOptions} allLabel="All statuses" />
            )}
          </div>
          {dateError && (
            <p role="alert" className="text-sm text-destructive">
              {dateError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" disabled={!!dateError}>
              <Play aria-hidden="true" /> Generate report
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => {
                setDraft(defaults(draft.reportId))
                setApplied(null)
              }}
            >
              <RotateCcw aria-hidden="true" /> Reset filters
            </Button>
          </div>
        </form>
      </SectionCard>

      {!result || !appliedDefinition || !applied ? (
        <Empty className="rounded-xl border border-dashed border-border py-14 print:hidden">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileBarChart2 aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No report generated yet</EmptyTitle>
            <EmptyDescription>Choose a report and filters, then select Generate report.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <section aria-labelledby="report-title" className="flex flex-col gap-5 rounded-xl border border-border bg-card p-4 sm:p-6 print:border-0 print:p-0">
          <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold tracking-[0.14em] text-primary uppercase">{data.settings.institutionDisplayName}</p>
              <h2 id="report-title" className="mt-1 text-xl font-extrabold">
                {appliedDefinition.title}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {appliedDefinition.filters.includes("date") ? `${appliedDefinition.dateBasis}: ${periodLabel} · ` : ""}Generated {formatDateTime(applied.generatedAt)} · {result.rows.length} records
              </p>
            </div>
            <div className="flex gap-2 print:hidden">
              <Button variant="secondary" onClick={exportCsv} disabled={result.rows.length === 0}>
                <Download aria-hidden="true" /> Download CSV
              </Button>
              <Button variant="secondary" onClick={() => window.print()}>
                <Printer aria-hidden="true" /> Print
              </Button>
            </div>
          </header>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {result.summary.map((s) => (
              <MiniStat key={s.label} label={s.label} value={s.value} />
            ))}
          </div>

          {result.rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">No records match these filters. Adjust the filters and generate again.</p>
          ) : (
            <>
              {result.chart && result.chart.data.length > 0 && <ReportChart chart={result.chart} />}
              <div className="overflow-hidden rounded-lg border border-border">
                <Table>
                  <TableCaption className="sr-only">{appliedDefinition.title} records</TableCaption>
                  <TableHeader className="bg-surface">
                    <TableRow className="hover:bg-transparent">
                      {result.columns.map((c) => (
                        <TableHead key={c.key} className={cn((c.money || c.numeric) && "text-right")}>
                          {c.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.rows.slice(0, PREVIEW_ROWS).map((row, i) => (
                      <TableRow key={i}>
                        {result.columns.map((c) => (
                          <TableCell key={c.key} className={cn("py-2", (c.money || c.numeric) && "text-right tabular-nums")}>
                            {c.money ? formatGhs(Number(row[c.key])) : row[c.key]}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {result.rows.length > PREVIEW_ROWS && (
                <p className="text-xs text-muted-foreground">
                  Preview shows the first {PREVIEW_ROWS} of {result.rows.length} records. The CSV download contains every record and the calculated totals.
                </p>
              )}
            </>
          )}
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            Fictional academic demonstration data. Pending and rejected transactions are excluded from approved totals. CSV exports escape spreadsheet formulas.
          </p>
        </section>
      )}
    </>
  )
}

function ReportChart({ chart }: { chart: NonNullable<ReportResult["chart"]> }) {
  const config = { [chart.valueKey]: { label: chart.valueLabel, color: "var(--chart-1)" } } satisfies ChartConfig
  const columns = chart.xKey === "period"
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{chart.title}</h3>
      <ChartContainer config={config} className={cn("aspect-auto w-full", columns ? "h-56" : "h-[max(12rem,calc(var(--rows)*2rem))]")} style={{ "--rows": chart.data.length } as CSSProperties}>
        {columns ? (
          <BarChart data={chart.data} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey={chart.xKey} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} width={chart.money ? 64 : 32} tickFormatter={(v: number) => (chart.money ? formatGhsCompact(v) : String(v))} />
            <ChartTooltip content={<ChartTooltipContent formatter={chart.money ? (value) => `${chart.valueLabel}: ${formatGhs(Number(value))}` : undefined} />} />
            <Bar dataKey={chart.valueKey} fill={`var(--color-${chart.valueKey})`} radius={[4, 4, 0, 0]} />
          </BarChart>
        ) : (
          <BarChart data={chart.data} layout="vertical" margin={{ left: 0, right: 12 }} accessibilityLayer>
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <YAxis dataKey={chart.xKey} type="category" tickLine={false} axisLine={false} width={130} />
            <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(v: number) => (chart.money ? formatGhsCompact(v) : String(v))} allowDecimals={false} />
            <ChartTooltip content={<ChartTooltipContent formatter={chart.money ? (value) => `${chart.valueLabel}: ${formatGhs(Number(value))}` : undefined} />} />
            <Bar dataKey={chart.valueKey} fill={`var(--color-${chart.valueKey})`} radius={[0, 4, 4, 0]} />
          </BarChart>
        )}
      </ChartContainer>
    </div>
  )
}
