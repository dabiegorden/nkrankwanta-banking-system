import { useMemo, useState } from "react"
import { CalendarPlus, Eye, Pencil, UserCheck, UserMinus, UserPlus, Users, Wallet, WalletCards, ClipboardList } from "lucide-react"

import { AssignmentFormDialog } from "@/components/admin/AssignmentFormDialog"
import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { UserFormDialog } from "@/components/admin/UserFormDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useCreateParam, useViewParam } from "@/hooks/use-view-param"
import { ASSIGNMENT_STATUS, optionsOf, SERVICE_AREAS, TRANSACTION_STATUS, TRANSACTION_TYPE, USER_STATUS } from "@/lib/banking-labels"
import { assignmentStatus, collectorName, collectorStats, customerName, getIndex, type CollectorStats } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData, useBankingStore } from "@/src/stores/bankingStore"
import type { BankingDataset, CollectorProfile, StaffUser } from "@/src/types/banking.types"

type Row = { profile: CollectorProfile; user: StaffUser; stats: CollectorStats }

export function CollectorsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [createRequested, clearCreate] = useCreateParam()
  const [query, setQuery] = useState("")
  const [area, setArea] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<StaffUser | null>(null)
  const [assignFor, setAssignFor] = useState<CollectorProfile | null>(null)
  const [visitFor, setVisitFor] = useState<CollectorProfile | null>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)

  const all = useMemo<Row[]>(() => {
    const { usersById } = getIndex(data)
    return data.collectors.map((profile) => ({ profile, user: usersById.get(profile.userId)!, stats: collectorStats(data, profile.id, now) }))
  }, [data, now])
  const rows = all.filter(
    (r) => matchesQuery(query, r.profile.id, r.user.displayName, r.profile.area, r.user.email) && (!area || r.profile.area === area) && (!status || r.user.status === status)
  )

  function requestStatus(row: Row, next: "active" | "suspended") {
    setStatusRequest({
      title: `${next === "active" ? "Activate" : "Suspend"} ${row.user.displayName}?`,
      description:
        next === "suspended"
          ? `Suspended collectors cannot receive new assignments. ${row.stats.openAssignments} open visit(s) and ${row.stats.customers} assigned customer(s) should be reassigned.`
          : "The collector can receive new field assignments again.",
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
      header: "Collector",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.profile.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={r.user.displayName} detail={r.user.phone} />
        </button>
      ),
      sortValue: (r) => r.user.displayName.toLowerCase(),
      exportValue: (r) => r.user.displayName,
    },
    { id: "area", header: "Assigned area", cell: (r) => r.profile.area, sortValue: (r) => r.profile.area },
    { id: "customers", header: "Customers", cell: (r) => r.stats.customers, sortValue: (r) => r.stats.customers, align: "right" },
    { id: "assignments", header: "Open visits", cell: (r) => `${r.stats.openAssignments} / ${r.stats.totalAssignments}`, sortValue: (r) => r.stats.openAssignments, exportValue: (r) => r.stats.openAssignments, align: "right", hideable: true },
    { id: "collections", header: "Approved collections", cell: (r) => <span className="font-semibold">{formatGhs(r.stats.approvedValue)}</span>, sortValue: (r) => r.stats.approvedValue, exportValue: (r) => (r.stats.approvedValue / 100).toFixed(2), align: "right" },
    { id: "pending", header: "Pending", cell: (r) => r.stats.pendingCount, sortValue: (r) => r.stats.pendingCount, align: "right" },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={USER_STATUS[r.user.status]} />, sortValue: (r) => r.user.status },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.user.displayName}
          actions={[
            { label: "View profile", icon: Eye, onSelect: () => openView(r.profile.id) },
            { label: "Edit", icon: Pencil, onSelect: () => setEditing(r.user), disabled: r.user.status === "archived" },
            { label: "Assign customers", icon: Users, onSelect: () => setAssignFor(r.profile), disabled: r.user.status !== "active" },
            { label: "Create field visit", icon: CalendarPlus, onSelect: () => setVisitFor(r.profile), disabled: r.user.status !== "active" },
            r.user.status === "active"
              ? { label: "Suspend", icon: UserMinus, onSelect: () => requestStatus(r, "suspended"), destructive: true, separated: true }
              : { label: "Activate", icon: UserCheck, onSelect: () => requestStatus(r, "active"), separated: true },
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.profile.id === viewId)
  const totals = all.reduce((acc, r) => ({ customers: acc.customers + r.stats.customers, pending: acc.pending + r.stats.pendingCount, value: acc.value + r.stats.last30Value }), { customers: 0, pending: 0, value: 0 })

  return (
    <>
      <PageHeader
        title="Collector Management"
        description="Field collectors, their areas, customers, visits and collection performance. Figures are derived from assignment and transaction records."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <UserPlus aria-hidden="true" /> Add collector
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={Wallet} label="Collectors" value={all.length} hint={`${all.filter((r) => r.user.status === "active").length} active`} />
        <StatCard icon={Users} accent="violet" label="Assigned customers" value={totals.customers} />
        <StatCard icon={WalletCards} accent="success" label="Approved value, last 30 days" value={formatGhs(totals.value)} />
        <StatCard icon={ClipboardList} accent="warning" label="Pending submissions" value={totals.pending} hint="Awaiting independent verification" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.profile.id}
        caption="Collectors"
        resetKey={`${query}|${area}|${status}`}
        filtered={!!(query || area || status)}
        onResetFilters={() => {
          setQuery("")
          setArea("")
          setStatus("")
        }}
        exportName="collectors"
        onExported={(count) => void run((s) => s.recordExport("user", "Exported collectors CSV", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No collectors", description: "Add a collector to start assigning field visits." }}
        initialSort={{ id: "ref", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference or area" />
            <SelectFilter label="Area" value={area} onChange={setArea} options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))} allLabel="All areas" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(USER_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <UserFormDialog
        open={creating || createRequested}
        presetRole="collector"
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
            clearCreate()
          }
        }}
        onSaved={(user) => {
          // The store already holds the refreshed snapshot that includes the new profile.
          const latest = useBankingStore.getState().data
          const profile = latest && getIndex(latest).collectorByUserId.get(user.id)
          if (profile) openView(profile.id)
        }}
      />
      <UserFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} user={editing ?? undefined} />
      <AssignCustomersDialog collector={assignFor} onClose={() => setAssignFor(null)} />
      <AssignmentFormDialog open={visitFor !== null} onOpenChange={(open) => !open && setVisitFor(null)} presetCollectorId={visitFor?.id} />
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing?.user.displayName ?? "Collector"}
        description={viewing ? `${viewing.profile.id} · ${viewing.profile.area}` : undefined}
        badges={viewing && <StatusBadge status={USER_STATUS[viewing.user.status]} />}
        actions={
          viewing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(viewing.user)}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              <Button variant="secondary" onClick={() => setAssignFor(viewing.profile)} disabled={viewing.user.status !== "active"}>
                <Users aria-hidden="true" /> Assign customers
              </Button>
              <Button onClick={() => setVisitFor(viewing.profile)} disabled={viewing.user.status !== "active"}>
                <CalendarPlus aria-hidden="true" /> Create field visit
              </Button>
            </>
          )
        }
      >
        {viewing ? <CollectorDetails data={data} row={viewing} now={now} /> : <RecordNotFound label="Collector" />}
      </DetailSheet>
    </>
  )
}

