import { useMemo, useState } from "react"
import { BadgeCheck, Hourglass, UserX, Wallet } from "lucide-react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { ChartDataTable } from "@/components/dashboard/DashboardCharts"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { APPROVAL_ACTION, ASSIGNMENT_STATUS, optionsOf, SERVICE_AREAS, TRANSACTION_STATUS, TRANSACTION_TYPE, USER_STATUS } from "@/lib/banking-labels"
import { affectsBalance, pesewasToDecimal } from "@/lib/banking-rules"
import { assignmentStatus, collectorName, collectorStats, customerName, getIndex, userName, type CollectorStats } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs, formatGhsCompact } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, CollectorProfile, StaffUser } from "@/src/types/banking.types"

type Row = { profile: CollectorProfile; user: StaffUser | undefined; stats: CollectorStats; approvedCount: number }

export function CollectorMonitoringPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [area, setArea] = useState("")
  const [status, setStatus] = useState("")

  const all = useMemo<Row[]>(() => {
    const index = getIndex(data)
    return data.collectors.map((profile) => ({
      profile,
      user: index.usersById.get(profile.userId),
      stats: collectorStats(data, profile.id, now),
      approvedCount: (index.txByCollector.get(profile.id) ?? []).filter((t) => t.type !== "reversal" && affectsBalance(t.status)).length,
    }))
  }, [data, now])
  const rows = all.filter((r) => matchesQuery(query, r.profile.id, r.user?.displayName, r.profile.area) && (!area || r.profile.area === area) && (!status || r.user?.status === status))

  const columns: DataTableColumn<Row>[] = [
    { id: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.profile.id}</span>, sortValue: (r) => r.profile.id },
    {
      id: "name",
      header: "Collector",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.profile.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={r.user?.displayName ?? "Unknown"} detail={r.profile.area} />
        </button>
      ),
      sortValue: (r) => (r.user?.displayName ?? "").toLowerCase(),
      exportValue: (r) => r.user?.displayName ?? "",
    },
    { id: "area", header: "Area", cell: (r) => r.profile.area, sortValue: (r) => r.profile.area, hideable: true, defaultHidden: true },
    { id: "customers", header: "Customers", cell: (r) => r.stats.customers, sortValue: (r) => r.stats.customers, align: "right" },
    { id: "assignments", header: "Active visits", cell: (r) => r.stats.openAssignments, sortValue: (r) => r.stats.openAssignments, align: "right", hideable: true },
    { id: "submitted", header: "Submitted", cell: (r) => r.stats.collectionsCount, sortValue: (r) => r.stats.collectionsCount, align: "right", hideable: true },
    { id: "approved", header: "Approved", cell: (r) => <span className="font-semibold">{formatGhs(r.stats.approvedValue)}</span>, sortValue: (r) => r.stats.approvedValue, exportValue: (r) => pesewasToDecimal(r.stats.approvedValue), align: "right" },
    { id: "pending", header: "Pending", cell: (r) => (r.stats.pendingCount ? `${r.stats.pendingCount} · ${formatGhs(r.stats.pendingValue)}` : "—"), sortValue: (r) => r.stats.pendingValue, exportValue: (r) => r.stats.pendingCount, align: "right" },
    { id: "rejected", header: "Rejected", cell: (r) => (r.stats.rejectedCount ? <span className="text-warning">{r.stats.rejectedCount}</span> : "0"), sortValue: (r) => r.stats.rejectedCount, exportValue: (r) => r.stats.rejectedCount, align: "right" },
    { id: "completion", header: "Visit completion", cell: (r) => (r.stats.completionRate === null ? "—" : `${r.stats.completionRate}%`), sortValue: (r) => r.stats.completionRate ?? -1, exportValue: (r) => (r.stats.completionRate === null ? "" : `${r.stats.completionRate}%`), align: "right" },
    { id: "status", header: "Status", cell: (r) => (r.user ? <StatusBadge status={USER_STATUS[r.user.status]} /> : "—"), sortValue: (r) => r.user?.status ?? "", exportValue: (r) => (r.user ? USER_STATUS[r.user.status].label : "") },
  ]

  const viewing = all.find((r) => r.profile.id === viewId)
  const active = all.filter((r) => r.user?.status === "active")

  return (
    <>
      <PageHeader title="Collector Monitoring" description="Field collector performance derived from shared transaction and visit records. Officers monitor collectors; creating, suspending or reassigning staff is an administrator task." />
      <StatGrid>
        <StatCard icon={Wallet} label="Collectors" value={all.length} hint={`${active.length} active`} />
        <StatCard icon={BadgeCheck} accent="success" label="Approved collections (30 days)" value={formatGhs(all.reduce((n, r) => n + r.stats.last30Value, 0))} />
        <StatCard icon={Hourglass} accent="info" label="Awaiting verification" value={all.reduce((n, r) => n + r.stats.pendingCount, 0)} hint={formatGhs(all.reduce((n, r) => n + r.stats.pendingValue, 0))} />
        <StatCard icon={UserX} accent="warning" label="Rejected submissions" value={all.reduce((n, r) => n + r.stats.rejectedCount, 0)} hint="All time" />
      </StatGrid>
      <DemoNotice title="No location tracking">This prototype does not record or display collector locations or GPS data. Performance figures come only from submitted records and their verification outcomes.</DemoNotice>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.profile.id}
        caption="Collector performance"
        resetKey={`${query}|${area}|${status}`}
        filtered={!!(query || area || status)}
        onResetFilters={() => {
          setQuery("")
          setArea("")
          setStatus("")
        }}
        exportName="collector-performance"
        onExported={(n) => void run((s) => s.recordExport("user", "Exported collector performance CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No collectors", description: "Collectors are added by administrators." }}
        initialSort={{ id: "approved", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference or area" />
            <SelectFilter label="Area" value={area} onChange={setArea} options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))} allLabel="All areas" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(USER_STATUS)} allLabel="All statuses" />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing?.user?.displayName ?? "Collector"}
        description={viewing ? `${viewing.profile.id} · ${viewing.profile.area} · joined ${formatDate(viewing.profile.joinedAt)}` : undefined}
        badges={viewing?.user && <StatusBadge status={USER_STATUS[viewing.user.status]} />}
      >
        {viewing ? <CollectorDetails key={viewing.profile.id} data={data} row={viewing} now={now} /> : <RecordNotFound label="Collector" />}
      </DetailSheet>
    </>
  )
}

