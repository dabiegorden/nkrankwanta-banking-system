import { useMemo, useState } from "react"
import { ArrowLeftRight, BadgeCheck, Clock3, Undo2 } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { TransactionReviewSheet } from "@/components/officer/TransactionReviewSheet"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { optionsOf, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Transaction } from "@/src/types/banking.types"

type View = "all" | "reversals"

export function TransactionHistoryPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("all")
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")

  const index = getIndex(data)
  const reversals = useMemo(() => data.transactions.filter((t) => t.type === "reversal"), [data.transactions])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = (view === "reversals" ? reversals : data.transactions).filter(
    (t) =>
      matchesQuery(query, t.id, customerName(data, t.customerId), t.customerId, t.reversalOf) &&
      (!type || t.type === type) &&
      (!status || t.status === status) &&
      (!collector || t.collectorId === collector) &&
      (Number.isNaN(fromTs) || t.createdAt >= fromTs) &&
      (Number.isNaN(toTs) || t.createdAt < toTs + DAY_MS)
  )

  const columns: DataTableColumn<Transaction>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (t) => (
        <button type="button" onClick={() => openView(t.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {t.id}
        </button>
      ),
      sortValue: (t) => t.id,
    },
    ...(view === "reversals"
      ? [
          {
            id: "original",
            header: "Reverses",
            cell: (t: Transaction) => <RecordLink to="/officer/transactions" id={t.reversalOf} mono>{t.reversalOf}</RecordLink>,
            sortValue: (t: Transaction) => t.reversalOf ?? "",
          },
        ]
      : []),
    { id: "time", header: "Date & time", cell: (t) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(t.createdAt)}</span>, sortValue: (t) => t.createdAt, exportValue: (t) => formatDateTime(t.createdAt) },
    { id: "customer", header: "Customer", cell: (t) => <RecordLink to="/officer/customers" id={t.customerId}>{customerName(data, t.customerId)}</RecordLink>, sortValue: (t) => customerName(data, t.customerId).toLowerCase(), exportValue: (t) => customerName(data, t.customerId) },
    {
      id: "account",
      header: "Account",
      cell: (t) => <RecordLink to="/officer/accounts" id={t.accountId} mono>{maskAccountNumber(index.accountsById.get(t.accountId)?.accountNumber ?? "")}</RecordLink>,
      sortValue: (t) => t.accountId,
      exportValue: (t) => maskAccountNumber(index.accountsById.get(t.accountId)?.accountNumber ?? ""),
      hideable: true,
    },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type] },
    {
      id: "amount",
      header: "Amount",
      cell: (t) => (
        <span className="font-semibold">
          {t.direction === "debit" ? "−" : ""}
          {formatGhs(t.amount)}
        </span>
      ),
      sortValue: (t) => t.amount,
      exportValue: (t) => pesewasToDecimal(t.direction === "debit" ? -t.amount : t.amount),
      align: "right",
    },
    { id: "initiator", header: "Initiated by", cell: (t) => <span className="text-subtle-foreground">{t.collectorId ? collectorName(data, t.collectorId) : userName(data, t.initiatedBy)}</span>, sortValue: (t) => userName(data, t.initiatedBy).toLowerCase(), exportValue: (t) => userName(data, t.initiatedBy), hideable: true },
    { id: "checker", header: "Reviewed by", cell: (t) => <span className="text-subtle-foreground">{userName(data, t.reviewedBy)}</span>, sortValue: (t) => userName(data, t.reviewedBy).toLowerCase(), exportValue: (t) => userName(data, t.reviewedBy), hideable: true },
    { id: "receipt", header: "Receipt", cell: (t) => <RecordLink to="/officer/receipts" id={index.receiptByTx.get(t.id)?.id ?? null} mono>{index.receiptByTx.get(t.id)?.id}</RecordLink>, sortValue: (t) => index.receiptByTx.get(t.id)?.id ?? "", hideable: true, defaultHidden: true },
    {
      id: "status",
      header: "Status",
      cell: (t) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={TRANSACTION_STATUS[t.status]} />
          {t.escalated && t.status === "pending_verification" && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
        </span>
      ),
      sortValue: (t) => t.status,
      exportValue: (t) => TRANSACTION_STATUS[t.status].label,
    },
  ]

  const count = (s: Transaction["status"]) => data.transactions.filter((t) => t.status === s).length
  const pendingReversals = reversals.filter((t) => t.status === "pending_verification").length

  return (
    <>
      <PageHeader
        title="Transaction History"
        description="Every transaction with its approval history, maker, checker and receipt. Approved records are immutable; reversals are separate linked postings that need independent approval."
      />
      <StatGrid>
        <StatCard icon={ArrowLeftRight} label="Transactions" value={data.transactions.length} hint={`${rows.length} match current filters`} />
        <StatCard icon={Clock3} accent="info" label="Pending verification" value={count("pending_verification")} />
        <StatCard icon={BadgeCheck} accent="success" label="Approved" value={count("approved")} hint={`${count("reversed")} later reversed`} />
        <StatCard icon={Undo2} accent="violet" label="Reversal requests" value={reversals.length} hint={`${pendingReversals} awaiting independent review`} />
      </StatGrid>
      <DemoNotice title="Reversal review">
        Approving a reversal keeps the original record and posts one compensating entry, so both appear in history and net to zero. A posting can be reversed once; disbursements cannot be reversed here.
      </DemoNotice>
      <QueueTabs
        label="Transaction views"
        value={view}
        onChange={setView}
        views={[
          { value: "all", label: "All transactions", count: data.transactions.length },
          { value: "reversals", label: "Reversal requests", count: reversals.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(t) => t.id}
          caption="Transaction history"
          resetKey={`${view}|${query}|${type}|${status}|${collector}|${from}|${to}`}
          filtered={!!(query || type || status || collector || from || to)}
          onResetFilters={() => {
            setQuery("")
            setType("")
            setStatus("")
            setCollector("")
            setFrom("")
            setTo("")
          }}
          exportName={view === "reversals" ? "reversal-requests" : "transactions"}
          onExported={(n) => void run((s) => s.recordExport("transaction", `Exported ${view === "reversals" ? "reversal requests" : "transaction history"} CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={{ title: view === "reversals" ? "No reversal requests" : "No transactions", description: view === "reversals" ? "Reversals are requested by administrators and reviewed here." : "Transactions appear when collectors or officers record them." }}
          initialSort={{ id: "time", desc: true }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Reference or customer" />
              {view === "all" && <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(TRANSACTION_TYPE)} allLabel="All types" />}
              <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
              <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
              <DateFilter label="From" value={from} onChange={setFrom} />
              <DateFilter label="To" value={to} onChange={setTo} />
            </>
          }
        />
      </QueueTabs>
      <TransactionReviewSheet txId={viewId} onClose={closeView} />
    </>
  )
}
