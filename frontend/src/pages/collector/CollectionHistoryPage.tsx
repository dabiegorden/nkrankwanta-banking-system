import { useState } from "react"
import { BadgeCheck, Coins, Hourglass, ListOrdered, XCircle } from "lucide-react"

import { CollectionDetailSheet } from "@/components/collector/CollectionDetailSheet"
import { collectorIdFor } from "@/components/collector/collector-portal"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { COLLECTION_METHOD, optionsOf, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { collectionDay, collectorCollections, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { COLLECTOR_TRANSACTION_TYPES } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Transaction } from "@/src/types/banking.types"

export function CollectionHistoryPage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const index = getIndex(data)
  const all = collectorCollections(data, collectorIdFor(data, userId) ?? "", userId)
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = all.filter(
    (t) =>
      matchesQuery(query, t.id, customerName(data, t.customerId), t.correctionOf) &&
      (!type || t.type === type) &&
      (!status || t.status === status) &&
      (Number.isNaN(fromTs) || collectionDay(t) >= fromTs) &&
      (Number.isNaN(toTs) || collectionDay(t) < toTs + DAY_MS)
  )
  const account = (t: Transaction) => maskAccountNumber(index.accountsById.get(t.accountId)?.accountNumber ?? "")

  const columns: DataTableColumn<Transaction>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (t) => (
        <button type="button" onClick={() => openView(t.id)} className="flex flex-col rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="font-mono text-xs font-medium text-primary hover:underline">{t.id}</span>
          {t.correctionOf && <span className="text-[0.7rem] text-violet-soft">corrects {t.correctionOf}</span>}
        </button>
      ),
      sortValue: (t) => t.id,
    },
    { id: "customer", header: "Customer", cell: (t) => customerName(data, t.customerId), sortValue: (t) => customerName(data, t.customerId).toLowerCase(), exportValue: (t) => customerName(data, t.customerId) },
    { id: "account", header: "Account", cell: (t) => <span className="font-mono text-xs text-subtle-foreground">{t.loanId ?? account(t)}</span>, sortValue: (t) => t.loanId ?? t.accountId, exportValue: (t) => (t.loanId ? `${t.loanId} ${account(t)}` : account(t)), hideable: true },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type] },
    { id: "method", header: "Method", cell: (t) => (t.collectionMethod ? COLLECTION_METHOD[t.collectionMethod] : "—"), exportValue: (t) => (t.collectionMethod ? COLLECTION_METHOD[t.collectionMethod] : ""), hideable: true, defaultHidden: true },
    { id: "amount", header: "Amount", cell: (t) => <span className="font-semibold">{formatGhs(t.amount)}</span>, sortValue: (t) => t.amount, exportValue: (t) => pesewasToDecimal(t.amount), align: "right" },
    { id: "date", header: "Collection date", cell: (t) => <span className="tabular-nums text-subtle-foreground">{formatDate(t.collectedAt ?? t.createdAt)}</span>, sortValue: (t) => t.collectedAt ?? t.createdAt, exportValue: (t) => formatDateTime(t.collectedAt ?? t.createdAt) },
    { id: "status", header: "Verification", cell: (t) => <StatusBadge status={TRANSACTION_STATUS[t.status]} />, sortValue: (t) => t.status, exportValue: (t) => TRANSACTION_STATUS[t.status].label },
    { id: "officer", header: "Reviewing officer", cell: (t) => <span className="text-subtle-foreground">{userName(data, t.reviewedBy)}</span>, sortValue: (t) => userName(data, t.reviewedBy).toLowerCase(), exportValue: (t) => (t.reviewedBy ? userName(data, t.reviewedBy) : ""), hideable: true },
    {
      id: "documents",
      header: "Documents",
      cell: (t) => (
        <button type="button" onClick={() => openView(t.id)} className="rounded text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open ${t.id} details and documents`}>
          {index.receiptByTx.has(t.id) ? "Receipt & acknowledgment" : "Acknowledgment"}
        </button>
      ),
    },
  ]

  const approved = all.filter((t) => affectsBalance(t.status))
  return (
    <>
      <PageHeader title="Collection History" description="Every collection you submitted. Approved records are final and cannot be edited or deleted; rejected ones can be corrected only through a linked resubmission when the reviewer asks for one." />
      {/* Container query: the content area narrows when the sidebar is open, so columns follow its width. */}
      <div className="@container">
        <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-3 @7xl:grid-cols-5">
          <StatCard icon={ListOrdered} label="Total submitted" value={all.length} />
          <StatCard icon={BadgeCheck} accent="success" label="Approved" value={approved.filter((t) => t.status === "approved").length} hint={`${approved.filter((t) => t.status === "reversed").length} later reversed`} />
          <StatCard icon={Hourglass} accent="info" label="Pending" value={all.filter((t) => t.status === "pending_verification").length} />
          <StatCard icon={XCircle} accent="warning" label="Rejected" value={all.filter((t) => t.status === "rejected").length} />
          <StatCard icon={Coins} accent="violet" label="Total approved value" value={formatGhs(approved.reduce((n, t) => n + t.amount, 0))} hint="Including later-reversed entries" className="col-span-2 @3xl:col-span-1" />
        </div>
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(t) => t.id}
        caption="Your collection history"
        resetKey={`${query}|${type}|${status}|${from}|${to}`}
        filtered={!!(query || type || status || from || to)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setStatus("")
          setFrom("")
          setTo("")
        }}
        exportName="my-collections"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported own collection history CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No collections yet", description: "Collections you submit appear here with their verification status." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference or customer" />
            <SelectFilter label="Type" value={type} onChange={setType} options={COLLECTOR_TRANSACTION_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE[t] }))} allLabel="All types" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="Any status" />
            <DateFilter label="Collected from" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <CollectionDetailSheet txId={viewId} onClose={closeView} />
    </>
  )
}