function CollectorDetails({ data, row, now }: { data: BankingDataset; row: Row; now: number }) {
  const { stats } = row
  const customers = data.customers.filter((c) => c.assignedCollectorId === row.profile.id)
  const assignments = data.assignments.filter((a) => a.collectorId === row.profile.id).sort((a, b) => b.scheduledFor - a.scheduledFor)
  const history = (getIndex(data).txByCollector.get(row.profile.id) ?? []).slice().sort((a, b) => b.createdAt - a.createdAt)

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Approved total" value={formatGhs(stats.approvedValue)} />
        <MiniStat label="Last 30 days" value={formatGhs(stats.last30Value)} />
        <MiniStat label="Pending" value={`${stats.pendingCount} · ${formatGhs(stats.pendingValue)}`} />
        <MiniStat label="Visit completion" value={stats.completionRate === null ? "—" : `${stats.completionRate}%`} />
      </div>
      <DetailList
        items={[
          { label: "Email", value: row.user.email },
          { label: "Phone", value: row.user.phone },
          { label: "Joined", value: formatDate(row.profile.joinedAt) },
          { label: "Rejected entries", value: stats.rejectedCount },
          { label: "User record", value: <RecordLink to="/admin/users" id={row.user.id}>{`@${row.user.username}`}</RecordLink> },
          { label: "Entries recorded", value: stats.collectionsCount },
        ]}
      />
      <Tabs defaultValue="customers">
        <ScrollableTabsList>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="visits">Visits ({assignments.length})</TabsTrigger>
          <TabsTrigger value="history">History ({history.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="customers" className="mt-3">
          <SimpleList
            empty="No customers assigned."
            items={customers.map((c) => ({
              key: c.id,
              primary: <RecordLink to="/admin/customers" id={c.id}>{c.fullName}</RecordLink>,
              secondary: `${c.id} · ${c.area}`,
            }))}
          />
        </TabsContent>
        <TabsContent value="visits" className="mt-3">
          <SimpleList
            empty="No field visits yet."
            items={assignments.slice(0, 25).map((a) => ({
              key: a.id,
              primary: <RecordLink to="/admin/assignments" id={a.id} mono>{a.id}</RecordLink>,
              secondary: `${customerName(data, a.customerId)} · ${formatDate(a.scheduledFor)}`,
              trailing: <StatusBadge status={ASSIGNMENT_STATUS[assignmentStatus(a, now)]} />,
            }))}
          />
        </TabsContent>
        <TabsContent value="history" className="mt-3">
          <SimpleList
            empty="No collections recorded."
            items={history.slice(0, 25).map((t) => ({
              key: t.id,
              primary: <RecordLink to="/admin/transactions" id={t.id} mono>{t.id}</RecordLink>,
              secondary: `${TRANSACTION_TYPE[t.type]} · ${customerName(data, t.customerId)} · ${formatDateTime(t.createdAt)}`,
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }))}
          />
          {history.length > 25 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 25. See Transactions for the full history.</p>}
        </TabsContent>
      </Tabs>
      <p className="text-xs text-muted-foreground">Collector name: {collectorName(data, row.profile.id)}. All figures are derived from linked demo records.</p>
    </div>
  )
}

function AssignCustomersDialog({ collector, onClose }: { collector: CollectorProfile | null; onClose: () => void }) {
  return collector ? <AssignCustomersForm collector={collector} onClose={onClose} /> : null
}

function AssignCustomersForm({ collector, onClose }: { collector: CollectorProfile; onClose: () => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const candidates = data.customers
    .filter((c) => c.assignedCollectorId !== collector.id && c.status !== "suspended")
    .sort((a, b) => Number(b.area === collector.area) - Number(a.area === collector.area) || a.fullName.localeCompare(b.fullName))
    .filter((c) => matchesQuery(query, c.fullName, c.id, c.area))

  async function submit() {
    if (selected.size === 0) {
      setError("Select at least one customer.")
      return
    }
    const result = await run((s) => s.assignCustomersToCollector(collector.id, [...selected]), `${selected.size} customer(s) assigned to ${collectorName(data, collector.id)}`, { toastError: false })
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Assign customers to ${collectorName(data, collector.id)}`}
      description={`Customers in ${collector.area} are listed first. Their future visits can then be scheduled with this collector.`}
      submitLabel={`Assign ${selected.size || ""} customer${selected.size === 1 ? "" : "s"}`.replace("  ", " ")}
      pending={pending}
      error={error}
      onSubmit={submit}
      size="lg"
    >
      <SearchFilter value={query} onChange={setQuery} placeholder="Filter customers" className="sm:w-full" />
      <fieldset className="max-h-80 overflow-y-auto rounded-lg border border-border">
        <legend className="sr-only">Customers</legend>
        {candidates.length === 0 && <p className="p-4 text-sm text-muted-foreground">No customers match.</p>}
        {candidates.slice(0, 60).map((c) => {
          const id = `assign-${c.id}`
          return (
            <div key={c.id} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
              <Checkbox
                id={id}
                checked={selected.has(c.id)}
                onCheckedChange={(checked) =>
                  setSelected((prev) => {
                    const next = new Set(prev)
                    if (checked) next.add(c.id)
                    else next.delete(c.id)
                    return next
                  })
                }
              />
              <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col">
                <span className="truncate text-sm font-medium">{c.fullName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {c.id} · {c.area} · currently {collectorName(data, c.assignedCollectorId)}
                </span>
              </label>
            </div>
          )
        })}
      </fieldset>
    </FormDialog>
  )
}
