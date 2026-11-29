import { useMemo, useState } from "react"
import { BookUser, CalendarPlus, CircleCheck, Eye, FileClock, Pencil, UserCheck, UserMinus, UserPlus, WalletCards } from "lucide-react"

import { AccountFormDialog } from "@/components/admin/AccountFormDialog"
import { AssignmentFormDialog } from "@/components/admin/AssignmentFormDialog"
import { CustomerFormDialog } from "@/components/admin/CustomerFormDialog"
import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { CustomerProfile } from "@/components/dashboard/CustomerProfile"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useCreateParam, useViewParam } from "@/hooks/use-view-param"
import { CUSTOMER_STATUS, optionsOf, SERVICE_AREAS } from "@/lib/banking-labels"
import { activeCollectors, collectorName, customerKycProgress, getIndex } from "@/lib/banking-selectors"
import { formatDate } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Customer } from "@/src/types/banking.types"

export function CustomersPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [createRequested, clearCreate] = useCreateParam()
  const [query, setQuery] = useState("")
  const [area, setArea] = useState("")
  const [collector, setCollector] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [accountFor, setAccountFor] = useState<Customer | null>(null)
  const [visitFor, setVisitFor] = useState<Customer | null>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)

  const { accountsByCustomer } = getIndex(data)
  const rows = useMemo(
    () =>
      data.customers.filter(
        (c) =>
          matchesQuery(query, c.id, c.fullName, c.phone, c.email, c.area) &&
          (!area || c.area === area) &&
          (!collector || c.assignedCollectorId === collector) &&
          (!status || c.status === status)
      ),
    [data.customers, query, area, collector, status]
  )

  function requestStatus(customer: Customer, next: "active" | "suspended") {
    const complete = customerKycProgress(customer).done === 4
    setStatusRequest({
      title: `${next === "active" ? "Activate" : "Suspend"} ${customer.fullName}?`,
      description:
        next === "suspended"
          ? "Suspended customers cannot be visited or open new accounts. Existing records and balances are unchanged."
          : complete
            ? "The customer will become active."
            : "KYC checklist is incomplete, so the customer will return to KYC pending rather than active.",
      confirmLabel: next === "active" ? "Activate" : "Suspend",
      destructive: next === "suspended",
      run: async (reason) => (await run((s) => s.setCustomerStatus(customer.id, next, reason), `${customer.fullName} status updated`)).ok,
    })
  }

  const columns: DataTableColumn<Customer>[] = [
    { id: "ref", header: "Reference", cell: (c) => <span className="font-mono text-xs text-subtle-foreground">{c.id}</span>, sortValue: (c) => c.id },
    {
      id: "name",
      header: "Customer",
      cell: (c) => (
        <button type="button" onClick={() => openView(c.id)} className="rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PersonCell name={c.fullName} detail={c.phone} accent="violet" />
        </button>
      ),
      sortValue: (c) => c.fullName.toLowerCase(),
      exportValue: (c) => c.fullName,
    },
    { id: "phone", header: "Phone (fictional)", cell: (c) => c.phone, sortValue: (c) => c.phone, hideable: true, defaultHidden: true },
    { id: "area", header: "Area", cell: (c) => c.area, sortValue: (c) => c.area },
    { id: "collector", header: "Collector", cell: (c) => <span className="text-subtle-foreground">{collectorName(data, c.assignedCollectorId)}</span>, sortValue: (c) => collectorName(data, c.assignedCollectorId).toLowerCase(), exportValue: (c) => collectorName(data, c.assignedCollectorId), hideable: true },
    {
      id: "kyc",
      header: "KYC",
      cell: (c) => {
        const { done, total } = customerKycProgress(c)
        return <StatusBadge status={{ label: `${done}/${total} items`, tone: done === total ? "success" : "warning" }} />
      },
      sortValue: (c) => customerKycProgress(c).done,
      exportValue: (c) => `${customerKycProgress(c).done}/4`,
    },
    { id: "accounts", header: "Accounts", cell: (c) => accountsByCustomer.get(c.id)?.length ?? 0, sortValue: (c) => accountsByCustomer.get(c.id)?.length ?? 0, align: "right", hideable: true },
    { id: "registered", header: "Registered", cell: (c) => formatDate(c.registeredAt), sortValue: (c) => c.registeredAt, exportValue: (c) => formatDate(c.registeredAt), hideable: true },
    { id: "status", header: "Status", cell: (c) => <StatusBadge status={CUSTOMER_STATUS[c.status]} />, sortValue: (c) => c.status },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (c) => (
        <RowActions
          label={c.fullName}
          actions={[
            { label: "View profile", icon: Eye, onSelect: () => openView(c.id) },
            { label: "Edit / assign collector", icon: Pencil, onSelect: () => setEditing(c) },
            { label: "Open account", icon: WalletCards, onSelect: () => setAccountFor(c), disabled: c.status === "suspended" },
            { label: "Schedule field visit", icon: CalendarPlus, onSelect: () => setVisitFor(c), disabled: c.status === "suspended" },
            c.status === "suspended"
              ? { label: "Activate", icon: UserCheck, onSelect: () => requestStatus(c, "active"), separated: true }
              : { label: "Suspend", icon: UserMinus, onSelect: () => requestStatus(c, "suspended"), destructive: true, separated: true },
          ]}
        />
      ),
    },
  ]

  const viewing = viewId ? getIndex(data).customersById.get(viewId) : undefined

  return (
    <>
      <PageHeader
        title="Customer Management"
        description="Fictional customer profiles, illustrative KYC checklist, assigned collectors and linked accounts."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <UserPlus aria-hidden="true" /> Register customer
          </Button>
        }
      />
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
        caption="Customers"
        resetKey={`${query}|${area}|${collector}|${status}`}
        filtered={!!(query || area || collector || status)}
        onResetFilters={() => {
          setQuery("")
          setArea("")
          setCollector("")
          setStatus("")
        }}
        exportName="customers"
        onExported={(count) => void run((s) => s.recordExport("customer", "Exported customers CSV", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No customers", description: "Register the first customer." }}
        initialSort={{ id: "ref", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference, phone or email" />
            <SelectFilter label="Area" value={area} onChange={setArea} options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))} allLabel="All areas" />
            <SelectFilter label="Collector" value={collector} onChange={setCollector} options={activeCollectors(data).map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(CUSTOMER_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <CustomerFormDialog
        open={creating || createRequested}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
            clearCreate()
          }
        }}
        onSaved={(c) => openView(c.id)}
      />
      <CustomerFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} customer={editing ?? undefined} />
      <AccountFormDialog open={accountFor !== null} onOpenChange={(open) => !open && setAccountFor(null)} presetCustomerId={accountFor?.id} />
      <AssignmentFormDialog open={visitFor !== null} onOpenChange={(open) => !open && setVisitFor(null)} presetCustomerId={visitFor?.id} />
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing?.fullName ?? "Customer"}
        description={viewing ? `${viewing.id} · ${viewing.area} · registered ${formatDate(viewing.registeredAt)}` : undefined}
        badges={viewing && <StatusBadge status={CUSTOMER_STATUS[viewing.status]} />}
        actions={
          viewing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(viewing)}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              <Button variant="secondary" onClick={() => setAccountFor(viewing)} disabled={viewing.status === "suspended"}>
                <WalletCards aria-hidden="true" /> Open account
              </Button>
              <Button onClick={() => setVisitFor(viewing)} disabled={viewing.status === "suspended"}>
                <CalendarPlus aria-hidden="true" /> Schedule visit
              </Button>
            </>
          )
        }
      >
        {viewing ? <CustomerProfile data={data} customer={viewing} now={now} /> : <RecordNotFound label="Customer" />}
      </DetailSheet>
    </>
  )
}
