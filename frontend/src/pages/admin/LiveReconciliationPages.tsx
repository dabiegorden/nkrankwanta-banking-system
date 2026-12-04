import { useState } from "react"
import { AlertOctagon, Download, Plus, Scale } from "lucide-react"

import { LiveExceptionSheet, ReportExceptionDialog } from "@/components/dashboard/LiveExceptionSheet"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { LiveReconciliationSheet } from "@/components/dashboard/LiveReconciliationSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { ReconciliationStats } from "@/components/dashboard/ReconciliationStats"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useLiveList } from "@/hooks/use-live-list"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf } from "@/lib/banking-labels"
import { downloadCsv, toCsv } from "@/lib/csv"
import { formatDateTime, formatGhs } from "@/lib/format"
import { fetchAllPages, liveCsvName } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import {
  BATCH_STATUS,
  calendarDay,
  EXCEPTION_CATEGORY,
  LIVE_EXCEPTION_SEVERITY,
  LIVE_EXCEPTION_STATUS,
  reconciliationService as api,
  type BatchRecord,
  type ExceptionRecord,
} from "@/src/services/reconciliation.service"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20
type Queue = "mine" | "unassigned" | "all"
const labelsOf = <K extends string>(map: Record<K, { label: string }>) => optionsOf(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, (v as { label: string }).label])))

