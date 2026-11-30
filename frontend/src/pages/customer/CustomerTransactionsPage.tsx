import { useState } from "react"
import { ArrowLeftRight, BadgeCheck, Hourglass, XCircle } from "lucide-react"

import { maskedAccount, transactionDate } from "@/components/customer/customer-portal"
import { TransactionDetailSheet } from "@/components/customer/TransactionDetailSheet"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, pesewasToDecimal, signedAmount } from "@/lib/banking-rules"
import { getIndex } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Transaction } from "@/src/types/banking.types"

export function CustomerTransactionsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const index = getIndex(data)
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  // Already only this customer's records.
  const all = data.transactions
  const rows = all.filter(
    (t) =>
      matchesQuery(query, t.id, t.correctionOf, t.reversalOf, index.receiptByTx.get(t.id)?.id) &&
      (!type || t.type === type) &&
      (!status || t.status === status) &&
      (Number.isNaN(fromTs) || transactionDate(t) >= fromTs) &&
      (Number.isNaN(toTs) || transactionDate(t) < toTs + DAY_MS)
  )
  const types = [...new Set(all.map((t) => t.type))].map((value) => ({ value, label: TRANSACTION_TYPE[value] }))

  const columns: DataTableColumn<Transaction>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (t) => (
        <button type="button" onClick={() => openView(t.id)} className="flex flex-col rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="font-mono text-xs font-medium text-primary hover:underline">{t.id}</span>
          {t.correctionOf && <span className="text-[0.7rem] text-violet-soft">corrects {t.correctionOf}</span>}
          {t.reversalOf && <span className="text-[0.7rem] text-subtle-foreground">reverses {t.reversalOf}</span>}
        </button>
      ),
      sortValue: (t) => t.id,
    },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type] },
    { id: "account", header: "Account", cell: (t) => <span className="font-mono text-xs text-subtle-foreground">{maskedAccount(data, t.accountId)}</span>, exportValue: (t) => maskedAccount(data, t.accountId) },
    {
      id: "amount",
      header: "Amount",
      cell: (t) => (
        <span className="font-semibold">
          {t.direction === "debit" ? "−" : ""}
          {formatGhs(t.amount)}
        </span>
      ),
      sortValue: (t) => signedAmount(t),
      exportValue: (t) => pesewasToDecimal(signedAmount(t)),
      align: "right",
    },
    { id: "date", header: "Date", cell: (t) => <span className="tabular-nums text-subtle-foreground">{formatDate(transactionDate(t))}</span>, sortValue: (t) => transactionDate(t), exportValue: (t) => formatDateTime(transactionDate(t)) },
    { id: "status", header: "Verification", cell: (t) => <StatusBadge status={TRANSACTION_STATUS[t.status]} />, sortValue: (t) => t.status, exportValue: (t) => TRANSACTION_STATUS[t.status].label },
    {
      id: "receipt",
      header: "Receipt",
      cell: (t) => {
        const receipt = index.receiptByTx.get(t.id)
        return receipt ? <span className="font-mono text-xs text-success">{receipt.id}</span> : <span className="text-xs text-muted-foreground">{t.status === "pending_verification" ? "After approval" : "—"}</span>
      },
      exportValue: (t) => index.receiptByTx.get(t.id)?.id ?? "",
      hideable: true,
    },
  ]

  return (
    <>
      <PageHeader title="Transaction History" description="Every transaction on your accounts and loans. Records cannot be edited or deleted; corrections and reversals are separate, linked entries." />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @5xl:grid-cols-4">
        <StatCard icon={ArrowLeftRight} label="Transactions" value={all.length} />
        <StatCard icon={BadgeCheck} accent="success" label="Approved" value={all.filter((t) => t.status === "approved").length} hint={`${all.filter((t) => t.status === "reversed").length} later reversed`} />
        <StatCard icon={Hourglass} accent="info" label="Pending verification" value={all.filter((t) => t.status === "pending_verification").length} hint="Not in your approved balance" />
        <StatCard icon={XCircle} accent="warning" label="Not approved" value={all.filter((t) => t.status === "rejected").length} hint="No balance effect" />
        </div>
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(t) => t.id}
        caption="Your transaction history"
        resetKey={`${query}|${type}|${status}|${from}|${to}`}
        filtered={!!(query || type || status || from || to)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setStatus("")
          setFrom("")
          setTo("")
        }}
        exportName="my-transactions"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported own transaction history CSV", n), "Export complete", { toastError: false })}
        empty={{ title: "No transactions yet", description: "Transactions on your accounts appear here with their verification status." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Transaction or receipt reference" />
            <SelectFilter label="Type" value={type} onChange={setType} options={types} allLabel="All types" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="Any status" />
            <DateFilter label="From" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <TransactionDetailSheet txId={viewId} onClose={closeView} />
    </>
  )
}
