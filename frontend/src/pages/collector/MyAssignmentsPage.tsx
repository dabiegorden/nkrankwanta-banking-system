import { useState } from "react"
import { CalendarClock, CalendarDays, CheckCircle2, CirclePlus, ClipboardList, MapPinned, Play, TriangleAlert, UserX } from "lucide-react"
import { Link } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, optionsOf, TRANSACTION_STATUS, VISIT_OUTCOME } from "@/lib/banking-labels"
import { DAY_MS, pesewasToDecimal, startOfDay } from "@/lib/banking-rules"
import { assignmentStatus, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { assignmentWorkBlocker, PURPOSE_COLLECTION_TYPES } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs, formatTime } from "@/lib/format"
import { cn, matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, FieldAssignment } from "@/src/types/banking.types"

type View = "today" | "upcoming" | "overdue" | "completed" | "all"
const OPEN = ["assigned", "in_progress", "overdue"]

export function MyAssignmentsPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("today")
  const [query, setQuery] = useState("")
  const [purpose, setPurpose] = useState("")
  const [priority, setPriority] = useState("")
  const collectorId = collectorIdFor(data, userId)
  const today = startOfDay(now)

  // Only this collector's assignments are loaded; the filter is a second safeguard.
  const mine = data.assignments.filter((a) => a.collectorId === collectorId)
  const status = (a: FieldAssignment) => assignmentStatus(a, now)
  const inView: Record<View, (a: FieldAssignment) => boolean> = {
    today: (a) => startOfDay(a.scheduledFor) === today && status(a) !== "cancelled",
    upcoming: (a) => startOfDay(a.scheduledFor) > today && OPEN.includes(status(a)),
    overdue: (a) => status(a) === "overdue",
    completed: (a) => status(a) === "completed" || status(a) === "submitted",
    all: () => true,
  }
  const rows = mine
    .filter(inView[view])
    .filter((a) => matchesQuery(query, a.id, customerName(data, a.customerId), a.area) && (!purpose || a.purpose === purpose) && (!priority || a.priority === priority))

  const columns: DataTableColumn<FieldAssignment>[] = [
    {
      id: "ref",
      header: "Assignment",
      cell: (a) => (
        <button type="button" onClick={() => openView(a.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {a.id}
        </button>
      ),
      sortValue: (a) => a.id,
    },
    { id: "customer", header: "Customer", cell: (a) => customerName(data, a.customerId), sortValue: (a) => customerName(data, a.customerId).toLowerCase(), exportValue: (a) => customerName(data, a.customerId) },
    { id: "area", header: "Area", cell: (a) => a.area, sortValue: (a) => a.area },
    { id: "purpose", header: "Purpose", cell: (a) => ASSIGNMENT_PURPOSE[a.purpose], sortValue: (a) => a.purpose, exportValue: (a) => ASSIGNMENT_PURPOSE[a.purpose] },
    { id: "expected", header: "Expected", cell: (a) => (a.expectedAmount ? formatGhs(a.expectedAmount) : "—"), sortValue: (a) => a.expectedAmount, exportValue: (a) => pesewasToDecimal(a.expectedAmount), align: "right" },
    { id: "scheduled", header: "Scheduled", cell: (a) => <span className="tabular-nums">{formatDateTime(a.scheduledFor)}</span>, sortValue: (a) => a.scheduledFor, exportValue: (a) => formatDateTime(a.scheduledFor) },
    { id: "priority", header: "Priority", cell: (a) => <StatusBadge status={ASSIGNMENT_PRIORITY[a.priority]} />, sortValue: (a) => ["urgent", "high", "normal", "low"].indexOf(a.priority), exportValue: (a) => ASSIGNMENT_PRIORITY[a.priority].label },
    { id: "status", header: "Status", cell: (a) => <StatusBadge status={ASSIGNMENT_STATUS[status(a)]} />, sortValue: (a) => status(a), exportValue: (a) => ASSIGNMENT_STATUS[status(a)].label },
  ]

  const viewing = viewId ? mine.find((a) => a.id === viewId) : undefined
  const filtered = !!(query || purpose || priority)

  return (
    <>
      <PageHeader title="My Assignments" description="Field visits allocated to you by an administrator. You can start visits and record outcomes and collections; creating, cancelling or reassigning visits is done by administrators." />
      <StatGrid className="grid-cols-2 xl:grid-cols-5">
        <StatCard icon={ClipboardList} label="Total assigned" value={mine.filter((a) => status(a) !== "cancelled").length} hint="Excluding cancelled" />
        <StatCard icon={CalendarDays} accent="info" label="Today" value={mine.filter(inView.today).length} />
        <StatCard icon={Play} accent="violet" label="In progress" value={mine.filter((a) => status(a) === "in_progress").length} />
        <StatCard icon={CheckCircle2} accent="success" label="Completed" value={mine.filter((a) => status(a) === "completed").length} hint={`${mine.filter((a) => status(a) === "submitted").length} submitted, awaiting verification`} />
        <StatCard icon={TriangleAlert} accent="warning" label="Overdue" value={mine.filter(inView.overdue).length} className="col-span-2 sm:col-span-1" />
      </StatGrid>

      <QueueTabs
        label="Assignment views"
        value={view}
        onChange={setView}
        views={[
          { value: "today", label: "Today", count: mine.filter(inView.today).length },
          { value: "upcoming", label: "Upcoming", count: mine.filter(inView.upcoming).length },
          { value: "overdue", label: "Overdue", count: mine.filter(inView.overdue).length },
          { value: "completed", label: "Submitted & completed", count: mine.filter(inView.completed).length },
          { value: "all", label: "All", count: mine.length },
        ]}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-2 md:hidden">
            <SearchFilter value={query} onChange={setQuery} placeholder="Customer, reference or area" />
          </div>
          <AssignmentCards data={data} now={now} items={rows.slice().sort((a, b) => a.scheduledFor - b.scheduledFor)} onOpen={openView} />
          <div className="hidden md:block">
            <DataTable
              data={rows}
              columns={columns}
              getRowId={(a) => a.id}
              caption="My field assignments"
              resetKey={`${view}|${query}|${purpose}|${priority}`}
              filtered={filtered}
              onResetFilters={() => {
                setQuery("")
                setPurpose("")
                setPriority("")
              }}
              empty={{ title: "No assignments here", description: "Assignments created for you by an administrator appear automatically." }}
              initialSort={{ id: "scheduled", desc: view === "completed" || view === "all" }}
              toolbar={
                <>
                  <SearchFilter value={query} onChange={setQuery} placeholder="Customer, reference or area" />
                  <SelectFilter label="Purpose" value={purpose} onChange={setPurpose} options={optionsOf(ASSIGNMENT_PURPOSE)} allLabel="All purposes" />
                  <SelectFilter label="Priority" value={priority} onChange={setPriority} options={optionsOf(ASSIGNMENT_PRIORITY)} allLabel="Any priority" />
                </>
              }
            />
          </div>
        </div>
      </QueueTabs>

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Assignment ${viewing.id}` : "Assignment"}
        description={viewing ? `${customerName(data, viewing.customerId)} · ${ASSIGNMENT_PURPOSE[viewing.purpose]}` : undefined}
        badges={viewing && (
          <>
            <StatusBadge status={ASSIGNMENT_STATUS[status(viewing)]} />
            <StatusBadge status={ASSIGNMENT_PRIORITY[viewing.priority]} />
          </>
        )}
      >
        {viewing ? <AssignmentDetail key={viewing.id} data={data} now={now} assignment={viewing} /> : <RecordNotFound label="Assignment" />}
      </DetailSheet>
    </>
  )
}

/** Touch-friendly assignment cards for phones; the table takes over on wider screens. */
function AssignmentCards({ data, now, items, onOpen }: { data: BankingDataset; now: number; items: FieldAssignment[]; onOpen: (id: string) => void }) {
  if (items.length === 0) return <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground md:hidden">No assignments in this view.</p>
  return (
    <ul className="flex flex-col gap-3 md:hidden" aria-label="Assignments">
      {items.map((a) => (
        <li key={a.id}>
          <button type="button" onClick={() => onOpen(a.id)} className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left outline-none hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50">
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{customerName(data, a.customerId)}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">{a.id}</span>
              </span>
              <StatusBadge status={ASSIGNMENT_STATUS[assignmentStatus(a, now)]} />
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle-foreground">
              <span className="inline-flex items-center gap-1">
                <MapPinned aria-hidden="true" className="size-3.5" /> {a.area}
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <CalendarClock aria-hidden="true" className="size-3.5" /> {formatDate(a.scheduledFor)} {formatTime(a.scheduledFor)}
              </span>
              <span>{ASSIGNMENT_PURPOSE[a.purpose]}</span>
              {a.expectedAmount > 0 && <span className="tabular-nums">Expected {formatGhs(a.expectedAmount)}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function AssignmentDetail({ data, now, assignment }: { data: BankingDataset; now: number; assignment: FieldAssignment }) {
  const { pending, run } = useBankingAction()
  const status = assignmentStatus(assignment, now)
  const blocker = assignmentWorkBlocker(assignment, now)
  const takesMoney = PURPOSE_COLLECTION_TYPES[assignment.purpose].length > 0
  const visits = data.visits.filter((v) => v.assignmentId === assignment.id).sort((a, b) => b.visitedAt - a.visitedAt)
  const index = getIndex(data)
  const linked = assignment.transactionIds.map((id) => index.txById.get(id)).filter((t) => t !== undefined)
  const canStart = assignment.status === "assigned" && !blocker
  const query = `assignment=${encodeURIComponent(assignment.id)}`

  return (
    <div className="flex flex-col gap-5">
      {OPEN.includes(status) && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-2">
            {canStart && (
              <Button variant="secondary" disabled={pending} onClick={() => void run((s) => s.startFieldVisit(assignment.id), `${assignment.id} started`)}>
                {pending ? <Spinner aria-hidden="true" /> : <Play aria-hidden="true" />} Start visit
              </Button>
            )}
            {!blocker && takesMoney && (
              <Link to={`/collector/collections/new?${query}`} className={buttonVariants()}>
                <CirclePlus aria-hidden="true" /> Record collection
              </Link>
            )}
            {!blocker && (
              <Link to={`/collector/visits?${query}`} className={buttonVariants({ variant: "secondary" })}>
                <MapPinned aria-hidden="true" /> Record visit outcome
              </Link>
            )}
            {!blocker && (
              <Link to={`/collector/visits?${query}&outcome=customer_unavailable`} className={buttonVariants({ variant: "secondary" })}>
                <UserX aria-hidden="true" /> Report unsuccessful visit
              </Link>
            )}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {blocker ?? (takesMoney ? "Recording a collection submits this visit; it completes only when an officer approves the collection." : "Follow-up visits take no money. Record the outcome when you have seen the customer.")}
          </p>
        </div>
      )}
      {status === "submitted" && (
        <Alert>
          <AlertDescription>
            {linked.some((t) => t.status === "pending_verification")
              ? "Submitted. The linked collection is awaiting independent verification; the visit completes when it is approved."
              : linked.length
                ? "Submitted. The linked collection was not approved; see its status below for any correction requested."
                : "Visit outcome submitted for supervisor review. No collection was involved."}
          </AlertDescription>
        </Alert>
      )}
      {status === "cancelled" && (
        <Alert variant="destructive">
          <AlertDescription>Cancelled by an administrator: {assignment.cancellationReason ?? "no reason recorded"}. No further records can be made.</AlertDescription>
        </Alert>
      )}

      <DetailList
        items={[
          { label: "Customer", value: <RecordLink to="/collector/customers" id={assignment.customerId}>{customerName(data, assignment.customerId)}</RecordLink> },
          { label: "Area", value: assignment.area },
          { label: "Purpose", value: ASSIGNMENT_PURPOSE[assignment.purpose] },
          { label: "Expected amount", value: assignment.expectedAmount ? formatGhs(assignment.expectedAmount) : "—" },
          { label: "Scheduled", value: formatDateTime(assignment.scheduledFor) },
          { label: "Assigned by", value: `${userName(data, assignment.createdBy)} · ${formatDate(assignment.createdAt)}` },
          { label: "Last updated", value: formatDateTime(assignment.updatedAt) },
          { label: "Completion", value: status === "completed" ? "Completed — collection approved" : status === "submitted" ? "Submitted — awaiting verification or review" : status === "cancelled" ? "Cancelled" : startOfDay(assignment.scheduledFor) - startOfDay(now) > 0 ? `Starts in ${Math.round((startOfDay(assignment.scheduledFor) - startOfDay(now)) / DAY_MS)} day(s)` : "Open" },
          { label: "Instructions", value: assignment.instructions || "—", wide: true },
        ]}
      />

      <section>
        <h3 className="mb-2 text-sm font-semibold">Submitted transactions</h3>
        <SimpleList
          empty="No collection recorded for this visit."
          items={linked.map((t) => ({
            key: t.id,
            primary: <RecordLink to="/collector/transactions" id={t.id} mono>{t.id}</RecordLink>,
            secondary: `${formatDateTime(t.createdAt)}${t.correctionOf ? ` · corrects ${t.correctionOf}` : ""}`,
            trailing: (
              <span className="flex flex-col items-end gap-1">
                <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                <StatusBadge status={TRANSACTION_STATUS[t.status]} className="h-5" />
              </span>
            ),
          }))}
        />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Visit records</h3>
        <SimpleList
          empty="No visit recorded yet."
          items={visits.map((v) => ({
            key: v.id,
            primary: <span className={cn("text-sm font-medium")}>{VISIT_OUTCOME[v.outcome].label}</span>,
            secondary: `${v.id} · ${formatDateTime(v.visitedAt)}${v.followUpOn ? ` · follow-up ${formatDate(v.followUpOn)}` : ""}`,
            trailing: <span className="max-w-40 truncate text-xs text-muted-foreground">{v.notes}</span>,
          }))}
        />
      </section>
    </div>
  )
}
