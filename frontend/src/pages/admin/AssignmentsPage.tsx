import { useMemo, useState } from "react"
import { Ban, CalendarClock, CalendarPlus, CheckCircle2, Eye, MapPinned, Pencil, Repeat, TimerOff } from "lucide-react"

import { AssignmentFormDialog } from "@/components/admin/AssignmentFormDialog"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { SelectField, TextareaField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useCreateParam, useViewParam } from "@/hooks/use-view-param"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, optionsOf, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { ASSIGNMENT_TRANSITIONS, canEditAssignment, canReassignAssignment, canTransitionAssignment, DAY_MS, pesewasToDecimal } from "@/lib/banking-rules"
import { activeCollectors, assignmentStatus, collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AssignmentStatus, BankingDataset, FieldAssignment } from "@/src/types/banking.types"

type Row = { assignment: FieldAssignment; status: AssignmentStatus }

export function AssignmentsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [createRequested, clearCreate] = useCreateParam()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")
  const [priority, setPriority] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<FieldAssignment | null>(null)
  const [reassigning, setReassigning] = useState<FieldAssignment | null>(null)
  const [cancelling, setCancelling] = useState<FieldAssignment | null>(null)

  const all = useMemo<Row[]>(() => data.assignments.map((assignment) => ({ assignment, status: assignmentStatus(assignment, now) })), [data.assignments, now])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = all.filter(({ assignment: a, status: s }) => {
    return (
      matchesQuery(query, a.id, customerName(data, a.customerId), collectorName(data, a.collectorId), a.area) &&
      (!status || s === status) &&
      (!collector || a.collectorId === collector) &&
      (!priority || a.priority === priority) &&
      (Number.isNaN(fromTs) || a.scheduledFor >= fromTs) &&
      (Number.isNaN(toTs) || a.scheduledFor < toTs + DAY_MS)
    )
  })
  const count = (s: AssignmentStatus) => all.filter((r) => r.status === s).length

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.assignment.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.assignment.id}
        </button>
      ),
      sortValue: (r) => r.assignment.id,
    },
    { id: "collector", header: "Collector", cell: (r) => collectorName(data, r.assignment.collectorId), sortValue: (r) => collectorName(data, r.assignment.collectorId).toLowerCase(), exportValue: (r) => collectorName(data, r.assignment.collectorId) },
    { id: "customer", header: "Customer", cell: (r) => <RecordLink to="/admin/customers" id={r.assignment.customerId}>{customerName(data, r.assignment.customerId)}</RecordLink>, sortValue: (r) => customerName(data, r.assignment.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.assignment.customerId) },
    { id: "area", header: "Area", cell: (r) => <span className="text-subtle-foreground">{r.assignment.area}</span>, sortValue: (r) => r.assignment.area, hideable: true },
    { id: "purpose", header: "Purpose", cell: (r) => ASSIGNMENT_PURPOSE[r.assignment.purpose], sortValue: (r) => r.assignment.purpose, exportValue: (r) => ASSIGNMENT_PURPOSE[r.assignment.purpose], hideable: true },
    { id: "expected", header: "Expected", cell: (r) => (r.assignment.expectedAmount ? formatGhs(r.assignment.expectedAmount) : "—"), sortValue: (r) => r.assignment.expectedAmount, exportValue: (r) => pesewasToDecimal(r.assignment.expectedAmount), align: "right" },
    { id: "scheduled", header: "Scheduled", cell: (r) => formatDate(r.assignment.scheduledFor), sortValue: (r) => r.assignment.scheduledFor, exportValue: (r) => formatDate(r.assignment.scheduledFor) },
    { id: "priority", header: "Priority", cell: (r) => <StatusBadge status={ASSIGNMENT_PRIORITY[r.assignment.priority]} />, sortValue: (r) => ["low", "normal", "high", "urgent"].indexOf(r.assignment.priority), exportValue: (r) => r.assignment.priority },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={ASSIGNMENT_STATUS[r.status]} />, sortValue: (r) => r.status, exportValue: (r) => ASSIGNMENT_STATUS[r.status].label },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.assignment.id}
          actions={[
            { label: "View details", icon: Eye, onSelect: () => openView(r.assignment.id) },
            { label: "Edit", icon: Pencil, onSelect: () => setEditing(r.assignment), disabled: !canEditAssignment(r.status) },
            { label: "Reassign collector", icon: Repeat, onSelect: () => setReassigning(r.assignment), disabled: !canReassignAssignment(r.status) },
            { label: "Cancel visit", icon: Ban, onSelect: () => setCancelling(r.assignment), disabled: !canTransitionAssignment(r.status, "cancelled"), destructive: true, separated: true },
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.assignment.id === viewId)

  return (
    <>
      <PageHeader
        title="Field Assignment Management"
        description="Schedule and route collector visits. New assignments are stored centrally and will appear in the Collector portal."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <CalendarPlus aria-hidden="true" /> Assign field visit
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={MapPinned} label="Open visits" value={count("assigned") + count("in_progress")} hint={`${count("assigned")} assigned · ${count("in_progress")} in progress`} />
        <StatCard icon={TimerOff} accent="warning" label="Overdue" value={count("overdue")} hint="Scheduled date passed, not started" />
        <StatCard icon={CalendarClock} accent="violet" label="Submitted" value={count("submitted")} hint="Collection awaiting verification" />
        <StatCard icon={CheckCircle2} accent="success" label="Completed" value={count("completed")} />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.assignment.id}
        caption="Field assignments"
        resetKey={`${query}|${status}|${collector}|${priority}|${from}|${to}`}
        filtered={!!(query || status || collector || priority || from || to)}
        onResetFilters={() => {
          setQuery("")
          setStatus("")
          setCollector("")
          setPriority("")
          setFrom("")
          setTo("")
        }}
        exportName="field-assignments"
        onExported={(n) => void run((s) => s.recordExport("assignment", "Exported field assignments CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No field assignments", description: "Assign the first field visit." }}
        initialSort={{ id: "scheduled", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference, customer, collector or area" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(ASSIGNMENT_STATUS)} allLabel="All statuses" />
            <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            <SelectFilter label="Priority" value={priority} onChange={setPriority} options={optionsOf(ASSIGNMENT_PRIORITY)} allLabel="Any priority" />
            <DateFilter label="Scheduled from" value={from} onChange={setFrom} />
            <DateFilter label="Scheduled to" value={to} onChange={setTo} />
          </>
        }
      />

      <AssignmentFormDialog
        open={creating || createRequested}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
            clearCreate()
          }
        }}
        onSaved={(a) => openView(a.id)}
      />
      <AssignmentFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} assignment={editing ?? undefined} />
      <ReassignDialog assignment={reassigning} onClose={() => setReassigning(null)} />
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={`Cancel ${cancelling?.id ?? "visit"}?`}
        description="Cancelled visits stay in the history and cannot be reopened. Create a new assignment if the visit is still needed."
        confirmLabel="Cancel visit"
        destructive
        reasonLabel="Cancellation reason"
        onConfirm={async (reason) => (cancelling ? (await run((s) => s.cancelAssignment(cancelling.id, reason), `${cancelling.id} cancelled`)).ok : false)}
      />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Field visit ${viewing.assignment.id}` : "Field visit"}
        description={viewing ? `${customerName(data, viewing.assignment.customerId)} · ${viewing.assignment.area}` : undefined}
        badges={
          viewing && (
            <>
              <StatusBadge status={ASSIGNMENT_STATUS[viewing.status]} />
              <StatusBadge status={ASSIGNMENT_PRIORITY[viewing.assignment.priority]} />
            </>
          )
        }
        actions={
          viewing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(viewing.assignment)} disabled={!canEditAssignment(viewing.status)}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              <Button variant="secondary" onClick={() => setReassigning(viewing.assignment)} disabled={!canReassignAssignment(viewing.status)}>
                <Repeat aria-hidden="true" /> Reassign
              </Button>
              <Button variant="destructive" onClick={() => setCancelling(viewing.assignment)} disabled={!canTransitionAssignment(viewing.status, "cancelled")}>
                <Ban aria-hidden="true" /> Cancel
              </Button>
            </>
          )
        }
      >
        {viewing ? <AssignmentDetails data={data} row={viewing} /> : <RecordNotFound label="Field assignment" />}
      </DetailSheet>
    </>
  )
}

function AssignmentDetails({ data, row }: { data: BankingDataset; row: Row }) {
  const a = row.assignment
  const txs = a.transactionIds.map((id) => getIndex(data).txById.get(id)).filter((t) => t !== undefined)
  const history = data.auditEvents.filter((e) => e.entityId === a.id).sort((x, y) => y.at - x.at)
  const next = ASSIGNMENT_TRANSITIONS[row.status]
  return (
    <div className="flex flex-col gap-5">
      <DetailList
        items={[
          { label: "Collector", value: <RecordLink to="/admin/collectors" id={a.collectorId}>{collectorName(data, a.collectorId)}</RecordLink> },
          { label: "Customer", value: <RecordLink to="/admin/customers" id={a.customerId}>{customerName(data, a.customerId)}</RecordLink> },
          { label: "Purpose", value: ASSIGNMENT_PURPOSE[a.purpose] },
          { label: "Expected amount", value: a.expectedAmount ? formatGhs(a.expectedAmount) : "Not applicable" },
          { label: "Scheduled", value: formatDateTime(a.scheduledFor) },
          { label: "Created", value: `${formatDateTime(a.createdAt)} by ${userName(data, a.createdBy)}` },
          { label: "Instructions", value: a.instructions || "None", wide: true },
          ...(a.cancellationReason ? [{ label: "Cancellation reason", value: a.cancellationReason, wide: true }] : []),
          {
            label: "Allowed next statuses",
            value: next.length ? next.map((s) => ASSIGNMENT_STATUS[s].label).join(", ") : "None — this is a final status",
            wide: true,
          },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Linked collections</h3>
        <SimpleList
          empty="No collection has been submitted for this visit yet."
          items={txs.map((t) => ({
            key: t.id,
            primary: <RecordLink to="/admin/transactions" id={t.id} mono>{t.id}</RecordLink>,
            secondary: formatDateTime(t.createdAt),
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
        <h3 className="mb-2 text-sm font-semibold">History</h3>
        <SimpleList empty="No history." items={history.map((e) => ({ key: e.id, primary: <span className="text-sm">{e.description}</span>, secondary: `${e.actorName} · ${formatDateTime(e.at)}` }))} />
      </section>
    </div>
  )
}

function ReassignDialog({ assignment, onClose }: { assignment: FieldAssignment | null; onClose: () => void }) {
  return assignment ? <ReassignForm assignment={assignment} onClose={onClose} /> : null
}

function ReassignForm({ assignment, onClose }: { assignment: FieldAssignment; onClose: () => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [collectorId, setCollectorId] = useState("")
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const options = activeCollectors(data)
    .filter((c) => c.id !== assignment.collectorId)
    .map((c) => ({ value: c.id, label: `${collectorName(data, c.id)} · ${c.area}${c.area === assignment.area ? " (same area)" : ""}` }))

  async function submit() {
    const result = await run((s) => s.reassignAssignment(assignment.id, collectorId, reason), `${assignment.id} reassigned to ${collectorName(data, collectorId)}`, { toastError: false })
    if (result.ok) onClose()
    else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Reassign ${assignment.id}`}
      description={`Currently with ${collectorName(data, assignment.collectorId)}. Only active collectors are listed.`}
      submitLabel="Reassign"
      pending={pending}
      error={formError}
      onSubmit={submit}
    >
      <SelectField label="New collector" required value={collectorId} onChange={(e) => setCollectorId(e.target.value)} options={options} placeholder="Select an active collector" error={errors.collectorId} />
      <TextareaField label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} maxLength={500} description="Recorded in the audit trail." />
    </FormDialog>
  )
}
