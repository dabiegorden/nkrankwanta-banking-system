import { useState } from "react"
import { FilePenLine, Printer, ReceiptText } from "lucide-react"
import { Link } from "react-router"

import { acknowledgmentForTransaction } from "@/components/collector/acknowledgment"
import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { draftToInput, type CollectionDraft } from "@/components/collector/collection-draft"
import { CollectionFields } from "@/components/collector/CollectionFields"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { usePortal } from "@/components/dashboard/portal"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { APPROVAL_ACTION, COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE, type LabelTone } from "@/lib/banking-labels"
import { maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { customerName, getIndex, userName } from "@/lib/banking-selectors"
import { correctionBlocker, correctionFor, validateCollection } from "@/lib/banking-workflow"
import { formatDateTime, formatGhs, toDateTimeInputValue } from "@/lib/format"
import { cn, createSubmissionId } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

const STATUS_MESSAGE: Record<Transaction["status"], string> = {
  pending_verification: "Submitted for independent verification. It has not been approved and is not included in any balance.",
  approved: "Independently approved by a bank officer. The approved record can no longer be edited.",
  rejected: "Rejected during verification. Nothing was posted, and the rejected record is kept unchanged.",
  reversed: "Approved, then compensated by a separately approved reversal. Both records are preserved.",
}

/**
 * A collector's view of one of their own collections: lifecycle, decision,
 * acknowledgment and receipt, plus a corrected resubmission when the reviewer
 * asked for one. Records outside the collector's scope are not loaded, so
 * they show as not found.
 */
export function CollectionDetailSheet({ txId, onClose }: { txId: string | null; onClose: () => void }) {
  const data = useBankingData()
  const tx = txId ? getIndex(data).txById.get(txId) : undefined
  return (
    <DetailSheet
      open={txId !== null}
      onClose={onClose}
      size="lg"
      title={tx ? `Collection ${tx.id}` : "Collection"}
      description={tx ? `${TRANSACTION_TYPE[tx.type]} · ${customerName(data, tx.customerId)}` : undefined}
      badges={
        tx && (
          <>
            <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
            {tx.correctionOf && <StatusBadge status={{ label: `Corrects ${tx.correctionOf}`, tone: "violet" }} />}
            {getIndex(data).receiptByTx.has(tx.id) && <StatusBadge status={{ label: "Receipt issued", tone: "success" }} />}
          </>
        )
      }
    >
      {tx ? <CollectionBody key={tx.id} data={data} tx={tx} /> : <RecordNotFound label="Collection" />}
    </DetailSheet>
  )
}

type TimelineEntry = { key: string; at: number; title: string; detail: string; tone: LabelTone["tone"] }

/** Lifecycle events of a collection, oldest first, built from the shared decision records. */
function lifecycle(data: BankingDataset, tx: Transaction): TimelineEntry[] {
  const index = getIndex(data)
  const entries: TimelineEntry[] = []
  if (tx.collectedAt && tx.collectedAt !== tx.createdAt) entries.push({ key: "collected", at: tx.collectedAt, title: "Collected in the field", detail: tx.collectionMethod ? COLLECTION_METHOD[tx.collectionMethod] : "", tone: "neutral" })
  entries.push({ key: "submitted", at: tx.createdAt, title: tx.correctionOf ? `Corrected resubmission of ${tx.correctionOf}` : "Submitted for verification", detail: `By ${userName(data, tx.initiatedBy)}`, tone: "primary" })
  for (const a of index.approvalsByItem.get(tx.id) ?? []) {
    entries.push({ key: a.id, at: a.at, title: APPROVAL_ACTION[a.action].label, detail: `${userName(data, a.actorId)}${a.reason ? ` · ${a.reason}` : ""}`, tone: APPROVAL_ACTION[a.action].tone })
  }
  const correction = correctionFor(data, tx.id)
  if (correction) entries.push({ key: correction.id, at: correction.createdAt, title: `Corrected by ${correction.id}`, detail: TRANSACTION_STATUS[correction.status].label, tone: "violet" })
  const receipt = index.receiptByTx.get(tx.id)
  if (receipt) entries.push({ key: receipt.id, at: receipt.issuedAt, title: `Receipt ${receipt.id} issued`, detail: "Issued once, on approval", tone: "success" })
  if (tx.reversedBy) {
    const reversal = index.txById.get(tx.reversedBy)
    entries.push({ key: tx.reversedBy, at: reversal?.reviewedAt ?? reversal?.createdAt ?? tx.createdAt, title: `Reversed by ${tx.reversedBy}`, detail: reversal?.notes ?? "", tone: "neutral" })
  }
  return entries.sort((a, b) => a.at - b.at)
}

function CollectionBody({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const routes = usePortal().recordRoutes
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [tab, setTab] = useState("details")
  const [correcting, setCorrecting] = useState(false)
  const index = getIndex(data)
  const account = index.accountsById.get(tx.accountId)
  const receipt = index.receiptByTx.get(tx.id)
  const visit = data.visits.find((v) => v.transactionId === tx.id)
  const correction = correctionFor(data, tx.id)
  const blocker = tx.status === "rejected" ? correctionBlocker(data, tx, userId) : null
  const correctionRequested = (index.approvalsByItem.get(tx.id) ?? []).some((a) => a.action === "correction_requested")
  const ack = acknowledgmentForTransaction(data, tx)

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-xs text-muted-foreground">{tx.status === "pending_verification" ? "Amount submitted" : "Amount"}</p>
        <p className="font-heading text-3xl font-extrabold tabular-nums">{formatGhs(tx.amount)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{STATUS_MESSAGE[tx.status]}</p>
      </div>

      {tx.status === "rejected" && (
        <Alert variant={correctionRequested && !correction ? "default" : "destructive"}>
          <AlertTitle>{correctionRequested ? "Correction requested" : "Rejected"} by {userName(data, tx.reviewedBy)}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <span>
              <span className="font-semibold">Reason:</span> {tx.reviewReason ?? "No reason recorded."}
              {tx.reviewedAt && <span className="block text-xs text-muted-foreground">Decided {formatDateTime(tx.reviewedAt)}</span>}
            </span>
            {correction ? (
              <span>
                Corrected by <RecordLink to={routes.transaction} id={correction.id} mono>{correction.id}</RecordLink> ({TRANSACTION_STATUS[correction.status].label.toLowerCase()}).
              </span>
            ) : blocker ? (
              <span className="text-xs">{blocker}</span>
            ) : (
              <Button className="self-start" onClick={() => setCorrecting(true)}>
                <FilePenLine aria-hidden="true" /> Submit corrected collection
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <ScrollableTabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="acknowledgment">Acknowledgment</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="details" className="mt-4">
          <DetailList
            items={[
              { label: "Transaction reference", value: tx.id },
              { label: "Customer", value: <RecordLink to={routes.customer} id={tx.customerId}>{customerName(data, tx.customerId)}</RecordLink> },
              { label: "Account", value: maskAccountNumber(account?.accountNumber ?? "") },
              ...(tx.loanId ? [{ label: "Loan", value: tx.loanId }] : []),
              { label: "Collection type", value: TRANSACTION_TYPE[tx.type] },
              { label: "Method", value: tx.collectionMethod ? COLLECTION_METHOD[tx.collectionMethod] : "—" },
              { label: "Collected", value: formatDateTime(tx.collectedAt ?? tx.createdAt) },
              { label: "Submitted", value: formatDateTime(tx.createdAt) },
              { label: "Field assignment", value: <RecordLink to={routes.assignment} id={tx.assignmentId} mono>{tx.assignmentId}</RecordLink> },
              { label: "Visit record", value: visit?.id ?? "—" },
              { label: "Reviewing officer", value: tx.reviewedBy ? `${userName(data, tx.reviewedBy)} · ${formatDateTime(tx.reviewedAt!)}` : tx.status === "pending_verification" ? "Awaiting an independent officer" : "—" },
              ...(tx.correctionOf ? [{ label: "Corrects", value: <RecordLink to={routes.transaction} id={tx.correctionOf} mono>{tx.correctionOf}</RecordLink> }] : []),
              ...(tx.reversedBy ? [{ label: "Reversed by", value: tx.reversedBy }] : []),
              ...(tx.batchId ? [{ label: "Daily declaration", value: <RecordLink to={routes.reconciliation} id={tx.batchId} mono>{tx.batchId}</RecordLink> }] : []),
              { label: "Notes", value: tx.notes || "—", wide: true },
            ]}
          />
        </TabsContent>
        <TabsContent value="timeline" className="mt-4">
          <ol className="flex flex-col gap-3 border-l border-border pl-4" aria-label={`Lifecycle of ${tx.id}`}>
            {lifecycle(data, tx).map((entry) => (
              <li key={entry.key} className="relative">
                <span aria-hidden="true" className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary" />
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{entry.title}</p>
                  <StatusBadge status={{ label: formatDateTime(entry.at), tone: entry.tone }} className="h-5" />
                </div>
                {entry.detail && <p className="text-xs break-words text-muted-foreground">{entry.detail}</p>}
              </li>
            ))}
            {tx.status === "pending_verification" && <li className="text-xs text-muted-foreground">Waiting for an independent officer. You cannot approve your own collections.</li>}
          </ol>
        </TabsContent>
        <TabsContent value="acknowledgment" className="mt-4 flex flex-col gap-3">
          <AcknowledgmentDocument details={ack} institution={data.settings.institutionDisplayName} />
          {tab === "acknowledgment" && <AcknowledgmentPrintCopy details={ack} institution={data.settings.institutionDisplayName} />}
          <Button variant="secondary" className="self-start" onClick={() => window.print()}>
            <Printer aria-hidden="true" /> Print acknowledgment
          </Button>
        </TabsContent>
      </Tabs>

      {receipt && (
        <Link to={`${routes.receipt}?view=${receipt.id}`} className={cn(buttonVariants({ variant: "secondary" }), "self-start")}>
          <ReceiptText aria-hidden="true" /> View approved receipt
        </Link>
      )}

      {correcting && <CorrectionDialog data={data} original={tx} onClose={() => setCorrecting(false)} />}
    </div>
  )
}

/** A new, linked submission replacing a rejected one. The original stays exactly as it was. */
function CorrectionDialog({ data, original, onClose }: { data: BankingDataset; original: Transaction; onClose: () => void }) {
  const now = useNow()
  const { pending, run } = useBankingAction()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  // One idempotency key for this correction, however many times "Submit" is pressed.
  const [submissionId] = useState(createSubmissionId)
  const [draft, setDraft] = useState<CollectionDraft>({
    type: original.type as CollectionDraft["type"],
    accountId: original.accountId,
    loanId: original.loanId ?? "",
    amount: pesewasToDecimal(original.amount),
    collectedAt: toDateTimeInputValue(original.collectedAt ?? original.createdAt),
    method: original.collectionMethod ?? "cash",
    notes: original.notes,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const collectorId = getIndex(data).collectorByUserId.get(userId)?.id ?? ""

  async function submit() {
    const { input, amountError } = draftToInput(draft, { clientSubmissionId: submissionId, customerId: original.customerId, assignmentId: original.assignmentId })
    const local = input ? validateCollection(data, collectorId, input, Date.now(), original) : { fields: {}, scope: null }
    const fields = { ...local.fields, ...(amountError ? { amount: amountError } : {}) }
    if (!input || local.scope || Object.keys(fields).length) {
      setErrors(fields)
      setFormError(local.scope)
      return
    }
    const result = await run((s) => s.submitCorrectedCollection(original.id, input), { title: "Corrected collection submitted", description: "It awaits a new independent review." }, { toastError: false })
    if (result.ok) onClose()
    else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title={`Correct ${original.id}`}
      description={`Creates a new submission linked to ${original.id}. The rejected record, its amount of ${formatGhs(original.amount)} and the reviewer's reason are preserved. Customer, type, loan and visit stay the same.`}
      submitLabel="Submit for new review"
      pendingLabel="Submitting…"
      pending={pending}
      error={formError}
      onSubmit={() => void submit()}
    >
      <p className="rounded-lg border border-border bg-surface px-3 py-2 text-sm">
        <span className="font-semibold">Reviewer’s instructions:</span> {original.reviewReason ?? "None recorded."}
      </p>
      <CollectionFields data={data} customerId={original.customerId} draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} errors={errors} allowedTypes={[draft.type as Exclude<CollectionDraft["type"], "">]} lockType lockLoan now={now} />
    </FormDialog>
  )
}
