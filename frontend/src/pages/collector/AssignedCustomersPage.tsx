import { useState } from "react"
import { CirclePlus, MapPinned, ShieldCheck, Users } from "lucide-react"
import { Link } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { buttonVariants } from "@/components/ui/button"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, CUSTOMER_STATUS, LOAN_STATUS, optionsOf, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber, monthlyInstalment } from "@/lib/banking-rules"
import { assignmentStatus, collectorCustomerIds, customerKycProgress, getIndex } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Customer } from "@/src/types/banking.types"

const OPEN = ["assigned", "in_progress", "overdue"]

/** Summary figures for one customer row, computed only from the collector's own records. */
function customerRow(data: BankingDataset, customer: Customer, now: number) {
  const index = getIndex(data)
  const accounts = index.accountsByCustomer.get(customer.id) ?? []
  const own = (index.txByCustomer.get(customer.id) ?? []).filter((t) => t.type !== "reversal")
  const lastCollection = own.reduce<number | null>((max, t) => Math.max(max ?? 0, t.collectedAt ?? t.createdAt), null)
  const active = data.assignments.filter((a) => a.customerId === customer.id && OPEN.includes(assignmentStatus(a, now))).sort((a, b) => a.scheduledFor - b.scheduledFor)[0]
  return { customer, accounts, lastCollection, active }
}

type Row = ReturnType<typeof customerRow>

