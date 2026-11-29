import { COLLECTION_METHOD, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { collectorName, customerName, getIndex } from "@/lib/banking-selectors"
import type { QueuedRecord } from "@/src/stores/offlineQueueStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

export type AcknowledgmentState = "unsynchronized" | "pending_verification" | "approved" | "rejected" | "reversed"

/** Everything printed on an acknowledgment, from a submitted transaction or a queued offline record. */
export interface AcknowledgmentDetails {
  reference: string
  transactionId: string | null
  submissionId: string
  customer: string
  account: string
  loan: string | null
  collector: string
  type: string
  method: string
  amount: number
  collectedAt: number
  submittedAt: number | null
  state: AcknowledgmentState
}

/** Acknowledgment references are derived from the transaction reference, so each is unique. */
export function acknowledgmentReference(txId: string): string {
  return txId.replace("DEMO-TXN-", "DEMO-ACK-")
}

export function acknowledgmentForTransaction(data: BankingDataset, tx: Transaction): AcknowledgmentDetails {
  const account = getIndex(data).accountsById.get(tx.accountId)
  return {
    reference: acknowledgmentReference(tx.id),
    transactionId: tx.id,
    submissionId: tx.clientSubmissionId ?? "—",
    customer: customerName(data, tx.customerId),
    account: maskAccountNumber(account?.accountNumber ?? ""),
    loan: tx.loanId,
    collector: collectorName(data, tx.collectorId),
    type: TRANSACTION_TYPE[tx.type],
    method: tx.collectionMethod ? COLLECTION_METHOD[tx.collectionMethod] : "—",
    amount: tx.amount,
    collectedAt: tx.collectedAt ?? tx.createdAt,
    submittedAt: tx.createdAt,
    state: tx.status,
  }
}

export function acknowledgmentForQueued(data: BankingDataset, record: Extract<QueuedRecord, { kind: "collection" }>, collectorId: string): AcknowledgmentDetails {
  const p = record.payload
  const account = getIndex(data).accountsById.get(p.accountId)
  return {
    reference: `LOCAL-${record.id.slice(0, 8).toUpperCase()}`,
    transactionId: null,
    submissionId: record.id,
    customer: customerName(data, p.customerId),
    account: maskAccountNumber(account?.accountNumber ?? ""),
    loan: p.loanId,
    collector: collectorName(data, collectorId),
    type: TRANSACTION_TYPE[p.type],
    method: COLLECTION_METHOD[p.method],
    amount: p.amount,
    collectedAt: p.collectedAt,
    submittedAt: null,
    state: "unsynchronized",
  }
}
