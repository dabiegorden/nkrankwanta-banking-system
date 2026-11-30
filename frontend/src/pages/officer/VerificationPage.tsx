import { useMemo, useState } from "react"
import { BadgeCheck, Clock3, Coins, Hourglass, XCircle } from "lucide-react"

import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { TransactionReviewSheet } from "@/components/officer/TransactionReviewSheet"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { ASSIGNMENT_PRIORITY, optionsOf, REVIEW_STANDING, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, maskAccountNumber, pesewasToDecimal, startOfDay } from "@/lib/banking-rules"
import { activeOfficerUsers, collectorName, customerName, getIndex, pendingItems, userName } from "@/lib/banking-selectors"
import { reviewStanding, type ReviewStanding } from "@/lib/banking-workflow"
import { formatDateTime, formatDuration, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AssignmentPriority, Transaction } from "@/src/types/banking.types"

type View = "mine" | "unassigned" | "pending" | "completed"
type Row = { tx: Transaction; standing: ReviewStanding; priority: AssignmentPriority | null; elapsedMs: number }

const PRIORITY_RANK: Record<AssignmentPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 }

export function VerificationPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("mine")
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [collector, setCollector] = useState("")
  const [reviewer, setReviewer] = useState("")
  const [priority, setPriority] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")

  const { pending, completed } = useMemo(() => {
    const priorities = new Map(pendingItems(data, now).filter((p) => p.itemType === "transaction").map((p) => [p.id, p.priority]))
    const pendingRows: Row[] = []
    const completedRows: Row[] = []
    for (const tx of data.transactions) {
      if (tx.status === "pending_verification") {
        pendingRows.push({ tx, standing: reviewStanding(tx.initiatedBy, tx.assignedReviewerId, userId), priority: priorities.get(tx.id) ?? "low", elapsedMs: now - tx.createdAt })
      } else if (tx.reviewedAt) {
        completedRows.push({ tx, standing: reviewStanding(tx.initiatedBy, tx.reviewedBy, userId), priority: null, elapsedMs: tx.reviewedAt - tx.createdAt })
      }
    }
    return { pending: pendingRows, completed: completedRows }
  }, [data, now, userId])

  const byView: Record<View, Row[]> = {
    mine: pending.filter((r) => r.standing === "assigned_to_me"),
    unassigned: pending.filter((r) => r.standing === "unassigned"),
    pending,
    completed,
  }
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = byView[view].filter(
    ({ tx, priority: p }) =>
      matchesQuery(query, tx.id, customerName(data, tx.customerId), tx.customerId, userName(data, tx.initiatedBy)) &&
      (!type || tx.type === type) &&
      (!collector || tx.collectorId === collector) &&
      (!reviewer || (reviewer === "unassigned" ? !tx.assignedReviewerId && !tx.reviewedBy : (tx.reviewedBy ?? tx.assignedReviewerId) === reviewer)) &&
      (!priority || p === priority) &&
      (Number.isNaN(fromTs) || tx.createdAt >= fromTs) &&
      (Number.isNaN(toTs) || tx.createdAt < toTs + DAY_MS)
  )

  const today = startOfDay(now)
  const decidedToday = completed.filter((r) => r.tx.reviewedAt! >= today)
  const approvedToday = decidedToday.filter((r) => r.tx.status !== "rejected")
  const rejectedToday = decidedToday.filter((r) => r.tx.status === "rejected")
  const overdue = pending.filter((r) => r.elapsedMs > DAY_MS)
  const { accountsById } = getIndex(data)
  const isCompleted = view === "completed"

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.tx.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.tx.id}
        </button>
      ),
      sortValue: (r) => r.tx.id,
    },
    { id: "customer", header: "Customer", cell: (r) => customerName(data, r.tx.customerId), sortValue: (r) => customerName(data, r.tx.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.tx.customerId) },
    {
      id: "account",
      header: "Account",
      cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{maskAccountNumber(accountsById.get(r.tx.accountId)?.accountNumber ?? "")}</span>,
      sortValue: (r) => r.tx.accountId,
      exportValue: (r) => maskAccountNumber(accountsById.get(r.tx.accountId)?.accountNumber ?? ""),
      hideable: true,
    },
    { id: "type", header: "Type", cell: (r) => TRANSACTION_TYPE[r.tx.type], sortValue: (r) => r.tx.type, exportValue: (r) => TRANSACTION_TYPE[r.tx.type] },
    {
      id: "submitter",
      header: "Collector / initiated by",
      cell: (r) => <span className="text-subtle-foreground">{r.tx.collectorId ? collectorName(data, r.tx.collectorId) : userName(data, r.tx.initiatedBy)}</span>,
      sortValue: (r) => userName(data, r.tx.initiatedBy).toLowerCase(),
      exportValue: (r) => userName(data, r.tx.initiatedBy),
      hideable: true,
    },
    {
      id: "amount",
      header: "Amount",
      cell: (r) => (
        <span className="font-semibold">
          {r.tx.direction === "debit" ? "−" : ""}
          {formatGhs(r.tx.amount)}
        </span>
      ),
      sortValue: (r) => r.tx.amount,
      exportValue: (r) => pesewasToDecimal(r.tx.direction === "debit" ? -r.tx.amount : r.tx.amount),
      align: "right",
    },
    { id: "submitted", header: "Submitted", cell: (r) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(r.tx.createdAt)}</span>, sortValue: (r) => r.tx.createdAt, exportValue: (r) => formatDateTime(r.tx.createdAt), hideable: true },
    {
      id: "reviewer",
      header: isCompleted ? "Decided by" : "Assigned reviewer",
      cell: (r) => {
        const id = r.tx.reviewedBy ?? r.tx.assignedReviewerId
        return id ? <span className="text-subtle-foreground">{id === userId ? "You" : userName(data, id)}</span> : <span className="text-info">Unassigned</span>
      },
      sortValue: (r) => userName(data, r.tx.reviewedBy ?? r.tx.assignedReviewerId).toLowerCase(),
      exportValue: (r) => userName(data, r.tx.reviewedBy ?? r.tx.assignedReviewerId),
      hideable: true,
    },
    {
      id: "elapsed",
      header: isCompleted ? "Turnaround" : "Waiting",
      cell: (r) => <span className={!isCompleted && r.elapsedMs > DAY_MS ? "font-semibold text-warning" : ""}>{formatDuration(r.elapsedMs)}</span>,
      sortValue: (r) => r.elapsedMs,
      exportValue: (r) => formatDuration(r.elapsedMs),
    },
    ...(isCompleted
      ? []
      : [
          {
            id: "priority",
            header: "Priority",
            cell: (r: Row) => (r.priority ? <StatusBadge status={ASSIGNMENT_PRIORITY[r.priority]} /> : "—"),
            sortValue: (r: Row) => (r.priority ? PRIORITY_RANK[r.priority] : -1),
            exportValue: (r: Row) => r.priority ?? "",
            hideable: true,
          },
        ]),
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={TRANSACTION_STATUS[r.tx.status]} />
          {!isCompleted && r.standing !== "unassigned" && <StatusBadge status={REVIEW_STANDING[r.standing]} />}
          {r.tx.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
        </span>
      ),
      sortValue: (r) => r.tx.status,
      exportValue: (r) => TRANSACTION_STATUS[r.tx.status].label,
    },
    {
      id: "action",
      header: "Action",
      cell: (r) => (
        <Button size="sm" variant={isCompleted || r.standing === "own_submission" || r.standing === "assigned_to_other" ? "secondary" : "default"} onClick={() => openView(r.tx.id)} aria-label={`${isCompleted ? "View" : "Review"} ${r.tx.id}`}>
          {isCompleted || r.standing === "own_submission" || r.standing === "assigned_to_other" ? "View" : "Review"}
        </Button>
      ),
    },
  ]

  const filtered = !!(query || type || collector || reviewer || priority || from || to)
  const reset = () => {
    setQuery("")
    setType("")
    setCollector("")
    setReviewer("")
    setPriority("")
    setFrom("")
    setTo("")
  }

  return (
    <>
      <PageHeader
        title="Transaction Verification"
        description="Independently verify field and branch submissions. You cannot approve your own entries or take over reviews assigned to another officer; every decision is audited."
      />
      <StatGrid className="xl:grid-cols-5">
        <StatCard icon={Hourglass} label="Awaiting verification" value={pending.length} hint={`${byView.mine.length} assigned to you · ${byView.unassigned.length} unassigned`} />
        <StatCard icon={BadgeCheck} accent="success" label="Approved today" value={approvedToday.length} hint={`${approvedToday.filter((r) => r.tx.reviewedBy === userId).length} by you`} />
        <StatCard icon={XCircle} accent="warning" label="Rejected today" value={rejectedToday.length} hint={`${rejectedToday.filter((r) => r.tx.reviewedBy === userId).length} by you`} />
        <StatCard icon={Clock3} accent="violet" label="Overdue reviews" value={overdue.length} hint="Waiting more than 24 hours" />
        <StatCard icon={Coins} accent="info" label="Pending value" value={formatGhs(pending.reduce((n, r) => n + r.tx.amount, 0))} hint="Not in any balance until approved" />
      </StatGrid>

      <QueueTabs
        label="Verification queues"
        value={view}
        onChange={setView}
        views={[
          { value: "mine", label: "Assigned to me", count: byView.mine.length },
          { value: "unassigned", label: "Unassigned", count: byView.unassigned.length },
          { value: "pending", label: "All pending", count: pending.length },
          { value: "completed", label: "Completed reviews", count: completed.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r.tx.id}
          caption={`Verification queue: ${view}`}
          resetKey={`${view}|${query}|${type}|${collector}|${reviewer}|${priority}|${from}|${to}`}
          filtered={filtered}
          onResetFilters={reset}
          exportName={`verification-${view}`}
          onExported={(n) => void run((s) => s.recordExport("transaction", `Exported verification queue (${view}) CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={
            view === "mine"
              ? { title: "Nothing assigned to you", description: "Check the Unassigned queue for eligible reviews you can take." }
              : view === "completed"
                ? { title: "No completed reviews", description: "Decided transactions appear here." }
                : { title: "Queue is clear", description: "No transactions are awaiting verification." }
          }
          initialSort={isCompleted ? { id: "submitted", desc: true } : { id: "elapsed", desc: true }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Reference, customer or maker" />
              <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(TRANSACTION_TYPE)} allLabel="All types" />
              <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
              <SelectFilter
                label={isCompleted ? "Decided by" : "Assigned reviewer"}
                value={reviewer}
                onChange={setReviewer}
                options={[...(isCompleted ? [] : [{ value: "unassigned", label: "Unassigned" }]), ...activeOfficerUsers(data).map((u) => ({ value: u.id, label: u.id === userId ? `${u.displayName} (you)` : u.displayName }))]}
                allLabel="Anyone"
              />
              {!isCompleted && <SelectFilter label="Priority" value={priority} onChange={setPriority} options={optionsOf(ASSIGNMENT_PRIORITY)} allLabel="Any priority" />}
              <DateFilter label="Submitted from" value={from} onChange={setFrom} />
              <DateFilter label="To" value={to} onChange={setTo} />
            </>
          }
        />
      </QueueTabs>

      <TransactionReviewSheet txId={viewId} onClose={closeView} />
    </>
  )
}
