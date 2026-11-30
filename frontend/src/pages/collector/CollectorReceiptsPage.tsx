import { useMemo, useState } from "react"
import { FileClock, Printer, ReceiptText, Wallet } from "lucide-react"

import { acknowledgmentForTransaction, acknowledgmentReference } from "@/components/collector/acknowledgment"
import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { collectorIdFor } from "@/components/collector/collector-portal"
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
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { collectionDay, collectorCollections, collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { COLLECTOR_TRANSACTION_TYPES } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Receipt, Transaction } from "@/src/types/banking.types"

/** One printable document: a submission acknowledgment (every collection) or an approved receipt (approved ones only). */
type Row = { ref: string; kind: "receipt" | "acknowledgment"; tx: Transaction; receipt: Receipt | null }

export function CollectorReceiptsPage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [kind, setKind] = useState("")
  const [type, setType] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const index = getIndex(data)

  const all = useMemo<Row[]>(() => {
    const { receiptByTx } = getIndex(data)
    return collectorCollections(data, collectorIdFor(data, userId) ?? "", userId).flatMap((tx) => {
      const receipt = receiptByTx.get(tx.id) ?? null
      const ack: Row = { ref: acknowledgmentReference(tx.id), kind: "acknowledgment", tx, receipt: null }
      return receipt ? [{ ref: receipt.id, kind: "receipt" as const, tx, receipt }, ack] : [ack]
    })
  }, [data, userId])
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const rows = all.filter(
    (r) =>
      matchesQuery(query, r.ref, r.tx.id, customerName(data, r.tx.customerId)) &&
      (!kind || r.kind === kind) &&
      (!type || r.tx.type === type) &&
      (Number.isNaN(fromTs) || collectionDay(r.tx) >= fromTs) &&
      (Number.isNaN(toTs) || collectionDay(r.tx) < toTs + DAY_MS)
  )
  const account = (tx: Transaction) => maskAccountNumber(index.accountsById.get(tx.accountId)?.accountNumber ?? "")
  const docStatus = (r: Row) =>
    r.kind === "receipt" ? (r.tx.status === "reversed" ? { label: "Receipt · reversed", tone: "neutral" as const } : { label: "Approved receipt", tone: "success" as const }) : { label: `Acknowledgment · ${TRANSACTION_STATUS[r.tx.status].label.toLowerCase()}`, tone: r.tx.status === "pending_verification" ? ("info" as const) : ("neutral" as const) }

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Document",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.ref)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.ref}
        </button>
      ),
      sortValue: (r) => r.ref,
    },
    { id: "kind", header: "Type", cell: (r) => <StatusBadge status={docStatus(r)} />, sortValue: (r) => r.kind, exportValue: (r) => docStatus(r).label },
    { id: "tx", header: "Transaction", cell: (r) => <RecordLink to="/collector/transactions" id={r.tx.id} mono>{r.tx.id}</RecordLink>, sortValue: (r) => r.tx.id },
    { id: "customer", header: "Customer", cell: (r) => customerName(data, r.tx.customerId), sortValue: (r) => customerName(data, r.tx.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.tx.customerId) },
    { id: "account", header: "Account", cell: (r) => <span className="font-mono text-xs text-subtle-foreground">{account(r.tx)}</span>, exportValue: (r) => account(r.tx), hideable: true },
    { id: "collector", header: "Collector", cell: (r) => collectorName(data, r.tx.collectorId), exportValue: (r) => collectorName(data, r.tx.collectorId), hideable: true, defaultHidden: true },
    { id: "amount", header: "Amount", cell: (r) => <span className="font-semibold">{formatGhs(r.tx.amount)}</span>, sortValue: (r) => r.tx.amount, exportValue: (r) => pesewasToDecimal(r.tx.amount), align: "right" },
    { id: "date", header: "Collection date", cell: (r) => <span className="tabular-nums text-subtle-foreground">{formatDate(r.tx.collectedAt ?? r.tx.createdAt)}</span>, sortValue: (r) => r.tx.collectedAt ?? r.tx.createdAt, exportValue: (r) => formatDateTime(r.tx.collectedAt ?? r.tx.createdAt) },
    { id: "status", header: "Approval", cell: (r) => <StatusBadge status={TRANSACTION_STATUS[r.tx.status]} />, sortValue: (r) => r.tx.status, exportValue: (r) => TRANSACTION_STATUS[r.tx.status].label },
    { id: "officer", header: "Approving officer", cell: (r) => <span className="text-subtle-foreground">{r.tx.status === "approved" || r.tx.status === "reversed" ? userName(data, r.tx.reviewedBy) : "—"}</span>, exportValue: (r) => (r.tx.status === "approved" || r.tx.status === "reversed" ? userName(data, r.tx.reviewedBy) : ""), hideable: true },
  ]

  const viewing = all.find((r) => r.ref === viewId)
  const receipts = all.filter((r) => r.kind === "receipt")
  return (
    <>
      <PageHeader title="Receipts & Acknowledgments" description="Acknowledgments confirm you submitted a collection. Approved receipts exist only after a bank officer independently approves it, and are issued once, automatically." />
      <StatGrid className="grid-cols-2 xl:grid-cols-3">
        <StatCard icon={ReceiptText} accent="success" label="Approved receipts" value={receipts.length} hint={`${receipts.filter((r) => r.tx.status === "reversed").length} later reversed`} />
        <StatCard icon={FileClock} accent="info" label="Awaiting approval" value={all.filter((r) => r.kind === "acknowledgment" && r.tx.status === "pending_verification").length} hint="Acknowledgment only, no receipt yet" />
        <StatCard icon={Wallet} label="Value receipted" value={formatGhs(receipts.filter((r) => r.tx.status !== "reversed").reduce((n, r) => n + r.tx.amount, 0))} hint="Excluding reversed" className="col-span-2 xl:col-span-1" />
      </StatGrid>
      <DemoNotice title="Academic demonstration documents">Neither document is an official or certified bank record. Collectors cannot create or reissue receipts.</DemoNotice>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.ref}
        caption="Your receipts and acknowledgments"
        resetKey={`${query}|${kind}|${type}|${from}|${to}`}
        filtered={!!(query || kind || type || from || to)}
        onResetFilters={() => {
          setQuery("")
          setKind("")
          setType("")
          setFrom("")
          setTo("")
        }}
        exportName="my-receipt-summary"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported own receipt and acknowledgment summary CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No documents yet", description: "Each collection you submit gets an acknowledgment; approved ones also get a receipt." }}
        initialSort={{ id: "date", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Document, transaction or customer" />
            <SelectFilter label="Document" value={kind} onChange={setKind} options={[{ value: "receipt", label: "Approved receipts" }, { value: "acknowledgment", label: "Acknowledgments" }]} allLabel="All documents" />
            <SelectFilter label="Collection type" value={type} onChange={setType} options={COLLECTOR_TRANSACTION_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE[t] }))} allLabel="All types" />
            <DateFilter label="Collected from" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </>
        }
      />
      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `${viewing.kind === "receipt" ? "Receipt" : "Acknowledgment"} ${viewing.ref}` : "Document"}
        description={viewing ? `For ${viewing.tx.id} · ${customerName(data, viewing.tx.customerId)}` : undefined}
        actions={
          viewing && (
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print {viewing.kind === "receipt" ? "receipt" : "acknowledgment"}
            </Button>
          )
        }
      >
        {!viewing ? (
          <RecordNotFound label="Document" />
        ) : viewing.receipt ? (
          <>
            <ReceiptDocument data={data} receipt={viewing.receipt} />
            <ReceiptPrintCopy data={data} receipt={viewing.receipt} />
          </>
        ) : (
          <>
            <AcknowledgmentDocument details={acknowledgmentForTransaction(data, viewing.tx)} institution={data.settings.institutionDisplayName} />
            <AcknowledgmentPrintCopy details={acknowledgmentForTransaction(data, viewing.tx)} institution={data.settings.institutionDisplayName} />
          </>
        )}
      </DetailSheet>
    </>
  )
}