/** Daily cash declarations: Administrators monitor and assign; Bank Officers claim, count and decide. */
export function LiveReconciliationPage() {
  const officer = useAuthStore((s) => s.user?.role) === "bank_officer"
  const [queue, setQueue] = useState<Queue>(officer ? "mine" : "all")
  const [status, setStatus] = useState("open")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [exporting, setExporting] = useState(false)
  const [selected, open, close] = useViewParam()
  const filters = { status: status || undefined, queue: officer ? queue : "all", from: from || undefined, to: to || undefined }
  const list = useLiveList(
    ({ page, search }) => queryKeys.reconciliation.list({ page, search, ...filters }),
    ({ page, search }) => api.list({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.batches,
    `${status}|${queue}|${from}|${to}`
  )
  const { state } = list

  async function exportCsv() {
    setExporting(true)
    const all = await fetchAllPages((page) => api.list({ page, pageSize: 100, search: list.search.trim() || undefined, ...filters }), (d) => d.batches)
    setExporting(false)
    if (!all.ok) return toast.add({ title: "Export failed", description: all.error.message, type: "error" })
    const rows = all.data.map((b: BatchRecord) => [
      b.reference,
      b.reportingDate,
      b.collectorName ?? "",
      b.itemCount,
      (b.recordedPesewas / 100).toFixed(2),
      (b.declaredPesewas / 100).toFixed(2),
      (b.declaredDifferencePesewas / 100).toFixed(2),
      b.countedPesewas === null ? "" : (b.countedPesewas / 100).toFixed(2),
      BATCH_STATUS[b.status].label,
      b.assignedReviewerName ?? "",
      b.submittedAt,
    ])
    downloadCsv(liveCsvName("reconciliation"), toCsv(["Reference", "Collection date", "Collector", "Collections", "Recorded at declaration (GHS)", "Declared (GHS)", "Declared - recorded (GHS)", "Counted (GHS)", "Status", "Reviewer", "Declared at"], rows))
    toast.add({ title: `${rows.length} records exported`, type: "success" })
  }

  const table = (
    <>
      <LiveListStatus state={state} noun="declarations" icon={Scale} emptyDescription="No cash declarations match these filters." onRetry={list.reload} />
      {state.kind === "ready" && state.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Collector</TableHead>
                  <TableHead className="hidden sm:table-cell">Declaration</TableHead>
                  <TableHead className="text-right">Declared</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Recorded</TableHead>
                  <TableHead className="hidden lg:table-cell">Reviewer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <PersonCell name={b.collectorName ?? "—"} detail={calendarDay(b.reportingDate)} accent="violet" />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className="font-mono text-xs">{b.reference}</span>
                      <span className="block text-xs text-muted-foreground">{formatDateTime(Date.parse(b.submittedAt))}</span>
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatGhs(b.declaredPesewas)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">
                      {formatGhs(b.recordedPesewas)}
                      {b.declaredDifferencePesewas !== 0 && <span className="block text-xs text-warning">{b.declaredDifferencePesewas > 0 ? "excess" : "short"} {formatGhs(Math.abs(b.declaredDifferencePesewas))}</span>}
                    </TableCell>
                    <TableCell className="hidden text-subtle-foreground lg:table-cell">{b.assignedReviewerName ?? "Unassigned"}</TableCell>
                    <TableCell>
                      <StatusBadge status={BATCH_STATUS[b.status]} />
                      {b.openExceptions > 0 && <span className="mt-1 block text-xs text-warning">{b.openExceptions} open exception{b.openExceptions === 1 ? "" : "s"}</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => open(b.id)} aria-label={`Open ${b.reference}`}>
                        {officer && ["submitted", "under_review", "discrepancy", "escalated"].includes(b.status) ? "Review" : "View"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="declarations" onPage={list.setPage} />
        </>
      )}
    </>
  )

  return (
    <>
      <PageHeader
        title={officer ? "Collection Reconciliation" : "Reconciliation"}
        description={
          officer
            ? "Count each Collector's declared cash and match it against independently decided collections. You never reconcile your own declaration, and reconciliation never approves a transaction."
            : "Monitor daily cash declarations, assign Bank Officer reviewers and follow discrepancies. Operational records only: no balance changes."
        }
        actions={
          <Button size="lg" variant="secondary" disabled={exporting || state.kind !== "ready" || state.total === 0} onClick={() => void exportCsv()}>
            <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        }
      />
      <ReconciliationStats />
      <section aria-label="Cash declarations" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Declaration reference or Collector" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={[{ value: "open", label: "Needs attention" }, ...labelsOf(BATCH_STATUS)]} allLabel="All statuses" />
          <DateFilter label="Collected from" value={from} onChange={setFrom} />
          <DateFilter label="Collected to" value={to} onChange={setTo} />
        </div>
        {officer ? (
          <QueueTabs
            label="Review queue"
            value={queue}
            onChange={setQueue}
            views={[
              { value: "mine", label: "Assigned to me" },
              { value: "unassigned", label: "Unassigned" },
              { value: "all", label: "All" },
            ]}
          >
            {table}
          </QueueTabs>
        ) : (
          table
        )}
      </section>
      <LiveReconciliationSheet batchId={selected} onClose={close} />
    </>
  )
}

/** Operational exceptions for Administrators (assign, escalate) and Bank Officers (investigate, resolve). */
export function LiveExceptionsPage() {
  const officer = useAuthStore((s) => s.user?.role) === "bank_officer"
  const [queue, setQueue] = useState<Queue>(officer ? "mine" : "all")
  const [status, setStatus] = useState("unresolved")
  const [category, setCategory] = useState("")
  const [severity, setSeverity] = useState("")
  const [reporting, setReporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [selected, open, close] = useViewParam()
  const filters = { status: status || undefined, category: category || undefined, severity: severity || undefined, queue, sort: "severity" }
  const list = useLiveList(
    ({ page, search }) => queryKeys.exceptions.list({ page, search, ...filters }),
    ({ page, search }) => api.exceptions({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.exceptions,
    `${status}|${category}|${severity}|${queue}`
  )
  const { state } = list

  async function exportCsv() {
    setExporting(true)
    const all = await fetchAllPages((page) => api.exceptions({ page, pageSize: 100, search: list.search.trim() || undefined, ...filters }), (d) => d.exceptions)
    setExporting(false)
    if (!all.ok) return toast.add({ title: "Export failed", description: all.error.message, type: "error" })
    // Status report only: internal descriptions and investigation notes are never exported.
    const rows = all.data.map((e: ExceptionRecord) => [
      e.reference,
      EXCEPTION_CATEGORY[e.category],
      LIVE_EXCEPTION_SEVERITY[e.severity].label,
      LIVE_EXCEPTION_STATUS[e.status].label,
      e.title,
      e.discrepancyPesewas === null ? "" : (e.discrepancyPesewas / 100).toFixed(2),
      e.batchReference ?? e.transactionReference ?? e.loanReference ?? "",
      e.assignedToName ?? "",
      e.createdAt,
      e.resolvedAt ?? "",
    ])
    downloadCsv(liveCsvName("exceptions"), toCsv(["Reference", "Category", "Severity", "Status", "Summary", "Discrepancy (GHS)", "Related record", "Investigator", "Reported at", "Resolved at"], rows))
    toast.add({ title: `${rows.length} records exported`, type: "success" })
  }

  const table = (
    <>
      <LiveListStatus state={state} noun="exceptions" icon={AlertOctagon} emptyDescription="No exceptions match these filters." onRetry={list.reload} />
      {state.kind === "ready" && state.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Exception</TableHead>
                  <TableHead className="hidden md:table-cell">Category</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Amount</TableHead>
                  <TableHead className="hidden lg:table-cell">Investigator</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <span className="font-mono text-xs">{e.reference}</span>
                      <span className="block max-w-64 truncate text-sm">{e.title}</span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {EXCEPTION_CATEGORY[e.category]}
                      <span className="mt-1 block">
                        <StatusBadge status={LIVE_EXCEPTION_SEVERITY[e.severity]} />
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{e.discrepancyPesewas === null ? "—" : `${e.discrepancyPesewas < 0 ? "short " : "excess "}${formatGhs(Math.abs(e.discrepancyPesewas))}`}</TableCell>
                    <TableCell className="hidden text-subtle-foreground lg:table-cell">{e.assignedToName ?? "Unassigned"}</TableCell>
                    <TableCell>
                      <StatusBadge status={LIVE_EXCEPTION_STATUS[e.status]} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => open(e.id)} aria-label={`Open ${e.reference}`}>
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="exceptions" onPage={list.setPage} />
        </>
      )}
    </>
  )

  return (
    <>
      <PageHeader
        title="Exceptions"
        description="Investigate operational issues. Financial exceptions resolve only once the underlying issue is settled through the authorized workflow; otherwise they are escalated."
        actions={
          <>
            <Button size="lg" variant="secondary" disabled={exporting || state.kind !== "ready" || state.total === 0} onClick={() => void exportCsv()}>
              <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
            </Button>
            <Button size="lg" onClick={() => setReporting(true)}>
              <Plus aria-hidden="true" /> Report exception
            </Button>
          </>
        }
      />
      <ReconciliationStats exceptions />
      <section aria-label="Exceptions" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Exception reference or summary" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={[{ value: "unresolved", label: "Unresolved" }, ...labelsOf(LIVE_EXCEPTION_STATUS)]} allLabel="All statuses" />
          <SelectFilter label="Category" value={category} onChange={setCategory} options={optionsOf(EXCEPTION_CATEGORY)} allLabel="All categories" />
          <SelectFilter label="Severity" value={severity} onChange={setSeverity} options={labelsOf(LIVE_EXCEPTION_SEVERITY)} allLabel="All severities" />
        </div>
        <QueueTabs
          label="Investigation queue"
          value={queue}
          onChange={setQueue}
          views={[
            ...(officer ? [{ value: "mine" as const, label: "Assigned to me" }] : []),
            { value: "unassigned", label: "Unassigned" },
            { value: "all", label: "All" },
          ]}
        >
          {table}
        </QueueTabs>
      </section>
      <LiveExceptionSheet exceptionId={selected} onClose={close} />
      {reporting && <ReportExceptionDialog open onOpenChange={setReporting} />}
    </>
  )
}
