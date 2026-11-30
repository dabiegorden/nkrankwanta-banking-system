import { useMemo, useState } from "react"
import { Printer, ReceiptText, Undo2, Wallet } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { ReceiptDocument, ReceiptPrintCopy } from "@/components/dashboard/ReceiptDocument"
import { Button } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Receipt, Transaction, TransactionType } from "@/src/types/banking.types"

type Row = { receipt: Receipt; tx: Transaction }
const RECEIPT_TYPES: TransactionType[] = ["field_collection", "deposit", "loan_repayment"]

export function ReceiptsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [state, setState] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")

  const index = getIndex(data)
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
    ({ receipt, tx }) =>
      matchesQuery(query, receipt.id, tx.id, customerName(data, tx.customerId)) &&
      (!type || tx.type === type) &&
      (!state || (state === "reversed" ? tx.status === "reversed" : tx.status !== "reversed")) &&
      (Number.isNaN(fromTs) || receipt.issuedAt >= fromTs) &&
      (Number.isNaN(toTs) || receipt.issuedAt < toTs + DAY_MS)
  )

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
    { id: "tx", header: "Transaction", cell: (r) => <RecordLink to="/officer/transactions" id={r.tx.id} mono>{r.tx.id}</RecordLink>, sortValue: (r) => r.tx.id },
    { id: "customer", header: "Customer", cell: (r) => customerName(data, r.tx.customerId), sortValue: (r) => customerName(data, r.tx.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.tx.customerId) },
    {
      id: "account",
      header: "Account / loan",
      cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{r.tx.loanId ?? maskAccountNumber(index.accountsById.get(r.tx.accountId)?.accountNumber ?? "")}</span>,
      sortValue: (r) => r.tx.loanId ?? r.tx.accountId,
      exportValue: (r) => r.tx.loanId ?? maskAccountNumber(index.accountsById.get(r.tx.accountId)?.accountNumber ?? ""),
      hideable: true,
    },
    { id: "type", header: "Type", cell: (r) => TRANSACTION_TYPE[r.tx.type], sortValue: (r) => r.tx.type, exportValue: (r) => TRANSACTION_TYPE[r.tx.type] },
    { id: "amount", header: "Amount", cell: (r) => <span className="font-semibold">{formatGhs(r.tx.amount)}</span>, sortValue: (r) => r.tx.amount, exportValue: (r) => pesewasToDecimal(r.tx.amount), align: "right" },
    { id: "date", header: "Transaction date", cell: (r) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(r.tx.createdAt)}</span>, sortValue: (r) => r.tx.createdAt, exportValue: (r) => formatDateTime(r.tx.createdAt), hideable: true },
    { id: "issued", header: "Issued", cell: (r) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(r.receipt.issuedAt)}</span>, sortValue: (r) => r.receipt.issuedAt, exportValue: (r) => formatDateTime(r.receipt.issuedAt) },
    {
      id: "status",
      header: "Verification",
      cell: (r) => <StatusBadge status={r.tx.status === "reversed" ? { label: "Reversed", tone: "neutral" } : { label: "Approved", tone: "success" }} />,
      sortValue: (r) => r.tx.status,
      exportValue: (r) => (r.tx.status === "reversed" ? `Reversed by ${r.tx.reversedBy}` : "Approved"),
    },
    { id: "officer", header: "Reviewing officer", cell: (r) => <span className="text-subtle-foreground">{userName(data, r.tx.reviewedBy)}</span>, sortValue: (r) => userName(data, r.tx.reviewedBy).toLowerCase(), exportValue: (r) => userName(data, r.tx.reviewedBy), hideable: true },
  ]

  const viewing = all.find((r) => r.receipt.id === viewId)
  const reversed = all.filter((r) => r.tx.status === "reversed")

  return (
    <>
      <PageHeader title="Receipts" description="Receipts are issued automatically, once, when an eligible collection, deposit or repayment is approved. Reversed transactions keep their original receipt with a reversal notice." />
      <StatGrid className="xl:grid-cols-3">
        <StatCard icon={ReceiptText} label="Receipts issued" value={all.length} hint="One per approved eligible transaction" />
        <StatCard icon={Wallet} accent="success" label="Value receipted" value={formatGhs(all.filter((r) => r.tx.status !== "reversed").reduce((n, r) => n + r.tx.amount, 0))} hint="Excluding reversed transactions" />
        <StatCard icon={Undo2} accent="warning" label="Reversed after issue" value={reversed.length} hint={formatGhs(reversed.reduce((n, r) => n + r.tx.amount, 0))} />
      </StatGrid>
      <DemoNotice title="Receipts versus acknowledgements">
        Only approved transactions receive a receipt. Pending submissions have none; collector acknowledgements for pending field entries arrive with the Collector portal. Receipts are academic demonstration records, not certified documents.
      </DemoNotice>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.receipt.id}
        caption="Receipts"
        resetKey={`${query}|${type}|${state}|${from}|${to}`}
        filtered={!!(query || type || state || from || to)}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setState("")
          setFrom("")
          setTo("")
        }}
        exportName="receipt-summary"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported receipt summary CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No receipts", description: "Receipts appear when eligible transactions are approved." }}
        initialSort={{ id: "issued", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Receipt or transaction reference" />
            <SelectFilter label="Type" value={type} onChange={setType} options={RECEIPT_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE[t] }))} allLabel="All types" />
            <SelectFilter label="Verification" value={state} onChange={setState} options={[{ value: "approved", label: "Approved" }, { value: "reversed", label: "Reversed" }]} allLabel="Any" />
            <DateFilter label="Issued from" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Receipt ${viewing.receipt.id}` : "Receipt"}
        description={viewing ? `For ${viewing.tx.id} · ${customerName(data, viewing.tx.customerId)}` : undefined}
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
