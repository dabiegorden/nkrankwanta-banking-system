import { useMemo, useState } from "react"
import { Printer, ReceiptText, Undo2, Wallet } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { maskedAccount } from "@/components/customer/customer-portal"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ReceiptDocument, ReceiptPrintCopy } from "@/components/dashboard/ReceiptDocument"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, pesewasToDecimal } from "@/lib/banking-rules"
import { getIndex } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Receipt, Transaction } from "@/src/types/banking.types"

type Row = { receipt: Receipt; tx: Transaction }

/**
 * Receipts issued for the signed-in customer's approved transactions. Receipts
 * are issued once, automatically, on independent approval; this page can only
 * view and print them. Receipts of later-reversed transactions are kept.
 */
export function CustomerReceiptsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const all = useMemo<Row[]>(() => {
    const { txById } = getIndex(data)
    return data.receipts.flatMap((receipt) => {
      const tx = txById.get(receipt.transactionId)
      return tx ? [{ receipt, tx }] : []
    })
  }, [data])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = all.filter(
    (r) =>
      matchesQuery(query, r.receipt.id, r.tx.id) &&
      (!type || r.tx.type === type) &&
      (Number.isNaN(fromTs) || r.receipt.issuedAt >= fromTs) &&
      (Number.isNaN(toTs) || r.receipt.issuedAt < toTs + DAY_MS)
  )
  const reversed = all.filter((r) => r.tx.status === "reversed")
  const types = [...new Set(all.map((r) => r.tx.type))].map((value) => ({ value, label: TRANSACTION_TYPE[value] }))

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Receipt",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.receipt.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.receipt.id}
        </button>
      ),
      sortValue: (r) => r.receipt.id,
    },
    { id: "tx", header: "Transaction", cell: (r) => <RecordLink to="/customer/transactions" id={r.tx.id} mono>{r.tx.id}</RecordLink>, sortValue: (r) => r.tx.id },
    { id: "type", header: "Type", cell: (r) => TRANSACTION_TYPE[r.tx.type], sortValue: (r) => r.tx.type, exportValue: (r) => TRANSACTION_TYPE[r.tx.type] },
    { id: "amount", header: "Amount", cell: (r) => <span className="font-semibold">{formatGhs(r.tx.amount)}</span>, sortValue: (r) => r.tx.amount, exportValue: (r) => pesewasToDecimal(r.tx.amount), align: "right" },
    { id: "date", header: "Issued", cell: (r) => <span className="tabular-nums text-subtle-foreground">{formatDate(r.receipt.issuedAt)}</span>, sortValue: (r) => r.receipt.issuedAt, exportValue: (r) => formatDateTime(r.receipt.issuedAt) },
    { id: "account", header: "Account", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.tx.loanId ?? maskedAccount(data, r.tx.accountId)}</span>, exportValue: (r) => r.tx.loanId ?? maskedAccount(data, r.tx.accountId), hideable: true },
    {
      id: "status",
      header: "Verification",
      cell: (r) => <StatusBadge status={r.tx.status === "reversed" ? { label: "Approved · later reversed", tone: "neutral" } : TRANSACTION_STATUS[r.tx.status]} />,
      sortValue: (r) => r.tx.status,
      exportValue: (r) => (r.tx.status === "reversed" ? "Approved, later reversed" : TRANSACTION_STATUS[r.tx.status].label),
    },
  ]

  const viewing = viewId ? all.find((r) => r.receipt.id === viewId) : undefined
  return (
    <>
      <PageHeader title="My Receipts" description="Receipts for your independently approved deposits, collections and loan repayments. A receipt is issued once, automatically, when a transaction is approved. Pending collections have no receipt yet." />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
        <StatCard icon={ReceiptText} accent="success" label="Receipts" value={all.length} />
        <StatCard icon={Wallet} label="Value receipted" value={formatGhs(all.filter((r) => r.tx.status !== "reversed").reduce((n, r) => n + r.tx.amount, 0))} hint="Excluding later-reversed transactions" />
        <StatCard icon={Undo2} accent="warning" label="Later reversed" value={reversed.length} hint="Original receipts kept for your history" className="@lg:col-span-2 @4xl:col-span-1" />
        </div>
      </div>
      <DemoNotice title="Academic demonstration documents">Receipts in this portal are not official or certified bank records. They cannot be created, changed or reissued here.</DemoNotice>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.receipt.id}
        caption="Your receipts"
        resetKey={`${query}|${type}|${from}|${to}`}
        filtered={!!(query || type || from || to)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setFrom("")
          setTo("")
        }}
        exportName="my-receipt-summary"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported own receipt summary CSV", n), "Export complete", { toastError: false })}
        empty={{ title: "No receipts yet", description: "Receipts appear here once your deposits, collections or repayments are independently approved." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Receipt or transaction reference" />
            <SelectFilter label="Transaction type" value={type} onChange={setType} options={types} allLabel="All types" />
            <DateFilter label="Issued from" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Receipt ${viewing.receipt.id}` : "Receipt"}
        description={viewing ? `For ${viewing.tx.id} · ${TRANSACTION_TYPE[viewing.tx.type]}` : undefined}
        actions={
          viewing && (
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print receipt
            </Button>
          )
        }
      >
        {viewing ? (
          <>
            <ReceiptDocument data={data} receipt={viewing.receipt} />
            <ReceiptPrintCopy data={data} receipt={viewing.receipt} />
          </>
        ) : (
          <RecordNotFound label="Receipt" />
        )}
      </DetailSheet>
    </>
  )
}
