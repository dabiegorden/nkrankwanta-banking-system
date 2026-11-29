import { useMemo, useState } from "react"
import { Archive, Eye, Pencil, ShieldCheck, UserCheck, UserMinus, UserPlus, Users, UserX } from "lucide-react"

import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { UserFormDialog } from "@/components/admin/UserFormDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions, type RowAction } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useCreateParam, useViewParam } from "@/hooks/use-view-param"
import { optionsOf, USER_STATUS } from "@/lib/banking-labels"
import { isUserReferenced } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatRelative } from "@/lib/format"
import { ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, StaffUser, UserStatus } from "@/src/types/banking.types"

export function UsersPage() {
  const data = useBankingData()
  const now = useNow()
  const selfId = useAuthStore((state) => state.user?.id)
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [createRequested, clearCreate] = useCreateParam()

  const [query, setQuery] = useState("")
  const [role, setRole] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<StaffUser | null>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)

  const formOpen = creating || createRequested
  const rows = useMemo(
    () =>
      data.users.filter(
        (u) =>
          matchesQuery(query, u.id, u.displayName, u.username, u.email, u.department) &&
          (!role || u.role === role) &&
          (!status || u.status === status)
      ),
    [data.users, query, role, status]
  )
  const activeAdmins = data.users.filter((u) => u.role === "administrator" && u.status === "active").length

  function requestStatus(user: StaffUser, next: UserStatus) {
    const verb = next === "active" ? "Activate" : next === "suspended" ? "Suspend" : "Archive"
    setStatusRequest({
      title: `${verb} ${user.displayName}?`,
      description:
        next === "archived"
          ? "Archiving keeps the user's history, transactions and audit records intact. The record becomes read-only until reactivated."
          : next === "suspended"
            ? "Suspended users cannot work in the portal or receive new field assignments. All history is kept."
            : "The user will be able to work in the portal again.",
      confirmLabel: verb,
      destructive: next !== "active",
      requireReason: next !== "active",
      run: async (reason) => (await run((s) => s.setUserStatus(user.id, next, reason), `${user.displayName} ${next === "active" ? "activated" : next}`)).ok,
    })
  }

  /** Self-suspension and removing the last active administrator are never allowed. */
  function restrictionLocked(user: StaffUser) {
    return user.id === selfId || (user.role === "administrator" && user.status === "active" && activeAdmins <= 1)
  }

  function actionsFor(user: StaffUser): RowAction[] {
    const isSelf = user.id === selfId
    const lastAdmin = !isSelf && restrictionLocked(user)
    const locked = restrictionLocked(user)
    return [
      { label: "View details", icon: Eye, onSelect: () => openView(user.id) },
      { label: "Edit", icon: Pencil, onSelect: () => setEditing(user), disabled: user.status === "archived" || user.role === "customer" },
      ...(user.status !== "active"
        ? [{ label: "Activate", icon: UserCheck, onSelect: () => requestStatus(user, "active"), separated: true }]
        : [{ label: isSelf ? "Suspend (not allowed for yourself)" : lastAdmin ? "Suspend (last administrator)" : "Suspend", icon: UserMinus, onSelect: () => requestStatus(user, "suspended"), disabled: locked, destructive: true, separated: true }]),
      ...(user.status !== "archived"
        ? [{ label: "Archive", icon: Archive, onSelect: () => requestStatus(user, "archived"), disabled: locked, destructive: true }]
        : []),
    ]
  }

  const columns: DataTableColumn<StaffUser>[] = [
    { id: "id", header: "User ID", cell: (u) => <span className="font-mono text-xs text-subtle-foreground">{u.id}</span>, sortValue: (u) => u.id, hideable: true },
    {
      id: "name",
      header: "Name",
      cell: (u) => (
        <button type="button" onClick={() => openView(u.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={u.displayName} detail={u.id === selfId ? "You" : undefined} accent={u.role === "customer" ? "violet" : "primary"} />
        </button>
      ),
      sortValue: (u) => u.displayName.toLowerCase(),
      exportValue: (u) => u.displayName,
    },
    { id: "username", header: "Username", cell: (u) => <span className="text-subtle-foreground">@{u.username}</span>, sortValue: (u) => u.username, hideable: true },
    { id: "email", header: "Email", cell: (u) => <span className="text-subtle-foreground">{u.email}</span>, sortValue: (u) => u.email, hideable: true },
    { id: "role", header: "Role", cell: (u) => ROLE_CONFIG[u.role].label, sortValue: (u) => u.role, exportValue: (u) => ROLE_CONFIG[u.role].label },
    { id: "department", header: "Department", cell: (u) => <span className="text-subtle-foreground">{u.department}</span>, sortValue: (u) => u.department.toLowerCase(), exportValue: (u) => u.department, hideable: true },
    { id: "status", header: "Status", cell: (u) => <StatusBadge status={USER_STATUS[u.status]} />, sortValue: (u) => u.status },
    { id: "registered", header: "Registered", cell: (u) => formatDate(u.createdAt), sortValue: (u) => u.createdAt, exportValue: (u) => formatDate(u.createdAt), hideable: true },
    {
      id: "activity",
      header: "Last activity",
      cell: (u) => <span className="text-subtle-foreground">{u.lastActiveAt ? formatRelative(u.lastActiveAt, now) : "Never"}</span>,
      sortValue: (u) => u.lastActiveAt ?? 0,
      exportValue: (u) => (u.lastActiveAt ? formatDateTime(u.lastActiveAt) : "Never"),
      hideable: true,
    },
    { id: "actions", header: "Actions", cell: (u) => <RowActions label={u.displayName} actions={actionsFor(u)} />, className: "w-12 text-right" },
  ]

  const viewing = viewId ? data.users.find((u) => u.id === viewId) : undefined
  const resetKey = `${query}|${role}|${status}`

  return (
    <>
      <PageHeader
        title="User Management"
        description="Staff and portal user directory. Creating a record here never creates a sign-in account; that is provisioned by the backend in a later phase."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <UserPlus aria-hidden="true" />
            Add user
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={Users} label="Total users" value={data.users.length} hint={`${USER_ROLES.map((r) => `${data.users.filter((u) => u.role === r).length} ${ROLE_CONFIG[r].label.toLowerCase()}s`).join(" · ")}`} />
        <StatCard icon={UserCheck} accent="success" label="Active" value={data.users.filter((u) => u.status === "active").length} />
        <StatCard icon={UserX} accent="warning" label="Suspended" value={data.users.filter((u) => u.status === "suspended").length} />
        <StatCard icon={ShieldCheck} accent="violet" label="Active administrators" value={activeAdmins} hint="At least one must always remain active" />
      </StatGrid>

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(u) => u.id}
        caption="Users"
        resetKey={resetKey}
        filtered={!!(query || role || status)}
        onResetFilters={() => {
          setQuery("")
          setRole("")
          setStatus("")
        }}
        exportName="users"
        onExported={(count) => void run((s) => s.recordExport("user", "Exported user directory CSV", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No users yet", description: "Add the first staff user to get started." }}
        initialSort={{ id: "name", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, username, email or ID" />
            <SelectFilter label="Role" value={role} onChange={setRole} options={USER_ROLES.map((r) => ({ value: r, label: ROLE_CONFIG[r].label }))} allLabel="All roles" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(USER_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <UserFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
            clearCreate()
          }
        }}
        onSaved={(user) => openView(user.id)}
      />
      <UserFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} user={editing ?? undefined} />
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing?.displayName ?? "User"}
        description={viewing ? `${ROLE_CONFIG[viewing.role].label} · ${viewing.id}` : undefined}
        badges={viewing && <StatusBadge status={USER_STATUS[viewing.status]} />}
        actions={
          viewing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(viewing)} disabled={viewing.status === "archived" || viewing.role === "customer"}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              {viewing.status === "active" ? (
                <Button variant="destructive" onClick={() => requestStatus(viewing, "suspended")} disabled={restrictionLocked(viewing)}>
                  <UserMinus aria-hidden="true" /> Suspend
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => requestStatus(viewing, "active")}>
                  <UserCheck aria-hidden="true" /> Activate
                </Button>
              )}
            </>
          )
        }
      >
        {viewing ? <UserDetails data={data} user={viewing} isSelf={viewing.id === selfId} /> : <RecordNotFound label="User" />}
      </DetailSheet>
    </>
  )
}

