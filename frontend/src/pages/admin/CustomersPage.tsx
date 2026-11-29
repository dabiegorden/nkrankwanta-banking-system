import { useMemo, useState } from "react"
import { BookUser, CalendarPlus, CircleCheck, CircleDashed, Eye, FileClock, Pencil, UserCheck, UserMinus, UserPlus, WalletCards } from "lucide-react"

import { AccountFormDialog } from "@/components/admin/AccountFormDialog"
import { AssignmentFormDialog } from "@/components/admin/AssignmentFormDialog"
import { CustomerFormDialog } from "@/components/admin/CustomerFormDialog"
import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useCreateParam, useViewParam } from "@/hooks/use-view-param"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, CUSTOMER_STATUS, LOAN_STATUS, optionsOf, SERVICE_AREAS, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { accountBalance, activeCollectors, collectorName, customerKycProgress, getIndex, loanPosition, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Customer, Transaction } from "@/src/types/banking.types"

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

function txItem(tx: Transaction, data: BankingDataset) {
  return {
    key: tx.id,
    primary: <RecordLink to="/admin/transactions" id={tx.id} mono>{tx.id}</RecordLink>,
    secondary: `${TRANSACTION_TYPE[tx.type]} · ${formatDateTime(tx.createdAt)}${tx.collectorId ? ` · ${collectorName(data, tx.collectorId)}` : ""}`,
    trailing: (
      <span className="flex flex-col items-end gap-1">
        <span className="font-semibold tabular-nums">
          {tx.direction === "debit" ? "−" : ""}
          {formatGhs(tx.amount)}
        </span>
        <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
      </span>
    ),
  }
}

