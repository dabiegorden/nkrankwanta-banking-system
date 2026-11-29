import { useMemo, useState } from "react"
import { CheckCircle2, Eye, Flag, ShieldAlert, Siren, UserCheck, UserRoundSearch } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { ExceptionDetails } from "@/components/dashboard/ExceptionDetails"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { SelectField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { EXCEPTION_SEVERITY, EXCEPTION_STATUS, EXCEPTION_TYPE, optionsOf } from "@/lib/banking-labels"
import { userName } from "@/lib/banking-selectors"
import { formatDateTime, formatRelative } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { EntityType, ExceptionCase } from "@/src/types/banking.types"

const ENTITY_ROUTE: Partial<Record<EntityType, string>> = {
  customer: "/admin/customers",
  account: "/admin/accounts",
  loan: "/admin/loans",
  assignment: "/admin/assignments",
  transaction: "/admin/transactions",
  reconciliation: "/admin/reconciliation",
  user: "/admin/users",
}
const SEVERITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 }

export function ExceptionsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [severity, setSeverity] = useState("")
  const [status, setStatus] = useState("")
  const [assigning, setAssigning] = useState<ExceptionCase | null>(null)
  const [escalating, setEscalating] = useState<ExceptionCase | null>(null)
  const [resolving, setResolving] = useState<ExceptionCase | null>(null)

  const rows = useMemo(
    () =>
      data.exceptions.filter(
        (e) => matchesQuery(query, e.id, e.title, e.entityId, e.description) && (!type || e.type === type) && (!severity || e.severity === severity) && (!status || e.status === status)
      ),
    [data.exceptions, query, type, severity, status]
  )
  const open = data.exceptions.filter((e) => e.status !== "resolved")

  function actions(e: ExceptionCase) {
    const closed = e.status === "resolved"
    return [
      { label: "View details", icon: Eye, onSelect: () => openView(e.id) },
      { label: "Assign reviewer", icon: UserCheck, onSelect: () => setAssigning(e), disabled: closed },
      { label: "Escalate", icon: Flag, onSelect: () => setEscalating(e), disabled: closed || e.status === "escalated" },
      { label: e.financial ? "Resolve (officer review required)" : "Resolve", icon: CheckCircle2, onSelect: () => setResolving(e), disabled: closed || e.financial, separated: true },
    ]
  }

  const columns: DataTableColumn<ExceptionCase>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (e) => (
        <button type="button" onClick={() => openView(e.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {e.id}
        </button>
      ),
      sortValue: (e) => e.id,
    },
    { id: "title", header: "Exception", cell: (e) => <span className="block max-w-72 truncate" title={e.title}>{e.title}</span>, sortValue: (e) => e.title.toLowerCase(), exportValue: (e) => e.title },
    { id: "type", header: "Type", cell: (e) => <span className="text-subtle-foreground">{EXCEPTION_TYPE[e.type]}</span>, sortValue: (e) => e.type, exportValue: (e) => EXCEPTION_TYPE[e.type] },
    { id: "severity", header: "Severity", cell: (e) => <StatusBadge status={EXCEPTION_SEVERITY[e.severity]} />, sortValue: (e) => SEVERITY_RANK[e.severity], exportValue: (e) => e.severity },
    { id: "entity", header: "Related record", cell: (e) => <RecordLink to={ENTITY_ROUTE[e.entityType] ?? "/admin/audit-logs"} id={e.entityId} mono>{e.entityId}</RecordLink>, sortValue: (e) => e.entityId, hideable: true },
    { id: "assigned", header: "Assigned to", cell: (e) => <span className="text-subtle-foreground">{e.assignedTo ? userName(data, e.assignedTo) : "Unassigned"}</span>, sortValue: (e) => userName(data, e.assignedTo), exportValue: (e) => (e.assignedTo ? userName(data, e.assignedTo) : "Unassigned"), hideable: true },
    { id: "created", header: "Raised", cell: (e) => <span className="text-subtle-foreground">{formatRelative(e.createdAt, now)}</span>, sortValue: (e) => e.createdAt, exportValue: (e) => formatDateTime(e.createdAt) },
    { id: "status", header: "Status", cell: (e) => <StatusBadge status={EXCEPTION_STATUS[e.status]} />, sortValue: (e) => e.status, exportValue: (e) => EXCEPTION_STATUS[e.status].label },
    { id: "actions", header: "Actions", className: "w-12", cell: (e) => <RowActions label={e.id} actions={actions(e)} /> },
  ]

  const viewing = viewId ? data.exceptions.find((e) => e.id === viewId) : undefined

  return (
    <>
      <PageHeader
        title="Exception Management"
        description="Duplicates, missing data, reconciliation differences, overdue approvals and visits, and validation failures. Every action is recorded in the audit trail."
      />
      <StatGrid>
        <StatCard icon={ShieldAlert} label="Open exceptions" value={open.length} hint={`${data.exceptions.length - open.length} resolved`} />
        <StatCard icon={Siren} accent="warning" label="High or critical" value={open.filter((e) => e.severity === "high" || e.severity === "critical").length} />
        <StatCard icon={UserRoundSearch} accent="violet" label="Unassigned" value={open.filter((e) => !e.assignedTo).length} />
        <StatCard icon={Flag} accent="primary" label="Escalated" value={open.filter((e) => e.status === "escalated").length} />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(e) => e.id}
        caption="Exceptions"
        resetKey={`${query}|${type}|${severity}|${status}`}
        filtered={!!(query || type || severity || status)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setSeverity("")
          setStatus("")
        }}
        exportName="exceptions"
        onExported={(n) => void run((s) => s.recordExport("exception", "Exported exceptions CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No exceptions", description: "No validation or operational issues have been raised." }}
        initialSort={{ id: "severity", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference, title or related record" />
            <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(EXCEPTION_TYPE)} allLabel="All types" />
            <SelectFilter label="Severity" value={severity} onChange={setSeverity} options={optionsOf(EXCEPTION_SEVERITY)} allLabel="Any severity" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(EXCEPTION_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <AssignExceptionDialog exception={assigning} onClose={() => setAssigning(null)} />
      <ConfirmDialog
        open={escalating !== null}
        onOpenChange={(o) => !o && setEscalating(null)}
        title={`Escalate ${escalating?.id ?? ""}?`}
        description="Severity rises one level and officers are notified."
        confirmLabel="Escalate"
        destructive
        reasonLabel="Escalation reason"
        onConfirm={async (reason) => (escalating ? (await run((s) => s.escalateException(escalating.id, reason), `${escalating.id} escalated`)).ok : false)}
      />
      <ConfirmDialog
        open={resolving !== null}
        onOpenChange={(o) => !o && setResolving(null)}
        title={`Resolve ${resolving?.id ?? ""}?`}
        description="Only non-financial exceptions can be resolved here. The resolution is kept in the exception history."
        confirmLabel="Resolve exception"
        reasonLabel="Resolution"
        minReason={10}
        onConfirm={async (reason) => (resolving ? (await run((s) => s.resolveException(resolving.id, reason), `${resolving.id} resolved`)).ok : false)}
      />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing?.title ?? "Exception"}
        description={viewing ? `${viewing.id} · ${EXCEPTION_TYPE[viewing.type]}` : undefined}
        badges={
          viewing && (
            <>
              <StatusBadge status={EXCEPTION_STATUS[viewing.status]} />
              <StatusBadge status={EXCEPTION_SEVERITY[viewing.severity]} />
              {viewing.financial && <StatusBadge status={{ label: "Financial", tone: "violet" }} />}
            </>
          )
        }
        actions={
          viewing &&
          viewing.status !== "resolved" && (
            <>
              <Button variant="secondary" onClick={() => setAssigning(viewing)}>
                <UserCheck aria-hidden="true" /> Assign
              </Button>
              <Button variant="secondary" onClick={() => setEscalating(viewing)} disabled={viewing.status === "escalated"}>
                <Flag aria-hidden="true" /> Escalate
              </Button>
              <Button onClick={() => setResolving(viewing)} disabled={viewing.financial}>
                <CheckCircle2 aria-hidden="true" /> Resolve
              </Button>
            </>
          )
        }
      >
        {viewing ? (
          <ExceptionDetails
            key={viewing.id}
            data={data}
            exception={viewing}
            canAddNote={viewing.status !== "resolved"}
            notice={
              viewing.financial &&
              viewing.status !== "resolved" && (
                <DemoNotice title="Financial exception">This involves money postings, so it must be resolved through independent review in the Bank Officer portal. Administrators can assign, annotate and escalate.</DemoNotice>
              )
            }
          />
        ) : (
          <RecordNotFound label="Exception" />
        )}
      </DetailSheet>
    </>
  )
}

