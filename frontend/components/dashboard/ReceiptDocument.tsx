import { createPortal } from "react-dom"

import { BrandMark } from "@/components/BrandLogo"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs } from "@/lib/format"
import type { BankingDataset, Receipt } from "@/src/types/banking.types"

/**
 * An approved-transaction receipt. Always labelled as an academic
 * demonstration record; a reversed transaction's receipt stays readable with
 * a clear reversal notice.
 */
export function ReceiptDocument({ data, receipt }: { data: BankingDataset; receipt: Receipt }) {
  const index = getIndex(data)
  const tx = index.txById.get(receipt.transactionId)
  if (!tx) return <p className="text-sm text-muted-foreground">The transaction for this receipt could not be found.</p>
  const account = index.accountsById.get(tx.accountId)
  const reversed = tx.status === "reversed"
  const rows: [string, string][] = [
    ["Receipt reference", receipt.id],
    ["Transaction reference", tx.id],
    ["Issued", formatDateTime(receipt.issuedAt)],
    ["Transaction date", formatDateTime(tx.createdAt)],
    ["Customer", customerName(data, tx.customerId)],
    [tx.loanId ? "Loan" : "Account", tx.loanId ?? maskAccountNumber(account?.accountNumber ?? "")],
    ["Transaction type", TRANSACTION_TYPE[tx.type]],
    ["Collected by", tx.collectorId ? collectorName(data, tx.collectorId) : userName(data, tx.initiatedBy)],
    ["Verified by", `${userName(data, tx.reviewedBy)}${tx.reviewedAt ? ` · ${formatDateTime(tx.reviewedAt)}` : ""}`],
  ]
  return (
    <ReceiptView
      institution={data.settings.institutionDisplayName}
      reference={receipt.id}
      amount={tx.amount}
      reversed={reversed}
      rows={rows}
      reversalNote={reversed ? `This transaction was later reversed by ${tx.reversedBy}. The original receipt is kept for the historical record and no longer represents funds held.` : null}
      footer="Fictional data generated for an academic prototype. No real money, customer or bank record is represented."
    />
  )
}

/**
 * Presentational receipt shared by demo and live receipts: always labelled
 * as an academic record, with a reversal notice when the transaction was
 * later reversed (the original receipt is never altered).
 */
export function ReceiptView({
  institution,
  reference,
  amount,
  reversed,
  rows,
  reversalNote,
  footer,
}: {
  institution: string
  reference: string
  amount: number
  reversed: boolean
  rows: [string, string][]
  reversalNote: string | null
  footer: string
}) {
  return (
    <article aria-label={`Receipt ${reference}`} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <div>
            <p className="font-heading text-base font-bold">{institution}</p>
            <p className="text-xs text-muted-foreground">Transaction receipt</p>
          </div>
        </div>
        <StatusBadge status={reversed ? { label: "Reversed", tone: "neutral" } : { label: "Approved", tone: "success" }} />
      </header>
      <p className="rounded-md border border-dashed border-border px-3 py-2 text-center text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Academic demonstration record — not an official or certified receipt
      </p>
      <div className="text-center">
        <p className="text-xs text-muted-foreground">Amount received</p>
        <p className="font-heading text-3xl font-extrabold tabular-nums">{formatGhs(amount)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {reversalNote && (
        <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {reversalNote}
        </p>
      )}
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">{footer}</p>
    </article>
  )
}

/** Print-only copy of a receipt. While it exists, printing shows only this receipt. */
export function ReceiptPrintCopy({ data, receipt }: { data: BankingDataset; receipt: Receipt }) {
  return createPortal(
    <div data-receipt-print="" className="mx-auto hidden max-w-md print:block">
      <ReceiptDocument data={data} receipt={receipt} />
    </div>,
    document.body
  )
}

/** Print-only copy of any receipt view (live receipts). */
export function ReceiptViewPrintCopy(props: Parameters<typeof ReceiptView>[0]) {
  return createPortal(
    <div data-receipt-print="" className="mx-auto hidden max-w-md print:block">
      <ReceiptView {...props} />
    </div>,
    document.body
  )
}
