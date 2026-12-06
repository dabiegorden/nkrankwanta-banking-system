import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { Hourglass, MapPinned, Pencil, UserCheck, Users } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { TextareaField, TextField } from "@/components/dashboard/FormFields"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button, buttonVariants } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useLiveList } from "@/hooks/use-live-list"
import { useViewParam } from "@/hooks/use-view-param"
import { useOpenReset } from "@/hooks/use-open-reset"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS } from "@/lib/banking-labels"
import { formatDate, formatGhs } from "@/lib/format"
import { unwrap } from "@/lib/query-client"
import { ACCOUNT_STATUS_LABELS } from "@/lib/roles"
import { customerAccountsService } from "@/src/services/customer-accounts.service"
import { FIELD_KEYS, fieldOperationsService as api, type CollectorRecord } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20

/**
 * Collectors with their real field workload. Sign-in eligibility is the
 * user account status (managed on the Users page); the operational profile
 * holds only an operating area and notes. No performance scores are derived.
 */
export function LiveCollectorsPage() {
  const role = useAuthStore((s) => s.user?.role)
  const isAdmin = role === "administrator"
  const [status, setStatus] = useState("")
  // Kept in ?view= so global search, notifications and links open the record directly.
  const [selected, setSelected, closeSelected] = useViewParam()
  const list = useLiveList(
    ({ page, search }) => queryKeys.collectors.list({ page, search, status }),
    ({ page, search }) => api.listCollectors({ page, pageSize: PAGE_SIZE, search, status: status || undefined }),
    (d) => d.collectors,
    status
  )
  const { state } = list
  const counts = state.kind === "ready" ? state.counts : {}
  const items = state.kind === "ready" ? state.items : []

  return (
    <>
      <PageHeader
        title={isAdmin ? "Collectors" : "Collector Monitoring"}
        description={
          isAdmin
            ? "Collector accounts with their allocated customers, field assignments and submitted collections. Manage sign-in access on the Users page."
            : "Field workload and submitted collections per Collector. Amounts shown are submitted, not approved."
        }
      />

      {state.kind === "ready" && (
        <StatGrid>
          <StatCard icon={Users} label="Collectors" value={Object.values(counts).reduce((a, b) => a + b, 0)} />
          <StatCard icon={UserCheck} accent="success" label="Active sign-in" value={counts.active ?? 0} />
          <StatCard icon={MapPinned} accent="info" label="Open visits (this page)" value={items.reduce((a, c) => a + c.openAssignments, 0)} />
          <StatCard icon={Hourglass} accent="warning" label="Pending collections (this page)" value={items.reduce((a, c) => a + c.pendingCount, 0)} />
        </StatGrid>
      )}

      <section aria-label="Collector list" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Name, username, reference or area" />
          <SelectFilter label="Sign-in status" value={status} onChange={setStatus} options={Object.entries(ACCOUNT_STATUS_LABELS).map(([value, l]) => ({ value, label: l.label }))} allLabel="All statuses" />
        </div>
        <LiveListStatus state={state} noun="collectors" icon={Users} emptyDescription="Provision Collector accounts on the Users page." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Collector</TableHead>
                    <TableHead className="hidden md:table-cell">Operating area</TableHead>
                    <TableHead className="hidden sm:table-cell text-right">Customers</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Open / overdue</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Pending</TableHead>
                    <TableHead className="hidden md:table-cell text-right">Submitted</TableHead>
                    <TableHead>Sign-in</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <PersonCell name={c.name} detail={c.reference ?? c.username ?? ""} />
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{c.operatingArea ?? "—"}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{c.assignedCustomers}</TableCell>
                      <TableCell className="hidden text-right tabular-nums lg:table-cell">
                        {c.openAssignments} / {c.overdueAssignments}
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums lg:table-cell">{c.pendingCount}</TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">{formatGhs(c.submittedPesewas)}</TableCell>
                      <TableCell>
                        <StatusBadge status={ACCOUNT_STATUS_LABELS[c.status]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(c.id)} aria-label={`View ${c.name}`}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="collectors" onPage={list.setPage} />
          </>
        )}
      </section>

      <CollectorSheet collectorId={selected} isAdmin={isAdmin} onClose={closeSelected} />
    </>
  )
}