function UserDetails({ data, user, isSelf }: { data: BankingDataset; user: StaffUser; isSelf: boolean }) {
  const collector = data.collectors.find((c) => c.userId === user.id)
  const officer = data.officers.find((o) => o.userId === user.id)
  const customer = data.customers.find((c) => c.userId === user.id)
  const events = data.auditEvents.filter((e) => e.actorId === user.id || e.entityId === user.id).sort((a, b) => b.at - a.at).slice(0, 8)
  const referenced = isUserReferenced(data, user.id)

  return (
    <div className="flex flex-col gap-5">
      {isSelf && <p className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm text-info">This is your own account. You cannot suspend or archive it.</p>}
      <DetailList
        items={[
          { label: "Username", value: `@${user.username}` },
          { label: "Email", value: user.email },
          { label: "Phone", value: user.phone },
          { label: "Department", value: user.department },
          { label: "Registered", value: formatDateTime(user.createdAt) },
          { label: "Last activity", value: user.lastActiveAt ? formatDateTime(user.lastActiveAt) : "Never" },
          {
            label: "Linked record",
            value: collector ? (
              <RecordLink to="/admin/collectors" id={collector.id}>{`Collector ${collector.id} · ${collector.area}`}</RecordLink>
            ) : officer ? (
              <RecordLink to="/admin/officers" id={officer.id}>{`Bank officer ${officer.id} · ${officer.branch}`}</RecordLink>
            ) : customer ? (
              <RecordLink to="/admin/customers" id={customer.id}>{`Customer ${customer.id}`}</RecordLink>
            ) : (
              "None"
            ),
            wide: true,
          },
          {
            label: "Record retention",
            value: referenced
              ? "Referenced by financial or audit records — can be archived but never deleted."
              : "Not yet referenced by financial or audit records.",
            wide: true,
          },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Recent activity</h3>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No audit events recorded for this user.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {events.map((e) => (
              <li key={e.id} className="flex flex-col gap-0.5 px-3 py-2.5">
                <span className="text-sm">{e.description}</span>
                <span className="text-xs text-muted-foreground">
                  {e.id} · {formatDateTime(e.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
