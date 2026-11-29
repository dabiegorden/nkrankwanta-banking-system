import { useMemo, useState } from "react"
import { Ban, Download, Eye, ScrollText, Users } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { AUDIT_RESULT, ENTITY_TYPE, optionsOf } from "@/lib/banking-labels"
import { DAY_MS } from "@/lib/banking-rules"
import { formatDateTime, fromDateInputValue } from "@/lib/format"
import { ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AuditEvent } from "@/src/types/banking.types"

const roleLabel = (role: AuditEvent["actorRole"]) => (role === "system" ? "System" : ROLE_CONFIG[role].label)

export function AuditLogsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [actor, setActor] = useState("")
  const [role, setRole] = useState("")
  const [action, setAction] = useState("")
  const [entity, setEntity] = useState("")
  const [result, setResult] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")

  const actors = useMemo(() => [...new Map(data.auditEvents.map((e) => [e.actorId, e.actorName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data.auditEvents])
  const actions = useMemo(() => [...new Set(data.auditEvents.map((e) => e.action))].sort(), [data.auditEvents])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = useMemo(
    () =>
      data.auditEvents.filter(
        (e) =>
          matchesQuery(query, e.id, e.description, e.entityId, e.correlationId) &&
          (!actor || e.actorId === actor) &&
          (!role || e.actorRole === role) &&
          (!action || e.action === action) &&
          (!entity || e.entityType === entity) &&
          (!result || e.result === result) &&
          (Number.isNaN(fromTs) || e.at >= fromTs) &&
          (Number.isNaN(toTs) || e.at < toTs + DAY_MS)
      ),
    [data.auditEvents, query, actor, role, action, entity, result, fromTs, toTs]
  )

  const columns: DataTableColumn<AuditEvent>[] = [
    {
      id: "ref",
      header: "Event",
      cell: (e) => (
        <button type="button" onClick={() => openView(e.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {e.id}
        </button>
      ),
      sortValue: (e) => e.id,
    },
    { id: "time", header: "Timestamp", cell: (e) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(e.at)}</span>, sortValue: (e) => e.at, exportValue: (e) => formatDateTime(e.at) },
    { id: "actor", header: "Actor", cell: (e) => e.actorName, sortValue: (e) => e.actorName.toLowerCase(), exportValue: (e) => e.actorName },
    { id: "role", header: "Role", cell: (e) => <span className="text-subtle-foreground">{roleLabel(e.actorRole)}</span>, sortValue: (e) => e.actorRole, exportValue: (e) => roleLabel(e.actorRole), hideable: true },
    { id: "action", header: "Action", cell: (e) => <code className="rounded bg-elevated px-1.5 py-0.5 text-xs">{e.action}</code>, sortValue: (e) => e.action },
    { id: "entity", header: "Entity", cell: (e) => <span className="text-subtle-foreground">{`${ENTITY_TYPE[e.entityType]} · ${e.entityId}`}</span>, sortValue: (e) => `${e.entityType}${e.entityId}`, exportValue: (e) => `${ENTITY_TYPE[e.entityType]} ${e.entityId}`, hideable: true },
    { id: "description", header: "Description", cell: (e) => <span className="block max-w-96 truncate" title={e.description}>{e.description}</span>, sortValue: (e) => e.description.toLowerCase(), exportValue: (e) => e.description, hideable: true },
    { id: "result", header: "Result", cell: (e) => <StatusBadge status={AUDIT_RESULT[e.result]} />, sortValue: (e) => e.result },
    {
      id: "view",
      header: "Details",
      className: "w-12",
      cell: (e) => (
        <Button variant="ghost" size="icon" onClick={() => openView(e.id)} aria-label={`View ${e.id}`}>
          <Eye aria-hidden="true" />
        </Button>
      ),
    },
  ]

  const viewing = viewId ? data.auditEvents.find((e) => e.id === viewId) : undefined
  const changeKeys = viewing ? [...new Set([...Object.keys(viewing.before ?? {}), ...Object.keys(viewing.after ?? {})])] : []

  return (
    <>
      <PageHeader title="Audit Logs" description="Read-only trail of meaningful actions. Records cannot be edited or deleted from the interface." />
      <DemoNotice title="Demonstration audit records">
        These events are stored in this browser for demonstration. They are not tamper-proof production logs; the backend will provide protected, append-only storage. Passwords, recovery codes and secrets are never recorded.
      </DemoNotice>
      <StatGrid>
        <StatCard icon={ScrollText} label="Events recorded" value={data.auditEvents.length} hint={`${rows.length} match current filters`} />
        <StatCard icon={Users} accent="violet" label="Distinct actors" value={actors.length} />
        <StatCard icon={Ban} accent="warning" label="Denied attempts" value={data.auditEvents.filter((e) => e.result === "denied").length} />
        <StatCard icon={Download} accent="info" label="Exports recorded" value={data.auditEvents.filter((e) => e.action === "data.exported").length} />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(e) => e.id}
        caption="Audit events"
        resetKey={`${query}|${actor}|${role}|${action}|${entity}|${result}|${from}|${to}`}
        filtered={!!(query || actor || role || action || entity || result || from || to)}
        onResetFilters={() => {
          setQuery("")
          setActor("")
          setRole("")
          setAction("")
          setEntity("")
          setResult("")
          setFrom("")
          setTo("")
        }}
        exportName="audit-log"
        onExported={(n) => void run((s) => s.recordExport("system", "Exported audit log CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No audit events", description: "Events appear as users work in the portal." }}
        initialSort={{ id: "time", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Event, description, record or correlation ID" />
            <SelectFilter label="Actor" value={actor} onChange={setActor} options={actors.map(([id, name]) => ({ value: id, label: name }))} allLabel="All actors" />
            <SelectFilter label="Role" value={role} onChange={setRole} options={[...USER_ROLES.map((r) => ({ value: r, label: ROLE_CONFIG[r].label })), { value: "system", label: "System" }]} allLabel="All roles" />
            <SelectFilter label="Action" value={action} onChange={setAction} options={actions.map((a) => ({ value: a, label: a }))} allLabel="All actions" />
            <SelectFilter label="Entity" value={entity} onChange={setEntity} options={optionsOf(ENTITY_TYPE)} allLabel="All entities" />
            <SelectFilter label="Result" value={result} onChange={setResult} options={optionsOf(AUDIT_RESULT)} allLabel="All results" />
            <DateFilter label="From" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Audit event ${viewing.id}` : "Audit event"}
        description={viewing?.description}
        badges={viewing && <StatusBadge status={AUDIT_RESULT[viewing.result]} />}
      >
        {viewing ? (
          <div className="flex flex-col gap-5">
            <DetailList
              items={[
                { label: "Timestamp", value: formatDateTime(viewing.at) },
                { label: "Actor", value: `${viewing.actorName} (${roleLabel(viewing.actorRole)})` },
                { label: "Action", value: <code className="text-xs">{viewing.action}</code> },
                { label: "Entity", value: `${ENTITY_TYPE[viewing.entityType]} ${viewing.entityId}` },
                { label: "Correlation ID", value: <code className="text-xs">{viewing.correlationId}</code>, wide: true },
              ]}
            />
            <section>
              <h3 className="mb-2 text-sm font-semibold">Changes</h3>
              {changeKeys.length === 0 ? (
                <p className="text-sm text-muted-foreground">No field-level changes recorded for this event.</p>
              ) : (
                <div className="overflow-hidden rounded-lg border border-border">
                  <Table>
                    <TableCaption className="sr-only">Before and after values</TableCaption>
                    <TableHeader className="bg-surface">
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Field</TableHead>
                        <TableHead>Before</TableHead>
                        <TableHead>After</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {changeKeys.map((key) => (
                        <TableRow key={key}>
                          <TableCell className="font-medium">{key}</TableCell>
                          <TableCell className="whitespace-normal text-subtle-foreground">{viewing.before?.[key] ?? "—"}</TableCell>
                          <TableCell className="whitespace-normal">{viewing.after?.[key] ?? "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>
            <p className="text-xs text-muted-foreground">Audit events are append-only in this demo. There is no edit or delete action.</p>
          </div>
        ) : (
          <RecordNotFound label="Audit event" />
        )}
      </DetailSheet>
    </>
  )
}