function AssignExceptionDialog({ exception, onClose }: { exception: ExceptionCase | null; onClose: () => void }) {
  return exception ? <AssignExceptionForm exception={exception} onClose={onClose} /> : null
}

function AssignExceptionForm({ exception, onClose }: { exception: ExceptionCase; onClose: () => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [userId, setUserId] = useState(exception.assignedTo ?? "")
  const [error, setError] = useState<string | null>(null)
  const reviewers = data.users.filter((u) => u.status === "active" && (u.role === "administrator" || u.role === "bank_officer"))

  async function submit() {
    if (!userId) {
      setError("Select a reviewer.")
      return
    }
    const result = await run((s) => s.assignException(exception.id, userId), `${exception.id} assigned to ${userName(data, userId)}`, { toastError: false })
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Assign ${exception.id}`} description={exception.title} submitLabel="Assign" pending={pending} error={error} onSubmit={submit}>
      <SelectField
        label="Reviewer"
        required
        value={userId}
        onChange={(e) => setUserId(e.target.value)}
        placeholder="Select an administrator or bank officer"
        options={reviewers.map((u) => ({ value: u.id, label: `${u.displayName} · ${u.role === "administrator" ? "Administrator" : "Bank Officer"}` }))}
      />
    </FormDialog>
  )
}