export function AssignedCustomersPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [area, setArea] = useState("")
  const [status, setStatus] = useState("")
  const collectorId = collectorIdFor(data, userId) ?? ""
  const scope = collectorCustomerIds(data, collectorId)

  const all = data.customers.filter((c) => scope.has(c.id)).map((c) => customerRow(data, c, now))
  const rows = all.filter(
    (r) => matchesQuery(query, r.customer.id, r.customer.fullName, r.customer.area, ...r.accounts.map((a) => a.accountNumber)) && (!area || r.customer.area === area) && (!status || r.customer.status === status)
  )
  const areas = [...new Set(all.map((r) => r.customer.area))].sort().map((a) => ({ value: a, label: a }))

  const columns: DataTableColumn<Row>[] = [
    {
      id: "name",
      header: "Customer",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.customer.id)} className="flex flex-col rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="font-medium hover:text-primary">{r.customer.fullName}</span>
          <span className="font-mono text-xs text-muted-foreground">{r.customer.id}</span>
        </button>
      ),
      sortValue: (r) => r.customer.fullName.toLowerCase(),
      exportValue: (r) => r.customer.fullName,
    },
    { id: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs">{r.customer.id}</span>, sortValue: (r) => r.customer.id, hideable: true, defaultHidden: true },
    { id: "area", header: "Area", cell: (r) => r.customer.area, sortValue: (r) => r.customer.area },
    { id: "accounts", header: "Accounts", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.accounts.map((a) => maskAccountNumber(a.accountNumber)).join(", ") || "—"}</span>, exportValue: (r) => r.accounts.map((a) => maskAccountNumber(a.accountNumber)).join(" ") },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={CUSTOMER_STATUS[r.customer.status]} />, sortValue: (r) => r.customer.status, exportValue: (r) => CUSTOMER_STATUS[r.customer.status].label },
    { id: "last", header: "Last collection", cell: (r) => <span className="tabular-nums text-subtle-foreground">{r.lastCollection ? formatDate(r.lastCollection) : "—"}</span>, sortValue: (r) => r.lastCollection ?? 0, exportValue: (r) => (r.lastCollection ? formatDate(r.lastCollection) : "") },
    {
      id: "visit",
      header: "Active assignment",
      cell: (r) => (r.active ? <RecordLink to="/collector/assignments" id={r.active.id} mono>{`${r.active.id} · ${ASSIGNMENT_STATUS[assignmentStatus(r.active, now)].label}`}</RecordLink> : <span className="text-muted-foreground">None</span>),
      sortValue: (r) => r.active?.scheduledFor ?? Number.MAX_SAFE_INTEGER,
      exportValue: (r) => r.active?.id ?? "",
    },
    { id: "expected", header: "Expected collection", cell: (r) => (r.active?.expectedAmount ? formatGhs(r.active.expectedAmount) : "—"), sortValue: (r) => r.active?.expectedAmount ?? 0, align: "right" },
  ]

  const viewing = viewId && scope.has(viewId) ? data.customers.find((c) => c.id === viewId) : undefined

  return (
    <>
      <PageHeader title="Assigned Customers" description="Customers assigned to you or named in one of your open field assignments. You see only the details needed for field duties: no balances, identity documents or unrelated loan details." />
      <StatGrid className="grid-cols-2 xl:grid-cols-3">
        <StatCard icon={Users} label="Customers in your workload" value={all.length} />
        <StatCard icon={MapPinned} accent="violet" label="With an open visit" value={all.filter((r) => r.active).length} />
        <StatCard icon={ShieldCheck} accent="info" label="KYC pending" value={all.filter((r) => r.customer.status === "pending_kyc").length} hint="Follow-ups may be scheduled" className="col-span-2 xl:col-span-1" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.customer.id}
        caption="Customers assigned to you"
        resetKey={`${query}|${area}|${status}`}
        filtered={!!(query || area || status)}
        onResetFilters={() => {
          setQuery("")
          setArea("")
          setStatus("")
        }}
        empty={{ title: "No customers assigned", description: "Customers appear here once an administrator assigns them to you." }}
        initialSort={{ id: "name", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Name, reference or account" />
            <SelectFilter label="Area" value={area} onChange={setArea} options={areas} allLabel="All areas" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(CUSTOMER_STATUS)} allLabel="Any status" />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? viewing.fullName : "Customer"}
        description={viewing ? `${viewing.id} · ${viewing.area}` : undefined}
        badges={viewing && <StatusBadge status={CUSTOMER_STATUS[viewing.status]} />}
        actions={
          viewing &&
          viewing.status !== "suspended" && (
            <>
              <Link to={`/collector/collections/new?customer=${viewing.id}`} className={buttonVariants({ size: "sm" })}>
                <CirclePlus aria-hidden="true" /> Start collection
              </Link>
              <Link to={`/collector/visits?customer=${viewing.id}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                <MapPinned aria-hidden="true" /> Record visit
              </Link>
            </>
          )
        }
      >
        {viewing ? <CollectorCustomerDetail data={data} customer={viewing} now={now} /> : <RecordNotFound label="Customer in your workload" />}
      </DetailSheet>
    </>
  )
}

/** The collector's restricted view of a customer: contact for field work, accounts without balances, open loans and their own history. */
function CollectorCustomerDetail({ data, customer, now }: { data: BankingDataset; customer: Customer; now: number }) {
  const index = getIndex(data)
  const accounts = index.accountsByCustomer.get(customer.id) ?? []
  const loans = (index.loansByCustomer.get(customer.id) ?? []).filter((l) => l.status === "disbursed" || l.status === "active" || l.status === "overdue")
  const collections = (index.txByCustomer.get(customer.id) ?? []).filter((t) => t.type !== "reversal").sort((a, b) => b.createdAt - a.createdAt)
  const visits = data.assignments.filter((a) => a.customerId === customer.id).sort((a, b) => b.scheduledFor - a.scheduledFor)
  const kyc = customerKycProgress(customer)

  return (
    <Tabs defaultValue="overview">
      <ScrollableTabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="accounts">Accounts ({accounts.length})</TabsTrigger>
        <TabsTrigger value="visits">Field visits ({visits.length})</TabsTrigger>
        <TabsTrigger value="collections">My collections ({collections.length})</TabsTrigger>
      </ScrollableTabsList>
      <TabsContent value="overview" className="mt-4 flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <MiniStat label="Open visits" value={visits.filter((a) => OPEN.includes(assignmentStatus(a, now))).length} />
          <MiniStat label="Collections by you" value={collections.length} />
          <MiniStat label="KYC checklist" value={kyc.done === kyc.total ? "Complete" : `${kyc.done}/${kyc.total} recorded`} />
        </div>
        <DetailList
          items={[
            { label: "Customer reference", value: customer.id },
            { label: "Phone (fictional)", value: customer.phone || "—" },
            { label: "Area", value: customer.area },
            { label: "Occupation", value: customer.occupation },
            { label: "Address (fictional)", value: customer.address || "—", wide: true },
          ]}
        />
        <DemoNotice title="Restricted field view">Balances, identity document references and loan appraisal details are not shown to collectors. KYC verification, account changes and customer status are handled by authorized staff.</DemoNotice>
      </TabsContent>
      <TabsContent value="accounts" className="mt-4 flex flex-col gap-4">
        <SimpleList
          empty="No accounts."
          items={accounts.map((a) => ({
            key: a.id,
            primary: <span className="font-mono text-sm">{maskAccountNumber(a.accountNumber)}</span>,
            secondary: `${ACCOUNT_TYPE[a.type]} · ${a.nickname}`,
            trailing: <StatusBadge status={ACCOUNT_STATUS[a.status]} />,
          }))}
        />
        {loans.length > 0 && (
          <section>
            <h3 className="mb-2 text-sm font-semibold">Loans accepting field repayments</h3>
            <SimpleList
              empty="None."
              items={loans.map((l) => ({
                key: l.id,
                primary: <span className="font-mono text-sm">{l.id}</span>,
                secondary: `Demo instalment ${formatGhs(monthlyInstalment(l))}`,
                trailing: <StatusBadge status={LOAN_STATUS[l.status]} />,
              }))}
            />
          </section>
        )}
      </TabsContent>
      <TabsContent value="visits" className="mt-4">
        <SimpleList
          empty="No field visits assigned to you for this customer."
          items={visits.map((a) => ({
            key: a.id,
            primary: <RecordLink to="/collector/assignments" id={a.id} mono>{a.id}</RecordLink>,
            secondary: `${ASSIGNMENT_PURPOSE[a.purpose]} · ${formatDateTime(a.scheduledFor)}`,
            trailing: <StatusBadge status={ASSIGNMENT_STATUS[assignmentStatus(a, now)]} />,
          }))}
        />
      </TabsContent>
      <TabsContent value="collections" className="mt-4">
        <SimpleList
          empty="You have not recorded collections for this customer."
          items={collections.slice(0, 30).map((t) => ({
            key: t.id,
            primary: <RecordLink to="/collector/transactions" id={t.id} mono>{t.id}</RecordLink>,
            secondary: `${TRANSACTION_TYPE[t.type]} · ${formatDateTime(t.collectedAt ?? t.createdAt)}`,
            trailing: (
              <span className="flex flex-col items-end gap-1">
                <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                <StatusBadge status={TRANSACTION_STATUS[t.status]} className="h-5" />
              </span>
            ),
          }))}
        />
      </TabsContent>
    </Tabs>
  )
}