const chartConfig = {
  approved: { label: "Approved value", color: "var(--chart-1)" },
  rejected: { label: "Rejected value", color: "var(--chart-2)" },
} satisfies ChartConfig

function CollectorDetails({ data, row, now }: { data: BankingDataset; row: Row; now: number }) {
  const index = getIndex(data)
  const id = row.profile.id
  const customers = data.customers.filter((c) => c.assignedCollectorId === id)
  const assignments = data.assignments.filter((a) => a.collectorId === id).sort((a, b) => b.scheduledFor - a.scheduledFor)
  const history = (index.txByCollector.get(id) ?? []).filter((t) => t.type !== "reversal").sort((a, b) => b.createdAt - a.createdAt)
  const outcomes = history.flatMap((t) => (index.approvalsByItem.get(t.id) ?? []).filter((a) => a.action === "approved" || a.action === "rejected" || a.action === "correction_requested")).sort((a, b) => b.at - a.at)

  const months = (() => {
    const fmt = new Intl.DateTimeFormat("en-GH", { month: "short" })
    const points = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now)
      d.setDate(1)
      d.setHours(0, 0, 0, 0)
      d.setMonth(d.getMonth() - (5 - i))
      return { start: d.getTime(), label: fmt.format(d), approved: 0, rejected: 0 }
    })
    for (const t of history) {
      const point = [...points].reverse().find((p) => t.createdAt >= p.start)
      if (!point) continue
      if (affectsBalance(t.status)) point.approved += t.amount
      else if (t.status === "rejected") point.rejected += t.amount
    }
    return points
  })()

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Approved (all time)" value={formatGhs(row.stats.approvedValue)} />
        <MiniStat label="Pending verification" value={`${row.stats.pendingCount} · ${formatGhs(row.stats.pendingValue)}`} />
        <MiniStat label="Rejected entries" value={row.stats.rejectedCount} />
        <MiniStat label="Visit completion" value={row.stats.completionRate === null ? "—" : `${row.stats.completionRate}%`} />
      </div>
      <DetailList
        items={[
          { label: "Phone (fictional)", value: row.user?.phone ?? "—" },
          { label: "Service area", value: row.profile.area },
          { label: "Assigned customers", value: row.stats.customers },
          { label: "Last active", value: row.user?.lastActiveAt ? formatDateTime(row.user.lastActiveAt) : "—" },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Monthly verification outcomes</h3>
        <ChartContainer config={chartConfig} className="aspect-auto h-52 w-full">
          <BarChart data={months} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} width={60} tickFormatter={(v: number) => formatGhsCompact(v)} />
            <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => `${chartConfig[name as keyof typeof chartConfig]?.label ?? name}: ${formatGhs(Number(value))}`} />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="approved" fill="var(--color-approved)" radius={[4, 4, 0, 0]} />
            <Bar dataKey="rejected" fill="var(--color-rejected)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartContainer>
        <ChartDataTable caption={`Monthly outcomes for ${collectorName(data, id)}`} headers={["Month", "Approved value", "Rejected value"]} rows={months.map((m) => [m.label, formatGhs(m.approved), formatGhs(m.rejected)])} />
      </section>
      <Tabs defaultValue="customers">
        <ScrollableTabsList>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="assignments">Visits ({assignments.length})</TabsTrigger>
          <TabsTrigger value="history">Collections ({history.length})</TabsTrigger>
          <TabsTrigger value="outcomes">Verification outcomes ({outcomes.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="customers" className="mt-3">
          <SimpleList empty="No assigned customers." items={customers.map((c) => ({ key: c.id, primary: <RecordLink to="/officer/customers" id={c.id}>{c.fullName}</RecordLink>, secondary: `${c.id} · ${c.area}` }))} />
        </TabsContent>
        <TabsContent value="assignments" className="mt-3">
          <SimpleList
            empty="No field visits."
            items={assignments.slice(0, 30).map((a) => ({
              key: a.id,
              primary: <RecordLink to="/officer/assignments" id={a.id} mono>{a.id}</RecordLink>,
              secondary: `${customerName(data, a.customerId)} · ${formatDate(a.scheduledFor)}`,
              trailing: <StatusBadge status={ASSIGNMENT_STATUS[assignmentStatus(a, now)]} />,
            }))}
          />
        </TabsContent>
        <TabsContent value="history" className="mt-3">
          <SimpleList
            empty="No collections recorded."
            items={history.slice(0, 30).map((t) => ({
              key: t.id,
              primary: <RecordLink to="/officer/transactions" id={t.id} mono>{t.id}</RecordLink>,
              secondary: `${TRANSACTION_TYPE[t.type]} · ${customerName(data, t.customerId)} · ${formatDateTime(t.createdAt)}`,
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }))}
          />
        </TabsContent>
        <TabsContent value="outcomes" className="mt-3">
          <SimpleList
            empty="No verification decisions yet."
            items={outcomes.slice(0, 30).map((a) => ({
              key: a.id,
              primary: <RecordLink to="/officer/transactions" id={a.itemId} mono>{a.itemId}</RecordLink>,
              secondary: `${userName(data, a.actorId)} · ${formatDateTime(a.at)}${a.reason ? ` · ${a.reason}` : ""}`,
              trailing: <StatusBadge status={APPROVAL_ACTION[a.action]} />,
            }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
