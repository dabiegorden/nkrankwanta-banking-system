import { useMemo, useState } from "react"
import { CheckCircle2, Flag, MessageSquarePlus, PlayCircle, Scale, SearchCheck, TriangleAlert } from "lucide-react"
import { Link } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { TextareaField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { RecordHistory } from "@/components/dashboard/RecordHistory"
import { ApproveDialog, EscalateDialog } from "@/components/officer/ReviewDialogs"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf, RECONCILIATION_STATUS, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { pesewasToDecimal, type BatchTotals } from "@/lib/banking-rules"
import { batchTotals, collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { batchActionState } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { cn, matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, ReconciliationBatch } from "@/src/types/banking.types"

type View = "action" | "awaiting" | "all"
type Row = { batch: ReconciliationBatch; totals: BatchTotals; ready: boolean }

export function CollectionReconciliationPage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("action")
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")

  const all = useMemo<Row[]>(
    () =>
      data.reconciliations.map((batch) => {
        const totals = batchTotals(data, batch)
        return { batch, totals, ready: batch.status === "pending" && totals.pending === 0 }
      }),
    [data]
  )
  const needsAction = (r: Row) => r.ready || r.batch.status === "discrepancy" || (r.batch.status === "under_review" && r.batch.reviewerId === userId)
  const inView = (r: Row) => (view === "action" ? needsAction(r) : view === "awaiting" ? r.batch.status === "pending" && !r.ready : true)
  const rows = all.filter((r) => inView(r) && matchesQuery(query, r.batch.id, collectorName(data, r.batch.collectorId)) && (!status || r.batch.status === status) && (!collector || r.batch.collectorId === collector))
  const count = (s: ReconciliationBatch["status"]) => all.filter((r) => r.batch.status === s).length
  const open = all.filter((r) => r.batch.status === "discrepancy" || r.batch.status === "under_review")

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Batch",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.batch.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.batch.id}
        </button>
      ),
      sortValue: (r) => r.batch.id,
    },
    { id: "collector", header: "Collector", cell: (r) => collectorName(data, r.batch.collectorId), sortValue: (r) => collectorName(data, r.batch.collectorId).toLowerCase(), exportValue: (r) => collectorName(data, r.batch.collectorId) },
    { id: "declared", header: "Declared", cell: (r) => formatGhs(r.totals.declared), sortValue: (r) => r.totals.declared, exportValue: (r) => pesewasToDecimal(r.totals.declared), align: "right" },
    { id: "approved", header: "Approved recorded", cell: (r) => formatGhs(r.totals.approved), sortValue: (r) => r.totals.approved, exportValue: (r) => pesewasToDecimal(r.totals.approved), align: "right" },
    {
      id: "difference",
      header: "Difference",
      cell: (r) => <span className={cn("font-semibold", r.totals.difference !== 0 && r.totals.pending === 0 && "text-warning")}>{formatGhs(r.totals.difference)}</span>,
      sortValue: (r) => Math.abs(r.totals.difference),
      exportValue: (r) => pesewasToDecimal(r.totals.difference),
      align: "right",
    },
    { id: "entries", header: "Entries", cell: (r) => r.batch.transactionIds.length, sortValue: (r) => r.batch.transactionIds.length, align: "right", hideable: true },
    { id: "date", header: "Reporting date", cell: (r) => formatDate(r.batch.businessDate), sortValue: (r) => r.batch.businessDate, exportValue: (r) => formatDate(r.batch.businessDate) },
    { id: "reviewer", header: "Reviewer", cell: (r) => <span className="text-subtle-foreground">{r.batch.reviewerId === userId ? "You" : userName(data, r.batch.reviewerId)}</span>, sortValue: (r) => userName(data, r.batch.reviewerId), exportValue: (r) => userName(data, r.batch.reviewerId), hideable: true },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={RECONCILIATION_STATUS[r.batch.status]} />
          {r.ready && <StatusBadge status={{ label: "Ready to reconcile", tone: "primary" }} />}
          {r.batch.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
        </span>
      ),
      sortValue: (r) => `${r.ready ? 0 : 1}${r.batch.status}`,
      exportValue: (r) => RECONCILIATION_STATUS[r.batch.status].label,
    },
  ]

  const viewing = all.find((r) => r.batch.id === viewId)

  return (
    <>
      <PageHeader
        title="Collection Reconciliation"
        description="Compare cash declared by each collector with independently approved postings. Differences are calculated in pesewas and never forced to match; adjustments need a separate approved posting."
      />
      <StatGrid>
        <StatCard icon={Scale} label="Ready to reconcile" value={all.filter((r) => r.ready).length} hint={`${all.filter((r) => r.batch.status === "pending" && !r.ready).length} still awaiting verification`} />
        <StatCard icon={TriangleAlert} accent="warning" label="Open discrepancies" value={open.length} hint={`${formatGhs(open.reduce((n, r) => n + Math.abs(r.totals.difference), 0))} total difference`} />
        <StatCard icon={SearchCheck} accent="violet" label="Under your review" value={all.filter((r) => r.batch.status === "under_review" && r.batch.reviewerId === userId).length} hint={`${count("under_review")} under review in total`} />
        <StatCard icon={CheckCircle2} accent="success" label="Matched or resolved" value={count("matched") + count("resolved")} />
      </StatGrid>
      <QueueTabs
        label="Reconciliation views"
        value={view}
        onChange={setView}
        views={[
          { value: "action", label: "Needs action", count: all.filter(needsAction).length },
          { value: "awaiting", label: "Awaiting verification", count: all.filter((r) => r.batch.status === "pending" && !r.ready).length },
          { value: "all", label: "All batches", count: all.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r.batch.id}
          caption={`Reconciliation batches: ${view}`}
          resetKey={`${view}|${query}|${status}|${collector}`}
          filtered={!!(query || status || collector)}
          onResetFilters={() => {
            setQuery("")
            setStatus("")
            setCollector("")
          }}
          exportName={`reconciliation-${view}`}
          onExported={(n) => void run((s) => s.recordExport("reconciliation", `Exported reconciliation batches (${view}) CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={{ title: "Nothing in this view", description: "Batches appear when collectors hand over daily collections." }}
          initialSort={{ id: "date", desc: true }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Batch reference or collector" />
              <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(RECONCILIATION_STATUS)} allLabel="All statuses" />
              <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            </>
          }
        />
      </QueueTabs>
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? `Batch ${viewing.batch.id}` : "Reconciliation batch"}
        description={viewing ? `${collectorName(data, viewing.batch.collectorId)} · ${formatDate(viewing.batch.businessDate)}` : undefined}
        badges={
          viewing && (
            <>
              <StatusBadge status={RECONCILIATION_STATUS[viewing.batch.status]} />
              {viewing.ready && <StatusBadge status={{ label: "Ready to reconcile", tone: "primary" }} />}
              {viewing.batch.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
            </>
          )
        }
      >
        {viewing ? <BatchReview key={viewing.batch.id} data={data} row={viewing} userId={userId} /> : <RecordNotFound label="Batch" />}
      </DetailSheet>
    </>
  )
}

type Dialog = "begin" | "match" | "flag" | "resolve" | "escalate" | null

function BatchReview({ data, row, userId }: { data: BankingDataset; row: Row; userId: string }) {
  const { batch, totals } = row
  const { pending, run } = useBankingAction()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [note, setNote] = useState("")
  const [noteError, setNoteError] = useState<string | undefined>()
  const state = batchActionState(data, batch, userId)
  const txs = batch.transactionIds.map((id) => getIndex(data).txById.get(id)).filter((t) => t !== undefined)
  const exception = data.exceptions.find((e) => e.entityId === batch.id && e.status !== "resolved")
  const closed = batch.status === "matched" || batch.status === "resolved"
  const escalatable = (batch.status === "discrepancy" || batch.status === "under_review") && !batch.escalated

  const actions: { key: Exclude<Dialog, null>; label: string; icon: typeof Flag; blocked: string | null; variant: "default" | "secondary" }[] = [
    { key: "begin", label: "Begin review", icon: PlayCircle, blocked: state.begin, variant: "default" },
    { key: "match", label: "Mark as matched", icon: CheckCircle2, blocked: state.match, variant: "default" },
    { key: "flag", label: "Flag discrepancy", icon: TriangleAlert, blocked: state.flag, variant: "secondary" },
    { key: "resolve", label: "Resolve discrepancy", icon: CheckCircle2, blocked: state.resolve, variant: "default" },
  ]
  const available = actions.filter((a) => a.blocked === null)
  const explanation = actions.find((a) => a.key === (batch.status === "discrepancy" ? "begin" : batch.status === "under_review" ? "resolve" : totals.difference === 0 ? "match" : "flag"))

  async function addNote() {
    const result = await run((s) => s.addReconciliationNote(batch.id, note), "Note added", { toastError: false })
    if (result.ok) {
      setNote("")
      setNoteError(undefined)
    } else setNoteError(result.error.fields?.note ?? result.error.message)
  }

  return (
    <div className="flex flex-col gap-5">
      {!closed && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-2">
            {available.map((a) => (
              <Button key={a.key} variant={a.variant} onClick={() => setDialog(a.key)}>
                <a.icon aria-hidden="true" /> {a.label}
              </Button>
            ))}
            {escalatable && (
              <Button variant="secondary" onClick={() => setDialog("escalate")}>
                <Flag aria-hidden="true" /> Escalate
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {available.length > 0 ? "Available actions follow the reconciliation rules; amounts are never changed." : (explanation?.blocked ?? "No reconciliation action is available.")}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Declared cash" value={formatGhs(totals.declared)} />
        <MiniStat label="Approved postings" value={formatGhs(totals.approved)} />
        <MiniStat label="Difference" value={formatGhs(totals.difference)} />
        <MiniStat label="Entries" value={batch.transactionIds.length} />
      </div>
      <section className="rounded-lg border border-border bg-surface p-4 text-sm">
        <h3 className="mb-2 font-semibold">Discrepancy breakdown</h3>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
          <dt className="text-subtle-foreground">Declared minus approved</dt>
          <dd className="text-right font-semibold">{formatGhs(totals.difference)}</dd>
          <dt className="text-subtle-foreground">Explained by entries still pending verification</dt>
          <dd className="text-right">{formatGhs(totals.pending)}</dd>
          <dt className="text-subtle-foreground">Explained by rejected entries</dt>
          <dd className="text-right">{formatGhs(totals.rejected)}</dd>
          <dt className="text-subtle-foreground">Unexplained (shortfall or overage)</dt>
          <dd className={cn("text-right font-semibold", totals.unexplained !== 0 && "text-warning")}>{formatGhs(totals.unexplained)}</dd>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          A discrepancy can be resolved only when nothing is pending and the whole difference is explained by recorded rejections. An unexplained amount needs a separately approved adjustment and must be escalated.
        </p>
      </section>
      <DetailList
        items={[
          { label: "Collector", value: <RecordLink to="/officer/collectors" id={batch.collectorId}>{collectorName(data, batch.collectorId)}</RecordLink> },
          { label: "Submitted", value: formatDateTime(batch.submittedAt) },
          { label: "Reviewer", value: batch.reviewerId ? userName(data, batch.reviewerId) : "Not assigned" },
          { label: "Linked exception", value: exception ? <RecordLink to="/officer/exceptions" id={exception.id} mono>{exception.id}</RecordLink> : "None open" },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Underlying transactions ({txs.length})</h3>
        <SimpleList
          empty="No entries."
          items={txs.map((t) => ({
            key: t.id,
            primary: <span className="font-mono text-xs text-primary">{t.id}</span>,
            secondary: `${customerName(data, t.customerId)} · ${formatDateTime(t.createdAt)}${t.reviewReason ? ` · ${t.reviewReason}` : ""}`,
            trailing: (
              <span className="flex items-center gap-2">
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
                <Link to={`/officer/verification?view=${t.id}`} className={buttonVariants({ size: "sm", variant: t.status === "pending_verification" ? "default" : "secondary" })} aria-label={`${t.status === "pending_verification" ? "Review" : "View"} ${t.id}`}>
                  {t.status === "pending_verification" ? "Review" : "View"}
                </Link>
              </span>
            ),
          }))}
        />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Reconciliation notes ({batch.notes.length})</h3>
        <SimpleList empty="No notes yet." items={batch.notes.map((n) => ({ key: n.id, primary: <span className="text-sm whitespace-normal">{n.text}</span>, secondary: `${userName(data, n.authorId)} · ${formatDateTime(n.at)}` }))} />
        <form
          className="mt-3 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!pending) void addNote()
          }}
        >
          <TextareaField label="Add an investigation note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} error={noteError} description="Notes are audited and never change any amount or status." />
          <Button type="submit" variant="secondary" className="self-end" disabled={pending || note.trim().length === 0}>
            {pending ? <Spinner aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />} Add note
          </Button>
        </form>
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Approval and resolution history</h3>
        <RecordHistory data={data} ids={[batch.id]} />
      </section>
      {batch.status === "resolved" && <DemoNotice title="Resolved batch">The difference was traced to recorded outcomes. Amounts were never changed.</DemoNotice>}

      <ConfirmDialog
        open={dialog === "begin"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Begin review of ${batch.id}?`}
        description="You become the reviewing officer for this batch and for its unassigned discrepancy case. Another officer cannot take it over."
        confirmLabel="Begin review"
        onConfirm={async () => (await run((s) => s.beginReconciliationReview(batch.id), `Review of ${batch.id} started`)).ok}
      />
      <ApproveDialog
        open={dialog === "match"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Mark ${batch.id} as matched?`}
        description="Declared cash equals approved postings exactly and nothing is pending."
        summary={[
          { label: "Declared", value: formatGhs(totals.declared) },
          { label: "Approved", value: formatGhs(totals.approved) },
          { label: "Difference", value: formatGhs(totals.difference) },
          { label: "Entries", value: batch.transactionIds.length },
        ]}
        confirmLabel="Mark as matched"
        pendingLabel="Saving…"
        noteLabel="Match note (optional)"
        onConfirm={async (text) => {
          const result = await run((s) => s.markBatchMatched(batch.id, text), `${batch.id} matched`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
      <ConfirmDialog
        open={dialog === "flag"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Flag a discrepancy in ${batch.id}?`}
        description={`Declared cash differs from approved postings by ${formatGhs(totals.difference)}. A reconciliation exception is opened and the batch moves to discrepancy.`}
        confirmLabel="Flag discrepancy"
        reasonLabel="Describe the discrepancy"
        minReason={10}
        onConfirm={async (reason) => (await run((s) => s.flagBatchDiscrepancy(batch.id, reason), `Discrepancy flagged on ${batch.id}`)).ok}
      />
      <ConfirmDialog
        open={dialog === "resolve"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Resolve ${batch.id}?`}
        description={`The ${formatGhs(totals.difference)} difference is fully explained by rejected entries (${formatGhs(totals.rejected)}). Record how it was settled, for example cash returned to the customer.`}
        confirmLabel="Resolve discrepancy"
        reasonLabel="Investigation findings"
        reasonDescription="At least 20 characters. Recorded with the batch and in the audit trail."
        minReason={20}
        onConfirm={async (findings) => (await run((s) => s.resolveBatchDiscrepancy(batch.id, findings), `${batch.id} resolved`)).ok}
      />
      <EscalateDialog
        open={dialog === "escalate"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Escalate ${batch.id}?`}
        description="The batch is flagged as urgent for administrators. Its amounts and status do not change."
        onConfirm={async (category, reason) => {
          const result = await run((s) => s.escalateApproval("reconciliation", batch.id, reason, category), `${batch.id} escalated`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
    </div>
  )
}
