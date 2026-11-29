import { useMemo, useState } from "react"
import { BookUser, CircleCheck, FileClock, UserMinus } from "lucide-react"

import { CustomerProfile } from "@/components/dashboard/CustomerProfile"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { CUSTOMER_STATUS, optionsOf, SERVICE_AREAS } from "@/lib/banking-labels"
import { DAY_MS, DISBURSED_STATUSES } from "@/lib/banking-rules"
import { activeCollectors, collectorName, customerKycProgress, getIndex } from "@/lib/banking-selectors"
import { formatDate } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Customer } from "@/src/types/banking.types"

export function CustomerRecordsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [area, setArea] = useState("")
  const [collector, setCollector] = useState("")
  const [status, setStatus] = useState("")
  const [kyc, setKyc] = useState("")

  const index = getIndex(data)
  const rows = useMemo(
    () =>
      data.customers.filter((c) => {
        const complete = customerKycProgress(c).done === 4
        return (
          matchesQuery(query, c.id, c.fullName, c.phone, c.area) &&
          (!area || c.area === area) &&
          (!collector || c.assignedCollectorId === collector) &&
          (!status || c.status === status) &&
          (!kyc || (kyc === "complete") === complete)
        )
      }),
    [data.customers, query, area, collector, status, kyc]
  )

  const liveLoans = (c: Customer) => (index.loansByCustomer.get(c.id) ?? []).filter((l) => DISBURSED_STATUSES.includes(l.status) && l.status !== "completed").length
  const recentCollections = (c: Customer) => (index.txByCustomer.get(c.id) ?? []).filter((t) => t.channel === "field" && now - t.createdAt <= 30 * DAY_MS).length

  const columns: DataTableColumn<Customer>[] = [
    { id: "ref", header: "Reference", cell: (c) => <span className="font-mono text-xs text-subtle-foreground">{c.id}</span>, sortValue: (c) => c.id },
    {
      id: "name",
      header: "Customer",
      cell: (c) => (
        <button type="button" onClick={() => openView(c.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={c.fullName} detail={c.area} accent="violet" />
        </button>
      ),
      sortValue: (c) => c.fullName.toLowerCase(),
      exportValue: (c) => c.fullName,
    },
    { id: "status", header: "Status", cell: (c) => <StatusBadge status={CUSTOMER_STATUS[c.status]} />, sortValue: (c) => c.status, exportValue: (c) => CUSTOMER_STATUS[c.status].label },
    { id: "collector", header: "Assigned collector", cell: (c) => <RecordLink to="/officer/collectors" id={c.assignedCollectorId}>{collectorName(data, c.assignedCollectorId)}</RecordLink>, sortValue: (c) => collectorName(data, c.assignedCollectorId).toLowerCase(), exportValue: (c) => collectorName(data, c.assignedCollectorId), hideable: true },
    {
      id: "kyc",
      header: "KYC checklist",
      cell: (c) => {
        const { done, total } = customerKycProgress(c)
        return <StatusBadge status={{ label: `${done}/${total} items`, tone: done === total ? "success" : "warning" }} />
      },
      sortValue: (c) => customerKycProgress(c).done,
      exportValue: (c) => `${customerKycProgress(c).done}/4`,
    },
    { id: "accounts", header: "Accounts", cell: (c) => index.accountsByCustomer.get(c.id)?.length ?? 0, sortValue: (c) => index.accountsByCustomer.get(c.id)?.length ?? 0, align: "right", hideable: true },
    { id: "loans", header: "Live loans", cell: (c) => liveLoans(c), sortValue: (c) => liveLoans(c), align: "right", hideable: true },
    { id: "collections", header: "Collections (30d)", cell: (c) => recentCollections(c), sortValue: (c) => recentCollections(c), align: "right", hideable: true },
    { id: "registered", header: "Registered", cell: (c) => formatDate(c.registeredAt), sortValue: (c) => c.registeredAt, exportValue: (c) => formatDate(c.registeredAt), hideable: true, defaultHidden: true },
  ]

  const viewing = viewId ? index.customersById.get(viewId) : undefined

  return (
    <>
      <PageHeader title="Customer Records" description="Read-only customer information for verification and loan appraisal. Registration, editing and portal access are managed by administrators." />
      <StatGrid>
        <StatCard icon={BookUser} label="Customers" value={data.customers.length} />
        <StatCard icon={CircleCheck} accent="success" label="Active" value={data.customers.filter((c) => c.status === "active").length} />
        <StatCard icon={FileClock} accent="info" label="KYC pending" value={data.customers.filter((c) => c.status === "pending_kyc").length} />
        <StatCard icon={UserMinus} accent="warning" label="Suspended" value={data.customers.filter((c) => c.status === "suspended").length} />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(c) => c.id}
        caption="Customer records"
        resetKey={`${query}|${area}|${collector}|${status}|${kyc}`}
        filtered={!!(query || area || collector || status || kyc)}
        onResetFilters={() => {
          setQuery("")
          setArea("")
          setCollector("")
          setStatus("")
          setKyc("")
        }}
        exportName="customer-records"
        onExported={(n) => void run((s) => s.recordExport("customer", "Exported customer records CSV (officer view)", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No customers", description: "Customers are registered by administrators." }}
        initialSort={{ id: "ref", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference, phone or area" />
            <SelectFilter label="Area" value={area} onChange={setArea} options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))} allLabel="All areas" />
            <SelectFilter label="Collector" value={collector} onChange={setCollector} options={activeCollectors(data).map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(CUSTOMER_STATUS)} allLabel="All statuses" />
            <SelectFilter label="KYC" value={kyc} onChange={setKyc} options={[{ value: "complete", label: "Complete" }, { value: "incomplete", label: "Incomplete" }]} allLabel="Any" />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing?.fullName ?? "Customer"}
        description={viewing ? `${viewing.id} · ${viewing.area} · registered ${formatDate(viewing.registeredAt)}` : undefined}
        badges={viewing && <StatusBadge status={CUSTOMER_STATUS[viewing.status]} />}
      >
        {viewing ? <CustomerProfile data={data} customer={viewing} now={now} /> : <RecordNotFound label="Customer" />}
      </DetailSheet>
    </>
  )
}
