import { useMemo, useState } from "react"
import { CalendarClock, CircleCheck, ClipboardList, Flag, MapPinned, MessageSquarePlus, RotateCcw, TriangleAlert } from "lucide-react"
import { Link } from "react-router"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { TextareaField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { RecordHistory } from "@/components/dashboard/RecordHistory"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, optionsOf, TRANSACTION_STATUS, VISIT_OUTCOME } from "@/lib/banking-labels"
import { assignmentReviewState } from "@/lib/banking-workflow"
import { pesewasToDecimal } from "@/lib/banking-rules"
import { activeCollectors, assignmentStatus, collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AssignmentStatus, BankingDataset, FieldAssignment } from "@/src/types/banking.types"

type View = "attention" | "upcoming" | "all"
type Row = { assignment: FieldAssignment; status: AssignmentStatus }

const PRIORITY_RANK = { low: 0, normal: 1, high: 2, urgent: 3 }
const OPEN: AssignmentStatus[] = ["assigned", "in_progress", "overdue", "submitted"]

export function FieldAssignmentsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("attention")
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")
  const [priority, setPriority] = useState("")
  const [purpose, setPurpose] = useState("")

  const all = useMemo<Row[]>(() => data.assignments.map((assignment) => ({ assignment, status: assignmentStatus(assignment, now) })), [data.assignments, now])
  const inView = (r: Row) => (view === "attention" ? r.status === "overdue" || r.status === "submitted" : view === "upcoming" ? r.status === "assigned" || r.status === "in_progress" : true)
  const rows = all.filter(
    (r) =>
      inView(r) &&
      matchesQuery(query, r.assignment.id, customerName(data, r.assignment.customerId), collectorName(data, r.assignment.collectorId), r.assignment.area) &&
      (!status || r.status === status) &&
      (!collector || r.assignment.collectorId === collector) &&
      (!priority || r.assignment.priority === priority) &&
      (!purpose || r.assignment.purpose === purpose)
  )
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
    { id: "customer", header: "Customer", cell: (r) => customerName(data, r.assignment.customerId), sortValue: (r) => customerName(data, r.assignment.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.assignment.customerId) },
    { id: "area", header: "Area", cell: (r) => <span className="text-subtle-foreground">{r.assignment.area}</span>, sortValue: (r) => r.assignment.area, hideable: true },
    { id: "purpose", header: "Visit purpose", cell: (r) => ASSIGNMENT_PURPOSE[r.assignment.purpose], sortValue: (r) => r.assignment.purpose, exportValue: (r) => ASSIGNMENT_PURPOSE[r.assignment.purpose], hideable: true },
    { id: "expected", header: "Expected", cell: (r) => (r.assignment.expectedAmount ? formatGhs(r.assignment.expectedAmount) : "—"), sortValue: (r) => r.assignment.expectedAmount, exportValue: (r) => pesewasToDecimal(r.assignment.expectedAmount), align: "right" },
    { id: "scheduled", header: "Scheduled", cell: (r) => formatDate(r.assignment.scheduledFor), sortValue: (r) => r.assignment.scheduledFor, exportValue: (r) => formatDate(r.assignment.scheduledFor) },
    { id: "priority", header: "Priority", cell: (r) => <StatusBadge status={ASSIGNMENT_PRIORITY[r.assignment.priority]} />, sortValue: (r) => PRIORITY_RANK[r.assignment.priority], exportValue: (r) => r.assignment.priority },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={ASSIGNMENT_STATUS[r.status]} />, sortValue: (r) => r.status, exportValue: (r) => ASSIGNMENT_STATUS[r.status].label },
  ]

  const viewing = all.find((r) => r.assignment.id === viewId)

  return (
    <>
      <PageHeader
        title="Field Assignments"
        description="Supervise scheduled visits: monitor overdue work, review submitted visit outcomes and linked collections, add supervisor notes and escalate issues. Scheduling and reassignment stay with administrators; visits are recorded by collectors."
      />
      <StatGrid>
        <StatCard icon={MapPinned} label="Open visits" value={all.filter((r) => OPEN.includes(r.status)).length} hint={`${count("assigned")} assigned · ${count("in_progress")} in progress`} />
        <StatCard icon={TriangleAlert} accent="warning" label="Overdue" value={count("overdue")} hint="Scheduled day passed without a visit" />
        <StatCard icon={ClipboardList} accent="info" label="Submitted for review" value={count("submitted")} hint="Visit outcomes and collections awaiting review" />
        <StatCard icon={CircleCheck} accent="success" label="Completed" value={count("completed")} />
      </StatGrid>
      <QueueTabs
        label="Assignment views"
        value={view}
        onChange={setView}
        views={[
          { value: "attention", label: "Needs attention", count: count("overdue") + count("submitted") },
          { value: "upcoming", label: "Scheduled", count: count("assigned") + count("in_progress") },
          { value: "all", label: "All visits", count: all.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r.assignment.id}
          caption={`Field assignments: ${view}`}
          resetKey={`${view}|${query}|${status}|${collector}|${priority}|${purpose}`}
          filtered={!!(query || status || collector || priority || purpose)}
          onResetFilters={() => {
            setQuery("")
            setStatus("")
            setCollector("")
            setPriority("")
            setPurpose("")
          }}
          exportName={`field-assignments-${view}`}
          onExported={(n) => void run((s) => s.recordExport("assignment", `Exported field assignments (${view}) CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={{ title: "No visits in this view", description: "Field visits are scheduled by administrators." }}
          initialSort={{ id: "scheduled", desc: view === "all" }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Reference, customer, collector or area" />
              <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(ASSIGNMENT_STATUS)} allLabel="All statuses" />
              <SelectFilter label="Collector" value={collector} onChange={setCollector} options={activeCollectors(data).map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
              <SelectFilter label="Priority" value={priority} onChange={setPriority} options={optionsOf(ASSIGNMENT_PRIORITY)} allLabel="Any priority" />
              <SelectFilter label="Purpose" value={purpose} onChange={setPurpose} options={optionsOf(ASSIGNMENT_PURPOSE)} allLabel="Any purpose" />
            </>
          }
        />
      </QueueTabs>
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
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
      >
        {viewing ? <AssignmentDetails key={viewing.assignment.id} data={data} row={viewing} now={now} /> : <RecordNotFound label="Field visit" />}
      </DetailSheet>
    </>
  )
}

function AssignmentDetails({ data, row, now }: { data: BankingDataset; row: Row; now: number }) {
  const { assignment: a, status } = row
  const { pending, run } = useBankingAction()
  const [note, setNote] = useState("")
  const [noteError, setNoteError] = useState<string | undefined>()
  const [escalating, setEscalating] = useState(false)
  const [reviewing, setReviewing] = useState<"complete" | "follow_up" | null>(null)
  const review = status === "submitted" ? assignmentReviewState(data, a, now) : null
  const visits = data.visits.filter((v) => v.assignmentId === a.id).sort((x, y) => y.visitedAt - x.visitedAt)
  const linked = a.transactionIds.map((id) => getIndex(data).txById.get(id)).filter((t) => t !== undefined)
  const openException = data.exceptions.find((e) => e.entityId === a.id && e.status !== "resolved")
  const closed = status === "completed" || status === "cancelled"

  async function addNote() {
    const result = await run((s) => s.addAssignmentNote(a.id, note), "Supervisor note added", { toastError: false })
    if (result.ok) {
      setNote("")
      setNoteError(undefined)
    } else setNoteError(result.error.fields?.note ?? result.error.message)
  }

  return (
    <div className="flex flex-col gap-5">
      {!closed && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3">
          <Button variant="secondary" onClick={() => setEscalating(true)} disabled={openException?.status === "escalated"}>
            <Flag aria-hidden="true" /> {openException?.status === "escalated" ? "Escalated" : "Escalate issue"}
          </Button>
          {openException && (
            <Link to={`/officer/exceptions?view=${openException.id}`} className={buttonVariants({ variant: "ghost" })}>
              Open exception {openException.id}
            </Link>
          )}
          {review && !review.blocker && (
            <>
              {review.canComplete && (
                <Button onClick={() => setReviewing("complete")}>
                  <CircleCheck aria-hidden="true" /> Complete visit
                </Button>
              )}
              <Button variant="secondary" onClick={() => setReviewing("follow_up")}>
                <RotateCcw aria-hidden="true" /> Return for follow-up
              </Button>
            </>
          )}
          <p className="w-full text-xs text-muted-foreground">
            {review?.blocker ??
              (review
                ? review.canComplete
                  ? "Review the recorded outcome below, then complete the visit or return it for follow-up."
                  : "No collection on this visit was approved, so it cannot be completed. Return it for follow-up; administrators may then reassign or cancel it."
                : "Officers cannot cancel or reassign visits. Collection visits complete when their submitted collections are approved.")}
          </p>
        </div>
      )}
      <DetailList
        items={[
          { label: "Collector", value: <RecordLink to="/officer/collectors" id={a.collectorId}>{collectorName(data, a.collectorId)}</RecordLink> },
          { label: "Customer", value: <RecordLink to="/officer/customers" id={a.customerId}>{customerName(data, a.customerId)}</RecordLink> },
          { label: "Purpose", value: ASSIGNMENT_PURPOSE[a.purpose] },
          { label: "Expected amount", value: a.expectedAmount ? formatGhs(a.expectedAmount) : "No collection expected" },
          { label: "Scheduled", value: formatDateTime(a.scheduledFor) },
          { label: "Created by", value: `${userName(data, a.createdBy)} · ${formatDate(a.createdAt)}` },
          { label: "Instructions", value: a.instructions || "—", wide: true },
          ...(a.cancellationReason ? [{ label: "Cancellation reason", value: a.cancellationReason, wide: true }] : []),
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Recorded visits ({visits.length})</h3>
        <SimpleList
          empty="No visit outcome recorded yet."
          items={visits.map((v) => ({
            key: v.id,
            primary: <span className="text-sm whitespace-normal">{v.notes || "No notes recorded."}</span>,
            secondary: `${v.id} · ${formatDateTime(v.visitedAt)}${v.followUpOn ? ` · follow-up ${formatDate(v.followUpOn)}` : ""}`,
            trailing: <StatusBadge status={VISIT_OUTCOME[v.outcome]} />,
          }))}
        />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Submitted collections ({linked.length})</h3>
        <SimpleList
          empty="No collection submitted for this visit."
          items={linked.map((t) => ({
            key: t.id,
            primary: <span className="font-mono text-xs text-primary">{t.id}</span>,
            secondary: `${formatDateTime(t.createdAt)} · ${formatGhs(t.amount)}`,
            trailing: (
              <span className="flex items-center gap-2">
                <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                <Link to={`/officer/verification?view=${t.id}`} className={buttonVariants({ size: "sm", variant: t.status === "pending_verification" ? "default" : "secondary" })} aria-label={`${t.status === "pending_verification" ? "Review" : "View"} ${t.id}`}>
                  {t.status === "pending_verification" ? "Review" : "View"}
                </Link>
              </span>
            ),
          }))}
        />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Supervisor notes ({a.notes.length})</h3>
        <SimpleList empty="No notes yet." items={a.notes.map((n) => ({ key: n.id, primary: <span className="text-sm whitespace-normal">{n.text}</span>, secondary: `${userName(data, n.authorId)} · ${formatDateTime(n.at)}` }))} />
        <form
          className="mt-3 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!pending) void addNote()
          }}
        >
          <TextareaField label="Add a supervisor note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} error={noteError} description="Audited. Notes never change the visit status." />
          <Button type="submit" variant="secondary" className="self-end" disabled={pending || !note.trim()}>
            {pending ? <Spinner aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />} Add note
          </Button>
        </form>
      </section>
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <CalendarClock aria-hidden="true" className="size-4 text-primary" /> History
        </h3>
        <RecordHistory data={data} ids={[a.id]} />
      </section>
      <ConfirmDialog
        open={escalating}
        onOpenChange={setEscalating}
        title={`Escalate ${a.id}?`}
        description={openException ? `Exception ${openException.id} is escalated and its severity raised.` : "An exception case is opened and administrators and officers are notified. The visit itself is not changed."}
        confirmLabel="Escalate"
        reasonLabel="What is unresolved"
        minReason={10}
        onConfirm={async (reason) => (await run((s) => s.escalateAssignment(a.id, reason), `${a.id} escalated`)).ok}
      />
      <ConfirmDialog
        open={reviewing !== null}
        onOpenChange={(open) => !open && setReviewing(null)}
        title={reviewing === "complete" ? `Complete ${a.id}?` : `Return ${a.id} for follow-up?`}
        description={
          reviewing === "complete"
            ? "Confirms the visit purpose was satisfied. No money is recorded; the review is audited and the collector is notified."
            : "The visit returns to in progress so the collector can revisit it, or an administrator can reassign or cancel it. Rejected collections stay rejected."
        }
        confirmLabel={reviewing === "complete" ? "Complete visit" : "Return for follow-up"}
        reasonLabel="Review notes"
        minReason={10}
        onConfirm={async (note) => (await run((s) => s.reviewAssignment(a.id, reviewing ?? "follow_up", note), reviewing === "complete" ? `${a.id} completed` : `${a.id} returned for follow-up`)).ok}
      />
    </div>
  )
}
