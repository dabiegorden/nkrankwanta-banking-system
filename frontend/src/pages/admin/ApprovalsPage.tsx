import { useMemo, useState } from "react"
import { AlertOctagon, ClipboardCheck, Clock3, ExternalLink, Flag, UserCheck, UserX } from "lucide-react"
import { useNavigate } from "react-router"

import { AssignReviewerDialog, type ReviewTarget } from "@/components/admin/AssignReviewerDialog"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { ASSIGNMENT_PRIORITY, optionsOf } from "@/lib/banking-labels"
import { DAY_MS, pesewasToDecimal } from "@/lib/banking-rules"
import { activeOfficerUsers, customerName, pendingItems, userName, type PendingItem } from "@/lib/banking-selectors"
import { formatDateTime, formatDuration, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"

const CATEGORY_OPTIONS = [
  { value: "transaction", label: "Transactions" },
  { value: "loan", label: "Loan reviews" },
  { value: "reconciliation", label: "Reconciliation reviews" },
]

export function ApprovalsPage() {
  const data = useBankingData()
  const now = useNow()
  const navigate = useNavigate()
  const { run } = useBankingAction()
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const [priority, setPriority] = useState("")
  const [reviewer, setReviewer] = useState("")
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null)
  const [escalating, setEscalating] = useState<PendingItem | null>(null)

  const all = useMemo(() => pendingItems(data, now), [data, now])
  const rows = all.filter(
    (p) =>
      matchesQuery(query, p.id, customerName(data, p.customerId), userName(data, p.submittedBy)) &&
      (!category || p.itemType === category) &&
      (!priority || p.priority === priority) &&
      (!reviewer || (reviewer === "unassigned" ? !p.reviewerId : p.reviewerId === reviewer))
  )

  const canEscalate = (p: PendingItem) => !p.escalated && p.waitingMs > DAY_MS

  const columns: DataTableColumn<PendingItem>[] = [
    { id: "ref", header: "Reference", cell: (p) => <RecordLink to={p.link.split("?")[0]} id={p.id} mono>{p.id}</RecordLink>, sortValue: (p) => p.id },
    { id: "category", header: "Category", cell: (p) => p.category, sortValue: (p) => p.category },
    { id: "customer", header: "Customer", cell: (p) => (p.customerId ? <RecordLink to="/admin/customers" id={p.customerId}>{customerName(data, p.customerId)}</RecordLink> : "—"), sortValue: (p) => customerName(data, p.customerId).toLowerCase(), exportValue: (p) => customerName(data, p.customerId), hideable: true },
    { id: "submitter", header: "Submitted by", cell: (p) => <span className="text-subtle-foreground">{userName(data, p.submittedBy)}</span>, sortValue: (p) => userName(data, p.submittedBy).toLowerCase(), exportValue: (p) => userName(data, p.submittedBy), hideable: true },
    { id: "amount", header: "Amount", cell: (p) => <span className="font-semibold">{formatGhs(p.amount)}</span>, sortValue: (p) => p.amount, exportValue: (p) => pesewasToDecimal(p.amount), align: "right" },
    { id: "submitted", header: "Submitted", cell: (p) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(p.submittedAt)}</span>, sortValue: (p) => p.submittedAt, exportValue: (p) => formatDateTime(p.submittedAt), hideable: true },
    { id: "waiting", header: "Waiting", cell: (p) => <span className={p.waitingMs > DAY_MS ? "font-semibold text-warning" : ""}>{formatDuration(p.waitingMs)}</span>, sortValue: (p) => p.waitingMs, exportValue: (p) => formatDuration(p.waitingMs) },
    { id: "priority", header: "Priority", cell: (p) => <StatusBadge status={ASSIGNMENT_PRIORITY[p.priority]} />, sortValue: (p) => ["low", "normal", "high", "urgent"].indexOf(p.priority), exportValue: (p) => p.priority },
    { id: "reviewer", header: "Reviewer", cell: (p) => (p.reviewerId ? userName(data, p.reviewerId) : <span className="text-warning">Unassigned</span>), sortValue: (p) => (p.reviewerId ? userName(data, p.reviewerId).toLowerCase() : "~"), exportValue: (p) => (p.reviewerId ? userName(data, p.reviewerId) : "Unassigned") },
    {
      id: "status",
      header: "Status",
      cell: (p) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={{ label: p.status, tone: "info" }} />
          {p.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
        </span>
      ),
      sortValue: (p) => `${p.escalated ? 0 : 1}${p.status}`,
      exportValue: (p) => `${p.status}${p.escalated ? " (escalated)" : ""}`,
    },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (p) => (
        <RowActions
          label={p.id}
          actions={[
            { label: "Inspect item", icon: ExternalLink, onSelect: () => navigate(p.link) },
            { label: p.reviewerId ? "Reassign reviewer" : "Assign reviewer", icon: UserCheck, onSelect: () => setReviewTarget({ itemType: p.itemType, id: p.id, makerId: p.submittedBy, reviewerId: p.reviewerId }) },
            { label: canEscalate(p) ? "Escalate" : p.escalated ? "Escalated" : "Escalate (after 24h)", icon: Flag, onSelect: () => setEscalating(p), disabled: !canEscalate(p), destructive: true, separated: true },
          ]}
        />
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="Pending Approvals"
        description="Everything awaiting an independent decision. Administrators route and escalate items; approvals and rejections are made by bank officers who did not submit the item (Phase 4)."
      />
      <StatGrid>
        <StatCard icon={ClipboardCheck} label="Awaiting decision" value={all.length} hint={CATEGORY_OPTIONS.map((c) => `${all.filter((p) => p.itemType === c.value).length} ${c.label.toLowerCase()}`).join(" · ")} />
        <StatCard icon={UserX} accent="warning" label="Without reviewer" value={all.filter((p) => !p.reviewerId).length} />
        <StatCard icon={Clock3} accent="violet" label="Waiting over 24 hours" value={all.filter((p) => p.waitingMs > DAY_MS).length} />
        <StatCard icon={AlertOctagon} accent="primary" label="Escalated" value={all.filter((p) => p.escalated).length} />
      </StatGrid>
      <DemoNotice title="No administrator approval">
        The administrator cannot approve or reject financial items, even their own. This queue supports routing, monitoring and escalation only.
      </DemoNotice>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(p) => p.key}
        caption="Pending approvals"
        resetKey={`${query}|${category}|${priority}|${reviewer}`}
        filtered={!!(query || category || priority || reviewer)}
        onResetFilters={() => {
          setQuery("")
          setCategory("")
          setPriority("")
          setReviewer("")
        }}
        exportName="pending-approvals"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported pending approvals CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "Nothing awaiting review", description: "All submitted items have been decided." }}
        initialSort={{ id: "waiting", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference, customer or submitter" />
            <SelectFilter label="Category" value={category} onChange={setCategory} options={CATEGORY_OPTIONS} allLabel="All categories" />
            <SelectFilter label="Priority" value={priority} onChange={setPriority} options={optionsOf(ASSIGNMENT_PRIORITY)} allLabel="Any priority" />
            <SelectFilter
              label="Reviewer"
              value={reviewer}
              onChange={setReviewer}
              options={[{ value: "unassigned", label: "Unassigned" }, ...activeOfficerUsers(data).map((u) => ({ value: u.id, label: u.displayName }))]}
              allLabel="Any reviewer"
            />
          </>
        }
      />
      <AssignReviewerDialog target={reviewTarget} onClose={() => setReviewTarget(null)} />
      <ConfirmDialog
        open={escalating !== null}
        onOpenChange={(open) => !open && setEscalating(null)}
        title={`Escalate ${escalating?.id ?? ""}?`}
        description="The item is marked urgent, an overdue-approval exception is opened if none exists, and officers are notified. No decision is made."
        confirmLabel="Escalate"
        destructive
        reasonLabel="Escalation reason"
        onConfirm={async (reason) => (escalating ? (await run((s) => s.escalateApproval(escalating.itemType, escalating.id, reason), `${escalating.id} escalated`)).ok : false)}
      />
    </>
  )
}
