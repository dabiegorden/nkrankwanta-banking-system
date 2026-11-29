import { useMemo, useState } from "react"
import { CirclePause, CirclePlay, Landmark, WalletCards } from "lucide-react"

import { AccountDetails } from "@/components/dashboard/AccountDetails"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, optionsOf } from "@/lib/banking-labels"
import { isLoanSettlement, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { accountBalance, customerName, getIndex } from "@/lib/banking-selectors"
import { formatDate, formatGhs, formatRelative } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankAccount } from "@/src/types/banking.types"

type Row = { account: BankAccount; balance: number; pending: number; lastActivity: number | null }

export function CustomerAccountsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")

  const all = useMemo<Row[]>(() => {
    const { txByAccount } = getIndex(data)
    return data.accounts.map((account) => {
      const movements = (txByAccount.get(account.id) ?? []).filter((t) => !isLoanSettlement(t))
      return {
        account,
        balance: accountBalance(data, account.id),
        pending: movements.filter((t) => t.status === "pending_verification").reduce((n, t) => n + (t.direction === "credit" ? t.amount : -t.amount), 0),
        lastActivity: movements.reduce<number | null>((latest, t) => (latest === null || t.createdAt > latest ? t.createdAt : latest), null),
      }
    })
  }, [data])
  const rows = all.filter(
    (r) => matchesQuery(query, r.account.id, r.account.accountNumber, customerName(data, r.account.customerId), r.account.customerId) && (!type || r.account.type === type) && (!status || r.account.status === status)
  )

  const columns: DataTableColumn<Row>[] = [
    {
      id: "number",
      header: "Account",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.account.id)} className="rounded font-mono text-sm font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
          {maskAccountNumber(r.account.accountNumber)}
          <span className="sr-only"> — view account</span>
        </button>
      ),
      sortValue: (r) => r.account.accountNumber,
      exportValue: (r) => maskAccountNumber(r.account.accountNumber),
    },
    { id: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.account.id}</span>, sortValue: (r) => r.account.id, hideable: true },
    { id: "customer", header: "Customer", cell: (r) => <RecordLink to="/officer/customers" id={r.account.customerId}>{customerName(data, r.account.customerId)}</RecordLink>, sortValue: (r) => customerName(data, r.account.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.account.customerId) },
    { id: "type", header: "Type", cell: (r) => ACCOUNT_TYPE[r.account.type], sortValue: (r) => r.account.type, exportValue: (r) => ACCOUNT_TYPE[r.account.type] },
    { id: "balance", header: "Approved balance", cell: (r) => <span className="font-semibold">{formatGhs(r.balance)}</span>, sortValue: (r) => r.balance, exportValue: (r) => pesewasToDecimal(r.balance), align: "right" },
    { id: "pending", header: "Pending (net)", cell: (r) => (r.pending ? formatGhs(r.pending) : "—"), sortValue: (r) => r.pending, exportValue: (r) => pesewasToDecimal(r.pending), align: "right", hideable: true },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={ACCOUNT_STATUS[r.account.status]} />, sortValue: (r) => r.account.status, exportValue: (r) => ACCOUNT_STATUS[r.account.status].label },
    { id: "opened", header: "Opened", cell: (r) => formatDate(r.account.openedAt), sortValue: (r) => r.account.openedAt, exportValue: (r) => formatDate(r.account.openedAt), hideable: true },
    {
      id: "activity",
      header: "Last activity",
      cell: (r) => <span className="text-subtle-foreground">{r.lastActivity ? formatRelative(r.lastActivity, now) : "No activity"}</span>,
      sortValue: (r) => r.lastActivity ?? 0,
      exportValue: (r) => (r.lastActivity ? formatDate(r.lastActivity) : ""),
      hideable: true,
    },
  ]

  const viewing = all.find((r) => r.account.id === viewId)

  return (
    <>
      <PageHeader
        title="Customer Accounts"
        description="Monitor account balances and movements. Balances are derived from opening balances and approved postings only; officers cannot edit balances, open accounts or change account status."
      />
      <StatGrid>
        <StatCard icon={WalletCards} label="Accounts" value={all.length} hint={(["savings", "current", "susu"] as const).map((t) => `${all.filter((r) => r.account.type === t).length} ${ACCOUNT_TYPE[t].toLowerCase()}`).join(" · ")} />
        <StatCard icon={CirclePlay} accent="success" label="Active" value={all.filter((r) => r.account.status === "active").length} />
        <StatCard icon={Landmark} accent="violet" label="Total approved balances" value={formatGhs(all.reduce((n, r) => n + r.balance, 0))} hint="Demo ledger, not a system of record" />
        <StatCard icon={CirclePause} accent="warning" label="Pending movements" value={formatGhs(all.reduce((n, r) => n + r.pending, 0))} hint="Net, excluded from balances" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.account.id}
        caption="Customer accounts"
        resetKey={`${query}|${type}|${status}`}
        filtered={!!(query || type || status)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setStatus("")
        }}
        exportName="account-summaries"
        onExported={(n) => void run((s) => s.recordExport("account", "Exported account summaries CSV (masked account numbers)", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No accounts", description: "Accounts are opened by administrators." }}
        initialSort={{ id: "balance", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Account number, reference or customer" />
            <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(ACCOUNT_TYPE)} allLabel="All types" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(ACCOUNT_STATUS)} allLabel="All statuses" />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? `${ACCOUNT_TYPE[viewing.account.type]} account ${maskAccountNumber(viewing.account.accountNumber)}` : "Account"}
        description={viewing ? `${viewing.account.id} · ${customerName(data, viewing.account.customerId)}` : undefined}
        badges={viewing && <StatusBadge status={ACCOUNT_STATUS[viewing.account.status]} />}
      >
        {viewing ? <AccountDetails data={data} account={viewing.account} /> : <RecordNotFound label="Account" />}
      </DetailSheet>
    </>
  )
}
