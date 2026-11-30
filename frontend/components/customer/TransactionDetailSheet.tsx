import { ReceiptText } from "lucide-react"
import { Link } from "react-router"

import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { usePortal } from "@/components/dashboard/portal"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { buttonVariants } from "@/components/ui/button"
import { maskedAccount, STATUS_MEANING, transactionDate } from "@/components/customer/customer-portal"
import { COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE, type Tone } from "@/lib/banking-labels"
import { collectorName, getIndex } from "@/lib/banking-selectors"
import { correctionFor } from "@/lib/banking-workflow"
import { formatDateTime, formatGhs } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

type TimelineEntry = { key: string; at: number; title: string; tone: Tone }

/** Customer-visible lifecycle of one of their own transactions, oldest first. Internal review notes are never shown. */
function timeline(data: BankingDataset, tx: Transaction): TimelineEntry[] {
  const index = getIndex(data)
  const entries: TimelineEntry[] = []
  if (tx.collectedAt && tx.collectedAt !== tx.createdAt) entries.push({ key: "collected", at: tx.collectedAt, title: "Collected", tone: "neutral" })
  entries.push({ key: "recorded", at: tx.createdAt, title: tx.correctionOf ? `Recorded as a correction of ${tx.correctionOf}` : "Recorded and sent for independent verification", tone: "primary" })
  if (tx.reviewedAt) entries.push({ key: "decided", at: tx.reviewedAt, title: tx.status === "rejected" ? "Not approved" : "Independently approved", tone: tx.status === "rejected" ? "danger" : "success" })
  const receipt = index.receiptByTx.get(tx.id)
  if (receipt) entries.push({ key: receipt.id, at: receipt.issuedAt, title: `Receipt ${receipt.id} issued`, tone: "success" })
  const correction = correctionFor(data, tx.id)
  if (correction) entries.push({ key: correction.id, at: correction.createdAt, title: `Corrected record ${correction.id} submitted`, tone: "violet" })
  if (tx.reversedBy) {
    const reversal = index.txById.get(tx.reversedBy)
    entries.push({ key: tx.reversedBy, at: reversal?.reviewedAt ?? reversal?.createdAt ?? tx.createdAt, title: `Reversed by ${tx.reversedBy}`, tone: "neutral" })
  }
  return entries.sort((a, b) => a.at - b.at)
}

/**
 * Read-only detail of one of the signed-in customer's transactions. Records
 * outside the customer's scope are never loaded, so they show as not found.
 */
export function TransactionDetailSheet({ txId, onClose }: { txId: string | null; onClose: () => void }) {
  const data = useBankingData()
  const tx = txId ? getIndex(data).txById.get(txId) : undefined
  return (
    <DetailSheet
      open={txId !== null}
      onClose={onClose}
      title={tx ? `Transaction ${tx.id}` : "Transaction"}
      description={tx ? `${TRANSACTION_TYPE[tx.type]} · ${maskedAccount(data, tx.accountId)}` : undefined}
      badges={
        tx && (
          <>
            <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
            {getIndex(data).receiptByTx.has(tx.id) && <StatusBadge status={{ label: "Receipt available", tone: "success" }} />}
          </>
        )
      }
    >
      {tx ? <TransactionBody data={data} tx={tx} /> : <RecordNotFound label="Transaction" />}
    </DetailSheet>
  )
}

function TransactionBody({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const routes = usePortal().recordRoutes
  const index = getIndex(data)
  const receipt = index.receiptByTx.get(tx.id)
  const correction = correctionFor(data, tx.id)
  const reversal = tx.reversalOf ? index.txById.get(tx.reversalOf) : undefined

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-xs text-muted-foreground">Amount</p>
        <p className="font-heading text-3xl font-extrabold break-words tabular-nums">
          {tx.direction === "debit" ? "−" : ""}
          {formatGhs(tx.amount)}
        </p>
        <p className="mt-1 text-sm text-subtle-foreground">{STATUS_MEANING[tx.status]}</p>
      </div>

      <DetailList
        items={[
          { label: "Transaction reference", value: tx.id },
          { label: "Type", value: TRANSACTION_TYPE[tx.type] },
          { label: "Account", value: <RecordLink to={routes.account} id={tx.accountId}>{maskedAccount(data, tx.accountId)}</RecordLink> },
          ...(tx.loanId ? [{ label: "Loan", value: <RecordLink to={routes.loan} id={tx.loanId} mono>{tx.loanId}</RecordLink> }] : []),
          { label: tx.collectedAt ? "Collected" : "Transaction date", value: formatDateTime(transactionDate(tx)) },
          { label: "Recorded", value: formatDateTime(tx.createdAt) },
          ...(tx.collectorId ? [{ label: "Collector", value: collectorName(data, tx.collectorId) }] : []),
          ...(tx.collectionMethod ? [{ label: "Method", value: COLLECTION_METHOD[tx.collectionMethod] }] : []),
          { label: tx.status === "rejected" ? "Reviewed" : "Verified", value: tx.reviewedAt ? formatDateTime(tx.reviewedAt) : "Awaiting independent review" },
          { label: "Receipt", value: receipt ? <RecordLink to={routes.receipt} id={receipt.id} mono>{receipt.id}</RecordLink> : tx.status === "pending_verification" ? "Issued only after approval" : "None for this entry" },
          ...(tx.correctionOf ? [{ label: "Corrects", value: <RecordLink to={routes.transaction} id={tx.correctionOf} mono>{tx.correctionOf}</RecordLink> }] : []),
          ...(correction ? [{ label: "Corrected by", value: <RecordLink to={routes.transaction} id={correction.id} mono>{correction.id}</RecordLink> }] : []),
          ...(tx.reversedBy ? [{ label: "Reversed by", value: <RecordLink to={routes.transaction} id={tx.reversedBy} mono>{tx.reversedBy}</RecordLink> }] : []),
          ...(tx.reversalOf ? [{ label: "Reverses", value: <RecordLink to={routes.transaction} id={tx.reversalOf} mono>{reversal ? `${tx.reversalOf} (${formatGhs(reversal.amount)})` : tx.reversalOf}</RecordLink> }] : []),
        ]}
      />

      <section aria-labelledby={`timeline-${tx.id}`}>
        <h3 id={`timeline-${tx.id}`} className="mb-3 text-sm font-semibold">
          History
        </h3>
        <ol className="flex flex-col gap-3 border-l border-border pl-4">
          {timeline(data, tx).map((entry) => (
            <li key={entry.key} className="relative">
              <span aria-hidden="true" className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary" />
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{entry.title}</p>
                <StatusBadge status={{ label: formatDateTime(entry.at), tone: entry.tone }} className="h-5" />
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-muted-foreground">Recorded history cannot be edited or deleted. Contact the bank if anything looks wrong.</p>
      </section>

      {receipt && (
        <Link to={`${routes.receipt}?view=${receipt.id}`} className={cn(buttonVariants({ variant: "secondary" }), "self-start")}>
          <ReceiptText aria-hidden="true" /> View receipt
        </Link>
      )}
    </div>
  )
}
