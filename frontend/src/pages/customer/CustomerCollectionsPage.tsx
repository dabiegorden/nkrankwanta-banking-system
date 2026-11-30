import { useMemo, useState } from "react"
import { BadgeCheck, Coins, Hourglass, XCircle } from "lucide-react"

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
import { affectsBalance, DAY_MS, pesewasToDecimal } from "@/lib/banking-rules"
import { collectorName, getIndex } from "@/lib/banking-selectors"
import { correctionFor } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Transaction } from "@/src/types/banking.types"

/**
 * Field collections recorded for the signed-in customer. Only collections a
 * collector has synchronized appear; records still in a collector's offline
 * queue exist only on that collector's device and are never shown here.
 */
export function CustomerCollectionsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const index = getIndex(data)
  const all = useMemo(() => data.transactions.filter((t) => t.channel === "field" && t.type !== "reversal"), [data.transactions])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = all.filter(
    (t) =>
      matchesQuery(query, t.id, t.correctionOf, collectorName(data, t.collectorId)) &&
      (!status || t.status === status) &&
      (Number.isNaN(fromTs) || transactionDate(t) >= fromTs) &&
      (Number.isNaN(toTs) || transactionDate(t) < toTs + DAY_MS)
  )
  const approved = all.filter((t) => affectsBalance(t.status))
  const pending = all.filter((t) => t.status === "pending_verification")

  const columns: DataTableColumn<Transaction>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (t) => {
        const correction = correctionFor(data, t.id)
        return (
          <button type="button" onClick={() => openView(t.id)} className="flex flex-col rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="font-mono text-xs font-medium text-primary hover:underline">{t.id}</span>
            {t.correctionOf && <span className="text-[0.7rem] text-violet-soft">corrects {t.correctionOf}</span>}
            {correction && <span className="text-[0.7rem] text-violet-soft">corrected by {correction.id}</span>}
          </button>
        )
      },
      sortValue: (t) => t.id,
      exportValue: (t) => t.id,
    },
    { id: "date", header: "Collection date", cell: (t) => <span className="tabular-nums text-subtle-foreground">{formatDate(transactionDate(t))}</span>, sortValue: (t) => transactionDate(t), exportValue: (t) => formatDateTime(transactionDate(t)) },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type], hideable: true },
    { id: "amount", header: "Amount", cell: (t) => <span className="font-semibold">{formatGhs(t.amount)}</span>, sortValue: (t) => t.amount, exportValue: (t) => pesewasToDecimal(t.amount), align: "right" },
    { id: "account", header: "Account", cell: (t) => <span className="font-mono text-xs text-subtle-foreground">{t.loanId ?? maskedAccount(data, t.accountId)}</span>, exportValue: (t) => t.loanId ?? maskedAccount(data, t.accountId) },
    { id: "collector", header: "Collector", cell: (t) => collectorName(data, t.collectorId), sortValue: (t) => collectorName(data, t.collectorId).toLowerCase(), exportValue: (t) => collectorName(data, t.collectorId), hideable: true },
    {
      id: "status",
      header: "Verification",
      cell: (t) => <StatusBadge status={t.status === "pending_verification" ? { label: "Awaiting approval", tone: "info" } : TRANSACTION_STATUS[t.status]} />,
      sortValue: (t) => t.status,
      exportValue: (t) => TRANSACTION_STATUS[t.status].label,
    },
    { id: "receipt", header: "Receipt", cell: (t) => (index.receiptByTx.has(t.id) ? <span className="font-mono text-xs text-success">{index.receiptByTx.get(t.id)!.id}</span> : <span className="text-xs text-muted-foreground">—</span>), exportValue: (t) => index.receiptByTx.get(t.id)?.id ?? "", hideable: true },
  ]

  return (
    <>
      <PageHeader title="Collection History" description="Money collected from you in the field. A collection awaiting approval is acknowledged only; it becomes part of your balance and receives a receipt only after independent approval." />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @5xl:grid-cols-4">
          <StatCard icon={Coins} label="Collections" value={all.length} />
          <StatCard icon={BadgeCheck} accent="success" label="Approved" value={approved.length} hint={`${formatGhs(approved.reduce((n, t) => n + t.amount, 0))} · ${approved.filter((t) => t.status === "reversed").length} later reversed`} />
          <StatCard icon={Hourglass} accent="info" label="Awaiting approval" value={pending.length} hint={`${formatGhs(pending.reduce((n, t) => n + t.amount, 0))} · not in your balance`} />
          <StatCard icon={XCircle} accent="warning" label="Not approved" value={all.filter((t) => t.status === "rejected").length} hint="No balance effect" />
        </div>
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(t) => t.id}
        caption="Your collection history"
        resetKey={`${query}|${status}|${from}|${to}`}
        filtered={!!(query || status || from || to)}
        onResetFilters={() => {
          setQuery("")
          setStatus("")
          setFrom("")
          setTo("")
        }}
        exportName="my-collections"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported own collection history CSV", n), "Export complete", { toastError: false })}
        empty={{ title: "No collections yet", description: "Collections recorded by your collector appear here once they are submitted." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference or collector" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="Any status" />
            <DateFilter label="Collected from" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <TransactionDetailSheet txId={viewId} onClose={closeView} />
    </>
  )
}
