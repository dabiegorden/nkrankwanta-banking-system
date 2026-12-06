import { useState } from "react"
import { useSearchParams } from "react-router"
import { CalendarClock, ClipboardCheck, ClipboardList, MapPinned, Plus, TriangleAlert } from "lucide-react"

import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { AssignmentFormDialog, LiveAssignmentSheet, type FieldRole } from "@/components/dashboard/LiveAssignmentSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLiveList } from "@/hooks/use-live-list"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, optionsOf } from "@/lib/banking-labels"
import { formatDate, formatGhs } from "@/lib/format"
import { fieldOperationsService as api } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20

const COPY: Record<FieldRole, { title: string; description: string }> = {
  administrator: { title: "Field Assignments", description: "Schedule, edit, reassign and cancel Collector visits. Every change is audited and the Collector is notified." },
  bank_officer: { title: "Field Assignments", description: "Monitor field visits and review submitted nonfinancial visits. Collection approval is connected in the next phase." },
  collector: { title: "My Assignments", description: "Visits assigned to you. Start a visit on its scheduled day, then record a collection or the visit outcome." },
}

/**
 * Live field assignments for Administrators, Bank Officers and Collectors.
 * Search, filters and paging run on the server, which limits Collectors to
 * their own assignments. Actions appear in the detail panel by role.
 */
export function LiveAssignmentsPage() {
  const user = useAuthStore((s) => s.user)
  const role: FieldRole = user?.role === "administrator" || user?.role === "bank_officer" ? user.role : "collector"
  const { handleError } = useReauthentication()
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useState(params.get("status") ?? (role === "collector" ? "open" : ""))
  const [purpose, setPurpose] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [creating, setCreating] = useState(false)
  // ?view= (global search, notifications) and the older ?assignment= link both open a record.
  const selected = params.get("view") ?? params.get("assignment")
  const select = (id: string | null) =>
    setParams(
      (p) => {
        if (id) p.set("assignment", id)
        else {
          p.delete("assignment")
          p.delete("view")
        }
        return p
      },
      { replace: true }
    )

  const list = useLiveList(
    ({ page, search }) => queryKeys.field.assignments({ page, search, status, purpose, from, to }),
    ({ page, search }) => api.listAssignments({ page, pageSize: PAGE_SIZE, search, status: status || undefined, purpose: purpose || undefined, from: from || undefined, to: to || undefined }),
    (d) => d.assignments,
    `${status}|${purpose}|${from}|${to}`
  )
  const { state } = list
  const counts = state.kind === "ready" ? state.counts : {}
  const statusOptions = [{ value: "open", label: "Open (assigned or in progress)" }, ...optionsOf(ASSIGNMENT_STATUS)]

  return (
    <>
      <PageHeader
        title={COPY[role].title}
        description={COPY[role].description}
        actions={
          role === "administrator" && (
            <Button size="lg" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> New assignment
            </Button>
          )
        }
      />

      {state.kind === "ready" && (
        <StatGrid>
          <StatCard icon={ClipboardList} label="Assigned" value={(counts.assigned ?? 0) + (counts.in_progress ?? 0)} hint={`${counts.in_progress ?? 0} in progress`} />
          <StatCard icon={TriangleAlert} accent="warning" label="Overdue" value={counts.overdue ?? 0} />
          <StatCard icon={CalendarClock} accent="info" label="Awaiting review" value={counts.submitted ?? 0} />
          <StatCard icon={ClipboardCheck} accent="success" label="Completed" value={counts.completed ?? 0} />
        </StatGrid>
      )}

      <section aria-label="Assignment list" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Reference, customer or area" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={statusOptions} allLabel="All statuses" />
          <SelectFilter label="Purpose" value={purpose} onChange={setPurpose} options={optionsOf(ASSIGNMENT_PURPOSE)} allLabel="All purposes" />
          <DateFilter label="Scheduled from" value={from} onChange={setFrom} />
          <DateFilter label="Scheduled to" value={to} onChange={setTo} />
        </div>

        <LiveListStatus
          state={state}
          noun="assignments"
          icon={MapPinned}
          emptyDescription={role === "administrator" ? "Adjust the filters, or create an assignment." : role === "collector" ? "No visits match. New assignments appear here and are emailed to you." : "No field visits match these filters."}
          onRetry={list.reload}
        />

        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="hidden sm:table-cell">Reference</TableHead>
                    <TableHead className="hidden md:table-cell">Purpose</TableHead>
                    {role !== "collector" && <TableHead className="hidden lg:table-cell">Collector</TableHead>}
                    <TableHead className="hidden md:table-cell">Scheduled</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Expected</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <PersonCell name={a.customerName} detail={`${a.customerReference} · ${a.customerArea}`} accent="violet" />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs sm:table-cell">{a.reference}</TableCell>
                      <TableCell className="hidden md:table-cell">{ASSIGNMENT_PURPOSE[a.purpose]}</TableCell>
                      {role !== "collector" && <TableCell className="hidden text-subtle-foreground lg:table-cell">{a.collectorName}</TableCell>}
                      <TableCell className="hidden md:table-cell">
                        {formatDate(Date.parse(`${a.scheduledFor}T12:00:00Z`))}
                        <span className="sr-only"> · priority {ASSIGNMENT_PRIORITY[a.priority].label}</span>
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums lg:table-cell">{a.expectedAmountPesewas ? formatGhs(a.expectedAmountPesewas) : "—"}</TableCell>
                      <TableCell>
                        <StatusBadge status={ASSIGNMENT_STATUS[a.effectiveStatus]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => select(a.id)} aria-label={`Open ${a.reference}`}>
                          Open
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="assignments" onPage={list.setPage} />
          </>
        )}
      </section>

      {role === "administrator" && (
        <AssignmentFormDialog
          open={creating}
          onOpenChange={setCreating}
          onError={handleError}
          onSaved={(a) => {
            setCreating(false)
            select(a.id)
          }}
        />
      )}
      <LiveAssignmentSheet assignmentId={selected} role={role} userId={user?.id ?? ""} onClose={() => select(null)} onError={handleError} />
    </>
  )
}
