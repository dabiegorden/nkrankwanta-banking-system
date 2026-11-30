import { useMemo, useState } from "react"
import { CheckCircle2, Flag, PlayCircle, ShieldAlert, Siren, UserRoundCheck, UserRoundSearch } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { ExceptionDetails } from "@/components/dashboard/ExceptionDetails"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { recordRouteFor, usePortal } from "@/components/dashboard/portal"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { EXCEPTION_SEVERITY, EXCEPTION_STATUS, EXCEPTION_TYPE, optionsOf } from "@/lib/banking-labels"
import { userName } from "@/lib/banking-selectors"
import { exceptionResolutionBlocker, exceptionStanding } from "@/lib/banking-workflow"
import { formatDateTime, formatRelative } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, ExceptionCase } from "@/src/types/banking.types"

type View = "mine" | "unassigned" | "open" | "resolved"
const SEVERITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 }

export function OfficerExceptionsPage() {
  const data = useBankingData()
  const now = useNow()
  const portal = usePortal()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("mine")
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [severity, setSeverity] = useState("")
  const [status, setStatus] = useState("")

  const byView = useMemo(() => {
    const groups: Record<View, ExceptionCase[]> = { mine: [], unassigned: [], open: [], resolved: [] }
    for (const e of data.exceptions) {
      const standing = exceptionStanding(e, userId)
      if (standing === "closed") groups.resolved.push(e)
      else {
        groups.open.push(e)
        if (standing === "mine") groups.mine.push(e)
        if (standing === "unassigned") groups.unassigned.push(e)
      }
    }
    return groups
  }, [data.exceptions, userId])
  const rows = byView[view].filter((e) => matchesQuery(query, e.id, e.title, e.entityId, e.description) && (!type || e.type === type) && (!severity || e.severity === severity) && (!status || e.status === status))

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
    { id: "type", header: "Category", cell: (e) => <span className="text-subtle-foreground">{EXCEPTION_TYPE[e.type]}</span>, sortValue: (e) => e.type, exportValue: (e) => EXCEPTION_TYPE[e.type] },
    { id: "severity", header: "Severity", cell: (e) => <StatusBadge status={EXCEPTION_SEVERITY[e.severity]} />, sortValue: (e) => SEVERITY_RANK[e.severity], exportValue: (e) => e.severity },
    { id: "entity", header: "Related record", cell: (e) => <RecordLink to={recordRouteFor(portal, e.entityType)} id={e.entityId} mono>{e.entityId}</RecordLink>, sortValue: (e) => e.entityId, hideable: true },
    { id: "assigned", header: "Assigned reviewer", cell: (e) => <span className="text-subtle-foreground">{e.assignedTo === userId ? "You" : e.assignedTo ? userName(data, e.assignedTo) : "Unassigned"}</span>, sortValue: (e) => userName(data, e.assignedTo), exportValue: (e) => (e.assignedTo ? userName(data, e.assignedTo) : "Unassigned"), hideable: true },
    { id: "created", header: "Raised", cell: (e) => <span className="text-subtle-foreground">{formatRelative(e.createdAt, now)}</span>, sortValue: (e) => e.createdAt, exportValue: (e) => formatDateTime(e.createdAt) },
    {
      id: "status",
      header: "Status",
      cell: (e) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={EXCEPTION_STATUS[e.status]} />
          {e.financial && <StatusBadge status={{ label: "Financial", tone: "violet" }} />}
        </span>
      ),
      sortValue: (e) => e.status,
      exportValue: (e) => EXCEPTION_STATUS[e.status].label,
    },
  ]

  const viewing = viewId ? data.exceptions.find((e) => e.id === viewId) : undefined
  const open = byView.open

  return (
    <>
      <PageHeader title="Exception Management" description="Investigate duplicates, missing evidence, invalid amounts, reconciliation differences and overdue work. Take an exception before acting on it; every action is audited." />
      <StatGrid>
        <StatCard icon={UserRoundCheck} label="Assigned to you" value={byView.mine.length} hint={`${byView.mine.filter((e) => e.status === "escalated").length} escalated`} />
        <StatCard icon={UserRoundSearch} accent="info" label="Unassigned" value={byView.unassigned.length} hint="Available to investigate" />
        <StatCard icon={Siren} accent="warning" label="High or critical" value={open.filter((e) => e.severity === "high" || e.severity === "critical").length} hint={`${open.length} open in total`} />
        <StatCard icon={ShieldAlert} accent="violet" label="Financial, open" value={open.filter((e) => e.financial).length} hint="Need a completed financial decision first" />
      </StatGrid>
      <QueueTabs
        label="Exception views"
        value={view}
        onChange={setView}
        views={[
          { value: "mine", label: "Assigned to me", count: byView.mine.length },
          { value: "unassigned", label: "Unassigned", count: byView.unassigned.length },
          { value: "open", label: "All open", count: open.length },
          { value: "resolved", label: "Resolved", count: byView.resolved.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(e) => e.id}
          caption={`Exceptions: ${view}`}
          resetKey={`${view}|${query}|${type}|${severity}|${status}`}
          filtered={!!(query || type || severity || status)}
          onResetFilters={() => {
            setQuery("")
            setType("")
            setSeverity("")
            setStatus("")
          }}
          exportName={`exceptions-${view}`}
          onExported={(n) => void run((s) => s.recordExport("exception", `Exported exceptions (${view}) CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={view === "mine" ? { title: "No exceptions assigned to you", description: "Take an unassigned exception to start an investigation." } : { title: "No exceptions", description: "Nothing matches this view." }}
          initialSort={{ id: "severity", desc: true }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Reference, title or related record" />
              <SelectFilter label="Category" value={type} onChange={setType} options={optionsOf(EXCEPTION_TYPE)} allLabel="All categories" />
              <SelectFilter label="Severity" value={severity} onChange={setSeverity} options={optionsOf(EXCEPTION_SEVERITY)} allLabel="Any severity" />
              {view !== "resolved" && <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(EXCEPTION_STATUS).filter((o) => o.value !== "resolved")} allLabel="All statuses" />}
            </>
          }
        />
      </QueueTabs>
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
      >
        {viewing ? <ExceptionReview key={viewing.id} data={data} exception={viewing} userId={userId} /> : <RecordNotFound label="Exception" />}
      </DetailSheet>
    </>
  )
}

function ExceptionReview({ data, exception: e, userId }: { data: BankingDataset; exception: ExceptionCase; userId: string }) {
  const { pending, run } = useBankingAction()
  const [dialog, setDialog] = useState<"escalate" | "resolve" | null>(null)
  const standing = exceptionStanding(e, userId)
  const blocker = exceptionResolutionBlocker(data, e)

  return (
    <div className="flex flex-col gap-5">
      {standing !== "closed" && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-2">
            {standing === "unassigned" && (
              <Button disabled={pending} onClick={() => void run((s) => s.claimException(e.id), `Investigation of ${e.id} started`)}>
                {pending ? <Spinner aria-hidden="true" /> : <PlayCircle aria-hidden="true" />} Start investigation
              </Button>
            )}
            {standing === "mine" && (
              <>
                <Button onClick={() => setDialog("resolve")} disabled={blocker !== null}>
                  <CheckCircle2 aria-hidden="true" /> Resolve
                </Button>
                <Button variant="secondary" onClick={() => setDialog("escalate")} disabled={e.status === "escalated"}>
                  <Flag aria-hidden="true" /> {e.status === "escalated" ? "Escalated" : "Escalate"}
                </Button>
              </>
            )}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {standing === "other"
              ? `Assigned to ${userName(data, e.assignedTo)}. You can view it but not act on it.`
              : standing === "unassigned"
                ? "Start the investigation to take this exception. It is then assigned to you."
                : blocker
                  ? `Resolution unavailable: ${blocker}`
                  : "You can resolve this exception with a documented reason."}
          </p>
        </div>
      )}
      <ExceptionDetails
        data={data}
        exception={e}
        canAddNote={standing === "mine"}
        notice={e.financial && standing !== "closed" && <DemoNotice title="Financial exception">Resolve it only after the underlying verification or reconciliation decision is complete. The service enforces this rule.</DemoNotice>}
      />
      <ConfirmDialog
        open={dialog === "escalate"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Escalate ${e.id}?`}
        description="Severity rises one level and administrators and officers are notified."
        confirmLabel="Escalate"
        reasonLabel="Escalation reason"
        onConfirm={async (reason) => (await run((s) => s.escalateException(e.id, reason), `${e.id} escalated`)).ok}
      />
      <ConfirmDialog
        open={dialog === "resolve"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Resolve ${e.id}?`}
        description="The resolution is kept in the exception history and the audit trail."
        confirmLabel="Resolve exception"
        reasonLabel="Resolution"
        minReason={10}
        onConfirm={async (reason) => (await run((s) => s.resolveException(e.id, reason), `${e.id} resolved`)).ok}
      />
    </div>
  )
}