function CollectorSheet({ collectorId, isAdmin, onClose }: { collectorId: string | null; isAdmin: boolean; onClose: () => void }) {
  const [editing, setEditing] = useState(false)
  const enabled = Boolean(collectorId)
  const detail = useQuery({ queryKey: queryKeys.collectors.detail(collectorId ?? ""), queryFn: () => unwrap(api.getCollector(collectorId!)), enabled })
  const customers = useQuery({
    queryKey: queryKeys.customers.list({ collectorId, pageSize: 50 }),
    queryFn: () => unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 50, collectorId: collectorId!, sort: "name" })),
    enabled,
  })
  const assignments = useQuery({
    queryKey: queryKeys.field.assignments({ collectorId, pageSize: 8, sort: "newest" }),
    queryFn: () => unwrap(api.listAssignments({ collectorId: collectorId!, pageSize: 8, sort: "newest" })),
    enabled,
  })
  const c = detail.data?.collector
  const base = isAdmin ? "/admin" : "/officer"

  return (
    <>
      <DetailSheet
        open={enabled}
        onClose={onClose}
        title={c ? c.name : "Collector"}
        description={c ? `${c.reference ?? "Profile pending"}${c.username ? ` · @${c.username}` : ""}` : undefined}
        badges={c && <StatusBadge status={ACCOUNT_STATUS_LABELS[c.status]} />}
        actions={
          isAdmin &&
          c && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" /> Edit profile
            </Button>
          )
        }
        size="lg"
      >
        {c && (
          <div className="flex flex-col gap-5">
            <DetailList
              items={[
                { label: "Operating area", value: c.operatingArea ?? "—" },
                { label: "Allocated customers", value: c.assignedCustomers },
                { label: "Open assignments", value: `${c.openAssignments} (${c.overdueAssignments} overdue)` },
                { label: "Awaiting review", value: c.awaitingReview },
                { label: "Visits recorded", value: c.visitsRecorded },
                { label: "Collections submitted", value: `${c.collectionCount} · ${formatGhs(c.submittedPesewas)}` },
                { label: "Pending verification", value: `${c.pendingCount} · ${formatGhs(c.pendingPesewas)}` },
                ...(c.email ? [{ label: "Email", value: c.email }] : []),
                ...(c.notes ? [{ label: "Operational notes", value: c.notes, wide: true }] : []),
              ]}
            />
            <SectionCard title="Allocated customers" description={isAdmin ? "Change allocations on the Customers page." : undefined} headingLevel={3}>
              {customers.data?.customers.length ? (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {customers.data.customers.map((cu) => (
                    <li key={cu.id} className="rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                      <span className="font-medium">{cu.fullName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {cu.reference} · {cu.area}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{customers.isLoading ? "Loading…" : "No customers allocated."}</p>
              )}
            </SectionCard>
            <SectionCard
              title="Recent assignments"
              headingLevel={3}
              action={
                <Link to={`${base}/assignments`} className={buttonVariants({ variant: "link", size: "sm" })}>
                  All assignments
                </Link>
              }
            >
              {assignments.data?.assignments.length ? (
                <ul className="flex flex-col gap-2">
                  {assignments.data.assignments.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                      <span>
                        <span className="font-mono text-xs">{a.reference}</span> · {ASSIGNMENT_PURPOSE[a.purpose]} · {a.customerName}
                        <span className="block text-xs text-muted-foreground">{formatDate(Date.parse(`${a.scheduledFor}T12:00:00Z`))}</span>
                      </span>
                      <StatusBadge status={ASSIGNMENT_STATUS[a.effectiveStatus]} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{assignments.isLoading ? "Loading…" : "No assignments yet."}</p>
              )}
            </SectionCard>
          </div>
        )}
      </DetailSheet>
      {isAdmin && c && <ProfileDialog collector={c} open={editing} onClose={() => setEditing(false)} />}
    </>
  )
}

function ProfileDialog({ collector, open, onClose }: { collector: CollectorRecord; open: boolean; onClose: () => void }) {
  const [area, setArea] = useState("")
  const [notes, setNotes] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { handleError } = useReauthentication()
  const { run, isPending } = useApiAction(FIELD_KEYS)
  useOpenReset(open, () => {
    setArea(collector.operatingArea ?? "")
    setNotes(collector.notes ?? "")
    setError(null)
  })
  async function submit() {
    const result = await run(() => api.updateCollectorProfile(collector.id, { operatingArea: area.trim() || null, notes: notes.trim() || null }))
    if (!result.ok) {
      if (!handleError(result.error)) setError([result.error.message, ...Object.values(result.error.fields ?? {})].join(" "))
      return
    }
    toast.add({ title: "Collector profile updated", type: "success" })
    onClose()
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Operational profile · ${collector.name}`}
      description="Operational information only. Sign-in status is managed on the Users page."
      submitLabel="Save profile"
      pending={isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <TextField label="Operating area" maxLength={80} value={area} onChange={(e) => setArea(e.target.value)} />
      <TextareaField label="Operational notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} description="No personal or identity information." />
    </FormDialog>
  )
}
