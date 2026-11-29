import { useMemo, useState } from "react"
import { CheckCircle2, Eye, MessageSquarePlus, Scale, SearchCheck, TriangleAlert, UserCheck } from "lucide-react"

import { AssignReviewerDialog, type ReviewTarget } from "@/components/admin/AssignReviewerDialog"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { TextareaField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf, RECONCILIATION_STATUS, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { pesewasToDecimal, type BatchTotals } from "@/lib/banking-rules"
import { batchTotals, collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { cn, matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, ReconciliationBatch } from "@/src/types/banking.types"

type Row = { batch: ReconciliationBatch; totals: BatchTotals }

const reviewable = (b: ReconciliationBatch) => b.status === "discrepancy" || b.status === "under_review"

export function ReconciliationPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null)

  const all = useMemo<Row[]>(() => data.reconciliations.map((batch) => ({ batch, totals: batchTotals(data, batch) })), [data])
  const rows = all.filter(
    (r) => matchesQuery(query, r.batch.id, collectorName(data, r.batch.collectorId)) && (!status || r.batch.status === status) && (!collector || r.batch.collectorId === collector)
  )

  function targetFor(batch: ReconciliationBatch): ReviewTarget {
    return { itemType: "reconciliation", id: batch.id, makerId: getIndex(data).collectorsById.get(batch.collectorId)?.userId ?? "", reviewerId: batch.reviewerId }
  }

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
    { id: "date", header: "Business date", cell: (r) => formatDate(r.batch.businessDate), sortValue: (r) => r.batch.businessDate, exportValue: (r) => formatDate(r.batch.businessDate) },
    { id: "collector", header: "Collector", cell: (r) => collectorName(data, r.batch.collectorId), sortValue: (r) => collectorName(data, r.batch.collectorId).toLowerCase(), exportValue: (r) => collectorName(data, r.batch.collectorId) },
    { id: "entries", header: "Entries", cell: (r) => r.batch.transactionIds.length, sortValue: (r) => r.batch.transactionIds.length, align: "right", hideable: true },
    { id: "declared", header: "Declared", cell: (r) => formatGhs(r.totals.declared), sortValue: (r) => r.totals.declared, exportValue: (r) => pesewasToDecimal(r.totals.declared), align: "right" },
    { id: "approved", header: "Approved", cell: (r) => formatGhs(r.totals.approved), sortValue: (r) => r.totals.approved, exportValue: (r) => pesewasToDecimal(r.totals.approved), align: "right" },
    {
      id: "difference",
      header: "Difference",
      cell: (r) => <span className={cn("font-semibold", r.totals.difference !== 0 && r.batch.status !== "pending" && "text-warning")}>{formatGhs(r.totals.difference)}</span>,
      sortValue: (r) => Math.abs(r.totals.difference),
      exportValue: (r) => pesewasToDecimal(r.totals.difference),
      align: "right",
    },
    { id: "reviewer", header: "Reviewing officer", cell: (r) => <span className="text-subtle-foreground">{userName(data, r.batch.reviewerId)}</span>, sortValue: (r) => userName(data, r.batch.reviewerId), exportValue: (r) => userName(data, r.batch.reviewerId), hideable: true },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={RECONCILIATION_STATUS[r.batch.status]} />
          {r.batch.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
        </span>
      ),
      sortValue: (r) => r.batch.status,
      exportValue: (r) => RECONCILIATION_STATUS[r.batch.status].label,
    },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.batch.id}
          actions={[
            { label: "View batch", icon: Eye, onSelect: () => openView(r.batch.id) },
            { label: "Add note", icon: MessageSquarePlus, onSelect: () => openView(r.batch.id) },
            { label: r.batch.reviewerId ? "Reassign reviewer" : "Assign for review", icon: UserCheck, onSelect: () => setReviewTarget(targetFor(r.batch)), disabled: !reviewable(r.batch) },
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.batch.id === viewId)
  const count = (s: ReconciliationBatch["status"]) => all.filter((r) => r.batch.status === s).length

  return (
    <>
      <PageHeader
        title="Reconciliation"
        description="Daily collection batches: cash declared by each collector against independently approved postings. Differences are calculated, never adjusted."
      />
      <StatGrid>
        <StatCard icon={Scale} label="Batches (last 30 days)" value={all.length} hint={`${count("pending")} still pending verification`} />
        <StatCard icon={CheckCircle2} accent="success" label="Matched" value={count("matched")} hint={`${count("resolved")} resolved after review`} />
        <StatCard icon={TriangleAlert} accent="warning" label="Discrepancies" value={count("discrepancy")} hint={formatGhs(all.filter((r) => reviewable(r.batch)).reduce((n, r) => n + Math.abs(r.totals.difference), 0)) + " total difference"} />
        <StatCard icon={SearchCheck} accent="violet" label="Under review" value={count("under_review")} />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.batch.id}
        caption="Reconciliation batches"
        resetKey={`${query}|${status}|${collector}`}
        filtered={!!(query || status || collector)}
        onResetFilters={() => {
          setQuery("")
          setStatus("")
          setCollector("")
        }}
        exportName="reconciliation"
        onExported={(n) => void run((s) => s.recordExport("reconciliation", "Exported reconciliation batches CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No batches", description: "Batches are created when collectors hand over daily collections." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Batch reference or collector" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(RECONCILIATION_STATUS)} allLabel="All statuses" />
            <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
          </>
        }
      />
      <AssignReviewerDialog target={reviewTarget} onClose={() => setReviewTarget(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? `Batch ${viewing.batch.id}` : "Reconciliation batch"}
        description={viewing ? `${collectorName(data, viewing.batch.collectorId)} · ${formatDate(viewing.batch.businessDate)}` : undefined}
        badges={viewing && <StatusBadge status={RECONCILIATION_STATUS[viewing.batch.status]} />}
        actions={
          viewing &&
          reviewable(viewing.batch) && (
            <Button variant="secondary" onClick={() => setReviewTarget(targetFor(viewing.batch))}>
              <UserCheck aria-hidden="true" /> {viewing.batch.reviewerId ? "Reassign reviewer" : "Assign for review"}
            </Button>
          )
        }
      >
        {viewing ? <BatchDetails key={viewing.batch.id} data={data} row={viewing} /> : <RecordNotFound label="Batch" />}
      </DetailSheet>
    </>
  )
}

function BatchDetails({ data, row }: { data: BankingDataset; row: Row }) {
  const { batch, totals } = row
  const { pending, run } = useBankingAction()
  const [note, setNote] = useState("")
  const [noteError, setNoteError] = useState<string | undefined>()
  const txs = batch.transactionIds.map((id) => getIndex(data).txById.get(id)).filter((t) => t !== undefined)
  const unexplained = totals.declared - totals.approved - totals.pending - totals.rejected

  async function addNote() {
    const result = await run((s) => s.addReconciliationNote(batch.id, note), "Note added", { toastError: false })
    if (result.ok) {
      setNote("")
      setNoteError(undefined)
    } else setNoteError(result.error.fields?.note ?? result.error.message)
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Declared cash" value={formatGhs(totals.declared)} />
        <MiniStat label="Approved postings" value={formatGhs(totals.approved)} />
        <MiniStat label="Difference" value={formatGhs(totals.difference)} />
        <MiniStat label="Entries" value={batch.transactionIds.length} />
      </div>
      <section className="rounded-lg border border-border bg-surface p-4 text-sm">
        <h3 className="mb-2 font-semibold">How the difference is made up</h3>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
          <dt className="text-subtle-foreground">Still pending verification</dt>
          <dd className="text-right">{formatGhs(totals.pending)}</dd>
          <dt className="text-subtle-foreground">Rejected during verification</dt>
          <dd className="text-right">{formatGhs(totals.rejected)}</dd>
          <dt className="text-subtle-foreground">Unexplained (shortfall or overage)</dt>
          <dd className={cn("text-right font-semibold", unexplained !== 0 && "text-warning")}>{formatGhs(unexplained)}</dd>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          Calculated from linked records. Amounts are never changed to force a match; financial discrepancies are resolved through officer review.
        </p>
      </section>
      <DetailList
        items={[
          { label: "Collector", value: <RecordLink to="/admin/collectors" id={batch.collectorId}>{collectorName(data, batch.collectorId)}</RecordLink> },
          { label: "Submitted", value: formatDateTime(batch.submittedAt) },
          { label: "Reviewing officer", value: batch.reviewerId ? userName(data, batch.reviewerId) : "Not assigned" },
          { label: "Escalated", value: batch.escalated ? "Yes" : "No" },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Collections in this batch</h3>
        <SimpleList
          empty="No entries."
          items={txs.map((t) => ({
            key: t.id,
            primary: <RecordLink to="/admin/transactions" id={t.id} mono>{t.id}</RecordLink>,
            secondary: `${customerName(data, t.customerId)} · ${formatDateTime(t.createdAt)}`,
            trailing: (
              <span className="flex flex-col items-end gap-1">
                <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                <StatusBadge status={TRANSACTION_STATUS[t.status]} />
              </span>
            ),
          }))}
        />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Administrative notes ({batch.notes.length})</h3>
        <SimpleList
          empty="No notes yet."
          items={batch.notes.map((n) => ({ key: n.id, primary: <span className="text-sm whitespace-normal">{n.text}</span>, secondary: `${userName(data, n.authorId)} · ${formatDateTime(n.at)}` }))}
        />
        <form
          className="mt-3 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!pending) void addNote()
          }}
        >
          <TextareaField label="Add a note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} error={noteError} description="Notes are audited and do not change any amount." />
          <Button type="submit" variant="secondary" className="self-end" disabled={pending || note.trim().length === 0}>
            {pending ? <Spinner aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />}
            Add note
          </Button>
        </form>
      </section>
      <DemoNotice title="Resolution belongs to officer review">Matching or resolving a discrepancy is an officer decision in Phase 4. Administrators can annotate, assign and escalate.</DemoNotice>
    </div>
  )
}
