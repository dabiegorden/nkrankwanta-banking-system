import { useMemo, useState } from "react"
import { CirclePause, CirclePlay, Eye, Landmark, Lock, Pencil, Plus, WalletCards } from "lucide-react"

import { AccountFormDialog } from "@/components/admin/AccountFormDialog"
import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { AccountDetails } from "@/components/dashboard/AccountDetails"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, optionsOf } from "@/lib/banking-labels"
import { isLoanSettlement, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { accountBalance, customerName, getIndex } from "@/lib/banking-selectors"
import { formatDate, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AccountStatus, BankAccount } from "@/src/types/banking.types"

type Row = { account: BankAccount; balance: number; pending: number }

export function AccountsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<BankAccount | null>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)

  const all = useMemo<Row[]>(() => {
    const { txByAccount } = getIndex(data)
    return data.accounts.map((account) => ({
      account,
      balance: accountBalance(data, account.id),
      pending: (txByAccount.get(account.id) ?? []).filter((t) => t.status === "pending_verification" && !isLoanSettlement(t)).reduce((n, t) => n + t.amount, 0),
    }))
  }, [data])
  const rows = all.filter(
    (r) =>
      matchesQuery(query, r.account.id, r.account.accountNumber, customerName(data, r.account.customerId), r.account.customerId) &&
      (!type || r.account.type === type) &&
      (!status || r.account.status === status)
  )

  function requestStatus(account: BankAccount, next: AccountStatus) {
    const verb = next === "active" ? "Activate" : next === "suspended" ? "Suspend" : "Mark dormant"
    setStatusRequest({
      title: `${verb} ${maskAccountNumber(account.accountNumber)}?`,
      description: "Status changes never alter the balance or any posted transaction.",
      confirmLabel: verb,
      destructive: next === "suspended",
      run: async (reason) => (await run((s) => s.setAccountStatus(account.id, next, reason), `Account status changed to ${ACCOUNT_STATUS[next].label.toLowerCase()}`)).ok,
    })
  }

  const columns: DataTableColumn<Row>[] = [
    { id: "ref", header: "Account ref", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.account.id}</span>, sortValue: (r) => r.account.id },
    {
      id: "number",
      header: "Account number",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.account.id)} className="rounded font-mono text-sm font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
          {maskAccountNumber(r.account.accountNumber)}
          <span className="sr-only"> — view account</span>
        </button>
      ),
      sortValue: (r) => r.account.accountNumber,
      exportValue: (r) => maskAccountNumber(r.account.accountNumber),
    },
    {
      id: "customer",
      header: "Customer",
      cell: (r) => <RecordLink to="/admin/customers" id={r.account.customerId}>{customerName(data, r.account.customerId)}</RecordLink>,
      sortValue: (r) => customerName(data, r.account.customerId).toLowerCase(),
      exportValue: (r) => customerName(data, r.account.customerId),
    },
    { id: "type", header: "Type", cell: (r) => ACCOUNT_TYPE[r.account.type], sortValue: (r) => r.account.type, exportValue: (r) => ACCOUNT_TYPE[r.account.type] },
    { id: "balance", header: "Approved balance", cell: (r) => <span className="font-semibold">{formatGhs(r.balance)}</span>, sortValue: (r) => r.balance, exportValue: (r) => pesewasToDecimal(r.balance), align: "right" },
    { id: "pending", header: "Pending", cell: (r) => (r.pending ? formatGhs(r.pending) : "—"), sortValue: (r) => r.pending, exportValue: (r) => pesewasToDecimal(r.pending), align: "right", hideable: true },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={ACCOUNT_STATUS[r.account.status]} />, sortValue: (r) => r.account.status },
    { id: "opened", header: "Opened", cell: (r) => formatDate(r.account.openedAt), sortValue: (r) => r.account.openedAt, exportValue: (r) => formatDate(r.account.openedAt), hideable: true },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.account.accountNumber}
          actions={[
            { label: "View details", icon: Eye, onSelect: () => openView(r.account.id) },
            { label: "Rename account", icon: Pencil, onSelect: () => setEditing(r.account) },
            ...(r.account.status !== "active" ? [{ label: "Activate", icon: CirclePlay, onSelect: () => requestStatus(r.account, "active"), separated: true }] : []),
            ...(r.account.status === "active" ? [{ label: "Mark dormant", icon: CirclePause, onSelect: () => requestStatus(r.account, "dormant"), separated: true }] : []),
            ...(r.account.status !== "suspended" ? [{ label: "Suspend", icon: Lock, onSelect: () => requestStatus(r.account, "suspended"), destructive: true }] : []),
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.account.id === viewId)
  const totalBalance = all.reduce((n, r) => n + r.balance, 0)

  return (
    <>
      <PageHeader
        title="Bank Account Management"
        description="Customer accounts and their balances. Balances are calculated from opening balances plus approved postings only; they can never be typed in or edited."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> Open account
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={WalletCards} label="Accounts" value={all.length} hint={(["savings", "current", "susu"] as const).map((t) => `${all.filter((r) => r.account.type === t).length} ${ACCOUNT_TYPE[t].toLowerCase()}`).join(" · ")} />
        <StatCard icon={CirclePlay} accent="success" label="Active" value={all.filter((r) => r.account.status === "active").length} />
        <StatCard icon={Landmark} accent="violet" label="Total approved balances" value={formatGhs(totalBalance)} hint="Demo ledger, not a system of record" />
        <StatCard icon={CirclePause} accent="warning" label="Dormant or suspended" value={all.filter((r) => r.account.status !== "active").length} />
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
        exportName="accounts"
        onExported={(count) => void run((s) => s.recordExport("account", "Exported accounts CSV (masked account numbers)", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No accounts", description: "Open an account for a registered customer." }}
        initialSort={{ id: "ref", desc: false }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Account number, reference or customer" />
            <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(ACCOUNT_TYPE)} allLabel="All types" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(ACCOUNT_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <AccountFormDialog open={creating} onOpenChange={(open) => !open && setCreating(false)} onSaved={(a) => openView(a.id)} />
      <AccountFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} account={editing ?? undefined} />
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? `${ACCOUNT_TYPE[viewing.account.type]} account ${maskAccountNumber(viewing.account.accountNumber)}` : "Account"}
        description={viewing ? `${viewing.account.id} · ${customerName(data, viewing.account.customerId)}` : undefined}
        badges={viewing && <StatusBadge status={ACCOUNT_STATUS[viewing.account.status]} />}
        actions={
          viewing && (
            <Button variant="secondary" onClick={() => setEditing(viewing.account)}>
              <Pencil aria-hidden="true" /> Rename
            </Button>
          )
        }
      >
        {viewing ? <AccountDetails data={data} account={viewing.account} /> : <RecordNotFound label="Account" />}
      </DetailSheet>
    </>
  )
}
