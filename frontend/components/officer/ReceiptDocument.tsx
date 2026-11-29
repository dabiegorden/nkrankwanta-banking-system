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
    <article aria-label={`Receipt ${receipt.id}`} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <div>
            <p className="font-heading text-base font-bold">{data.settings.institutionDisplayName}</p>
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
        <p className="font-heading text-3xl font-extrabold tabular-nums">{formatGhs(tx.amount)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {reversed && (
        <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          This transaction was later reversed by {tx.reversedBy}. The original receipt is kept for the historical record and no longer represents funds held.
        </p>
      )}
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">Fictional data generated for an academic prototype. No real money, customer or bank record is represented.</p>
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
