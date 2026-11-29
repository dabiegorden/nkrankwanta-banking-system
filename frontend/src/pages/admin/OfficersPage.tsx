import { useMemo, useState } from "react"
import { BadgeCheck, ClipboardList, Eye, Landmark, Pencil, UserCheck, UserMinus, UserPlus, XCircle } from "lucide-react"

import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { UserFormDialog } from "@/components/admin/UserFormDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf, USER_STATUS } from "@/lib/banking-labels"
import { getIndex, officerStats, pendingItems, type OfficerStats } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData, useBankingStore } from "@/src/stores/bankingStore"
import type { ApprovalRecord, BankingDataset, OfficerProfile, StaffUser } from "@/src/types/banking.types"

type Row = { profile: OfficerProfile; user: StaffUser; stats: OfficerStats }

const ACTION_LABEL: Record<ApprovalRecord["action"], string> = {
  approved: "Approved",
  rejected: "Rejected",
  escalated: "Escalated",
  reviewer_assigned: "Reviewer assigned",
}

export function OfficersPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [department, setDepartment] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<StaffUser | null>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)

  const all = useMemo<Row[]>(() => {
    const { usersById } = getIndex(data)
    return data.officers.map((profile) => ({ profile, user: usersById.get(profile.userId)!, stats: officerStats(data, profile.userId) }))
  }, [data])
  const departments = [...new Set(all.map((r) => r.user.department))].sort()
  const rows = all.filter(
    (r) => matchesQuery(query, r.profile.id, r.user.displayName, r.user.email, r.profile.branch) && (!department || r.user.department === department) && (!status || r.user.status === status)
  )
  const unassignedPending = pendingItems(data, now).filter((p) => !p.reviewerId).length

  function requestStatus(row: Row, next: "active" | "suspended") {
    setStatusRequest({
      title: `${next === "active" ? "Activate" : "Suspend"} ${row.user.displayName}?`,
      description:
        next === "suspended"
          ? `Suspended officers cannot review items. ${row.stats.workload} assigned review(s) should be reassigned. Approval history is kept.`
          : "The officer can be assigned reviews again.",
      confirmLabel: next === "active" ? "Activate" : "Suspend",
      destructive: next === "suspended",
      requireReason: next === "suspended",
      run: async (reason) => (await run((s) => s.setUserStatus(row.user.id, next, reason), `${row.user.displayName} ${next === "active" ? "activated" : "suspended"}`)).ok,
    })
  }

  const columns: DataTableColumn<Row>[] = [
    { id: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.profile.id}</span>, sortValue: (r) => r.profile.id },
    {
      id: "name",
      header: "Officer",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.profile.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={r.user.displayName} detail={r.user.email} accent="violet" />
        </button>
      ),
      sortValue: (r) => r.user.displayName.toLowerCase(),
      exportValue: (r) => r.user.displayName,
    },
    { id: "department", header: "Department", cell: (r) => r.user.department, sortValue: (r) => r.user.department },
    { id: "branch", header: "Branch", cell: (r) => <span className="text-subtle-foreground">{r.profile.branch}</span>, sortValue: (r) => r.profile.branch, hideable: true },
    { id: "workload", header: "Open reviews", cell: (r) => r.stats.workload, sortValue: (r) => r.stats.workload, align: "right" },
    { id: "approved", header: "Approved", cell: (r) => r.stats.approved, sortValue: (r) => r.stats.approved, align: "right" },
    { id: "rejected", header: "Rejected", cell: (r) => r.stats.rejected, sortValue: (r) => r.stats.rejected, align: "right", hideable: true },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={USER_STATUS[r.user.status]} />, sortValue: (r) => r.user.status },
    { id: "registered", header: "Registered", cell: (r) => formatDate(r.user.createdAt), sortValue: (r) => r.user.createdAt, exportValue: (r) => formatDate(r.user.createdAt), hideable: true },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.user.displayName}
          actions={[
            { label: "View details", icon: Eye, onSelect: () => openView(r.profile.id) },
            { label: "Edit", icon: Pencil, onSelect: () => setEditing(r.user), disabled: r.user.status === "archived" },
            r.user.status === "active"
              ? { label: "Suspend", icon: UserMinus, onSelect: () => requestStatus(r, "suspended"), destructive: true, separated: true }
              : { label: "Activate", icon: UserCheck, onSelect: () => requestStatus(r, "active"), separated: true },
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.profile.id === viewId)

  return (
    <>
      <PageHeader
        title="Bank Officer Management"
        description="Officers who independently verify transactions, loans and reconciliations. Statistics come from recorded approval decisions."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <UserPlus aria-hidden="true" /> Add officer
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={Landmark} label="Bank officers" value={all.length} hint={`${all.filter((r) => r.user.status === "active").length} active`} />
        <StatCard icon={BadgeCheck} accent="success" label="Approvals recorded" value={all.reduce((n, r) => n + r.stats.approved, 0)} />
        <StatCard icon={XCircle} accent="warning" label="Rejections recorded" value={all.reduce((n, r) => n + r.stats.rejected, 0)} />
        <StatCard icon={ClipboardList} accent="violet" label="Pending without reviewer" value={unassignedPending} hint="Assign reviewers on Pending Approvals" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.profile.id}
        caption="Bank officers"
        resetKey={`${query}|${department}|${status}`}
        filtered={!!(query || department || status)}
        onResetFilters={() => {
          setQuery("")
          setDepartment("")
          setStatus("")
        }}
        exportName="bank-officers"
        onExported={(count) => void run((s) => s.recordExport("user", "Exported bank officers CSV", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No bank officers", description: "Add an officer to start independent verification." }}
        initialSort={{ id: "ref", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference or branch" />
            <SelectFilter label="Department" value={department} onChange={setDepartment} options={departments.map((d) => ({ value: d, label: d }))} allLabel="All departments" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(USER_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <UserFormDialog
        open={creating}
        presetRole="bank_officer"
        onOpenChange={(open) => !open && setCreating(false)}
        onSaved={(user) => {
          const latest = useBankingStore.getState().data
          const profile = latest && getIndex(latest).officerByUserId.get(user.id)
          if (profile) openView(profile.id)
        }}
      />
      <UserFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} user={editing ?? undefined} />
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing?.user.displayName ?? "Bank officer"}
        description={viewing ? `${viewing.profile.id} · ${viewing.user.department}` : undefined}
        badges={viewing && <StatusBadge status={USER_STATUS[viewing.user.status]} />}
        actions={
          viewing && (
            <Button variant="secondary" onClick={() => setEditing(viewing.user)}>
              <Pencil aria-hidden="true" /> Edit
            </Button>
          )
        }
      >
        {viewing ? <OfficerDetails data={data} row={viewing} now={now} /> : <RecordNotFound label="Bank officer" />}
      </DetailSheet>
    </>
  )
}

const ITEM_ROUTE: Record<ApprovalRecord["itemType"], string> = {
  transaction: "/admin/transactions",
  loan: "/admin/loans",
  reconciliation: "/admin/reconciliation",
}

function OfficerDetails({ data, row, now }: { data: BankingDataset; row: Row; now: number }) {
  const history = data.approvals.filter((a) => a.actorId === row.user.id).sort((a, b) => b.at - a.at)
  const assigned = pendingItems(data, now).filter((p) => p.reviewerId === row.user.id)
  const decided = row.stats.approved + row.stats.rejected
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Approved" value={row.stats.approved} />
        <MiniStat label="Rejected" value={row.stats.rejected} />
        <MiniStat label="Rejection rate" value={decided ? `${((row.stats.rejected / decided) * 100).toFixed(1)}%` : "—"} />
        <MiniStat label="Open reviews" value={row.stats.workload} />
      </div>
      <DetailList
        items={[
          { label: "Email", value: row.user.email },
          { label: "Phone", value: row.user.phone },
          { label: "Branch", value: row.profile.branch },
          { label: "Joined", value: formatDate(row.profile.joinedAt) },
          { label: "Last decision", value: row.stats.lastDecisionAt ? formatDateTime(row.stats.lastDecisionAt) : "None yet" },
          { label: "User record", value: <RecordLink to="/admin/users" id={row.user.id}>{`@${row.user.username}`}</RecordLink> },
        ]}
      />
      <Tabs defaultValue="history">
        <ScrollableTabsList>
          <TabsTrigger value="history">Verification history ({history.length})</TabsTrigger>
          <TabsTrigger value="assigned">Assigned reviews ({assigned.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="history" className="mt-3">
          <SimpleList
            empty="No decisions recorded."
            items={history.slice(0, 30).map((a) => ({
              key: a.id,
              primary: <RecordLink to={ITEM_ROUTE[a.itemType]} id={a.itemId} mono>{a.itemId}</RecordLink>,
              secondary: `${ACTION_LABEL[a.action]} · ${formatDateTime(a.at)}${a.reason ? ` · ${a.reason}` : ""}`,
              trailing: (
                <StatusBadge
                  status={{ label: ACTION_LABEL[a.action], tone: a.action === "approved" ? "success" : a.action === "rejected" ? "danger" : "info" }}
                />
              ),
            }))}
          />
          {history.length > 30 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 30 of {history.length} decisions.</p>}
        </TabsContent>
        <TabsContent value="assigned" className="mt-3">
          <SimpleList
            empty="No pending reviews are assigned to this officer."
            items={assigned.map((p) => ({
              key: p.key,
              primary: <RecordLink to={ITEM_ROUTE[p.itemType]} id={p.id} mono>{p.id}</RecordLink>,
              secondary: `${p.category} · ${formatGhs(p.amount)}`,
              trailing: <StatusBadge status={{ label: p.status, tone: "info" }} />,
            }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