function CustomerProfile({ data, customer, now }: { data: BankingDataset; customer: Customer; now: number }) {
  const index = getIndex(data)
  const accounts = index.accountsByCustomer.get(customer.id) ?? []
  const loans = index.loansByCustomer.get(customer.id) ?? []
  const transactions = (index.txByCustomer.get(customer.id) ?? []).slice().sort((a, b) => b.createdAt - a.createdAt)
  const collections = transactions.filter((t) => t.channel === "field")
  const receipts = transactions.filter((t) => index.receiptByTx.has(t.id))
  const relatedIds = new Set([customer.id, ...accounts.map((a) => a.id), ...loans.map((l) => l.id), ...transactions.map((t) => t.id)])
  const activity = data.auditEvents.filter((e) => relatedIds.has(e.entityId)).sort((a, b) => b.at - a.at)
  const totalBalance = accounts.reduce((sum, a) => sum + accountBalance(data, a.id), 0)
  const pendingValue = transactions.filter((t) => t.status === "pending_verification").reduce((n, t) => n + t.amount, 0)
  const kyc = customerKycProgress(customer)

  return (
    <Tabs defaultValue="overview">
      <ScrollableTabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="accounts">Accounts ({accounts.length})</TabsTrigger>
          <TabsTrigger value="transactions">Transactions ({transactions.length})</TabsTrigger>
          <TabsTrigger value="loans">Loans ({loans.length})</TabsTrigger>
          <TabsTrigger value="collections">Collections ({collections.length})</TabsTrigger>
          <TabsTrigger value="receipts">Receipts ({receipts.length})</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </ScrollableTabsList>

      <TabsContent value="overview" className="mt-4 flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="Approved balance" value={formatGhs(totalBalance)} />
          <MiniStat label="Pending (not in balance)" value={formatGhs(pendingValue)} />
          <MiniStat label="Accounts" value={accounts.length} />
          <MiniStat label="KYC checklist" value={`${kyc.done}/${kyc.total}`} />
        </div>
        <DetailList
          items={[
            { label: "Phone (fictional)", value: customer.phone },
            { label: "Email", value: customer.email ?? "Not provided" },
            { label: "Occupation", value: customer.occupation },
            { label: "Assigned collector", value: <RecordLink to="/admin/collectors" id={customer.assignedCollectorId}>{collectorName(data, customer.assignedCollectorId)}</RecordLink> },
            { label: "Address", value: customer.address, wide: true },
            { label: "Portal access", value: customer.userId ? <RecordLink to="/admin/users" id={customer.userId}>Linked sign-in identity</RecordLink> : "No portal access" },
            { label: "Registered by", value: userName(data, customer.registeredBy) },
          ]}
        />
        <section aria-labelledby="kyc-heading">
          <h3 id="kyc-heading" className="mb-2 text-sm font-semibold">
            KYC checklist <span className="font-normal text-muted-foreground">(illustrative — no real identity verification)</span>
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["idDocumentRecorded", `ID document reference${customer.idDocumentReference ? `: ${customer.idDocumentReference}` : ""}`],
                ["addressConfirmed", "Residential address confirmed"],
                ["photoOnFile", "Photo on file"],
                ["nextOfKinRecorded", "Next of kin recorded"],
              ] as const
            ).map(([key, label]) => (
              <li key={key} className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                {customer.kyc[key] ? <CircleCheck aria-hidden="true" className="size-4 text-success" /> : <CircleDashed aria-hidden="true" className="size-4 text-warning" />}
                <span>{label}</span>
                <span className="sr-only">{customer.kyc[key] ? "(recorded)" : "(outstanding)"}</span>
              </li>
            ))}
          </ul>
        </section>
      </TabsContent>

      <TabsContent value="accounts" className="mt-4">
        <SimpleList
          empty="No accounts yet. Use Open account above."
          items={accounts.map((a) => ({
            key: a.id,
            primary: <RecordLink to="/admin/accounts" id={a.id}>{`${ACCOUNT_TYPE[a.type]} · ${maskAccountNumber(a.accountNumber)}`}</RecordLink>,
            secondary: `${a.nickname} · opened ${formatDate(a.openedAt)}`,
            trailing: (
              <span className="flex flex-col items-end gap-1">
                <span className="font-semibold tabular-nums">{formatGhs(accountBalance(data, a.id))}</span>
                <StatusBadge status={ACCOUNT_STATUS[a.status]} />
              </span>
            ),
          }))}
        />
      </TabsContent>

      <TabsContent value="transactions" className="mt-4">
        <SimpleList empty="No transactions." items={transactions.slice(0, 30).map((t) => txItem(t, data))} />
        {transactions.length > 30 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 30 of {transactions.length}.</p>}
      </TabsContent>

      <TabsContent value="loans" className="mt-4">
        <SimpleList
          empty="No loans."
          items={loans.map((l) => {
            const position = loanPosition(data, l, now)
            return {
              key: l.id,
              primary: <RecordLink to="/admin/loans" id={l.id} mono>{l.id}</RecordLink>,
              secondary: `${l.purpose} · principal ${formatGhs(l.principal)} · outstanding ${formatGhs(position.outstanding)}`,
              trailing: <StatusBadge status={LOAN_STATUS[l.status]} />,
            }
          })}
        />
      </TabsContent>

      <TabsContent value="collections" className="mt-4">
        <SimpleList empty="No field collections." items={collections.slice(0, 30).map((t) => txItem(t, data))} />
      </TabsContent>

      <TabsContent value="receipts" className="mt-4">
        <SimpleList
          empty="No receipts. Receipts are issued only for approved collections, deposits and repayments."
          items={receipts.slice(0, 30).map((t) => {
            const receipt = index.receiptByTx.get(t.id)!
            return {
              key: receipt.id,
              primary: <span className="font-mono text-xs">{receipt.id}</span>,
              secondary: (
                <>
                  For <RecordLink to="/admin/transactions" id={t.id} mono>{t.id}</RecordLink> · issued {formatDateTime(receipt.issuedAt)}
                </>
              ),
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  {t.status === "reversed" && <StatusBadge status={{ label: "Voided by reversal", tone: "neutral" }} />}
                </span>
              ),
            }
          })}
        />
      </TabsContent>

      <TabsContent value="activity" className="mt-4">
        <SimpleList
          empty="No recorded activity."
          items={activity.slice(0, 25).map((e) => ({ key: e.id, primary: <span className="text-sm">{e.description}</span>, secondary: `${e.actorName} · ${formatDateTime(e.at)}` }))}
        />
      </TabsContent>
    </Tabs>
  )
}
