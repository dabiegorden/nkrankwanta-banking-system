import { useState } from "react"
import { BadgeCheck, CameraOff, Flag, Hand, ReceiptText, XCircle } from "lucide-react"
import { Link } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailList, type DetailItem } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { usePortal } from "@/components/dashboard/portal"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { ApproveDialog, EscalateDialog, RejectDialog } from "@/components/officer/ReviewDialogs"
import { RecordHistory } from "@/components/dashboard/RecordHistory"
import { WorkflowChecks } from "@/components/officer/WorkflowChecks"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { ASSIGNMENT_PURPOSE, COLLECTION_METHOD, REVIEW_STANDING, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { correctionFor, firstFailure, postingEffect, reviewStanding, transactionApprovalChecks, transactionDecisionChecks } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatDuration, formatGhs } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

const CHANNEL: Record<Transaction["channel"], string> = { field: "Field collection", branch: "Branch counter", system: "System / administrative" }

/**
 * The transaction verification interface: details, shared validation checks,
 * recorded (fictional) evidence and history, with claim, approve, reject and
 * escalate actions that the service independently re-checks.
 */
export function TransactionReviewSheet({ txId, onClose }: { txId: string | null; onClose: () => void }) {
  const data = useBankingData()
  const tx = txId ? getIndex(data).txById.get(txId) : undefined
  return (
    <DetailSheet
      open={txId !== null}
      onClose={onClose}
      size="lg"
      title={tx ? `Transaction ${tx.id}` : "Transaction"}
      description={tx ? `${TRANSACTION_TYPE[tx.type]} · ${customerName(data, tx.customerId)}` : undefined}
      badges={tx && <ReviewBadges data={data} tx={tx} />}
    >
      {tx ? <ReviewBody key={tx.id} data={data} tx={tx} /> : <RecordNotFound label="Transaction" />}
    </DetailSheet>
  )
}

function ReviewBadges({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const pending = tx.status === "pending_verification"
  return (
    <>
      <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
      {pending && <StatusBadge status={REVIEW_STANDING[reviewStanding(tx.initiatedBy, tx.assignedReviewerId, userId)]} />}
      {tx.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
      {getIndex(data).receiptByTx.has(tx.id) && <StatusBadge status={{ label: "Receipt issued", tone: "success" }} />}
    </>
  )
}

function ReviewBody({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const now = useNow()
  const routes = usePortal().recordRoutes
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { pending: claiming, run } = useBankingAction()
  const [dialog, setDialog] = useState<"approve" | "reject" | "escalate" | null>(null)

  const index = getIndex(data)
  const account = index.accountsById.get(tx.accountId)
  const receipt = index.receiptByTx.get(tx.id)
  const isPending = tx.status === "pending_verification"
  const standing = reviewStanding(tx.initiatedBy, tx.assignedReviewerId, userId)
  const checks = isPending ? transactionApprovalChecks(data, tx, userId, now) : []
  const approvalBlocker = firstFailure(checks)
  const decisionBlocker = isPending ? firstFailure(transactionDecisionChecks(data, tx, userId)) : null
  const accountLabel = maskAccountNumber(account?.accountNumber ?? "")

  const summary: DetailItem[] = [
    { label: "Reference", value: tx.id },
    { label: "Amount", value: `${tx.direction === "debit" ? "−" : ""}${formatGhs(tx.amount)} (${tx.direction})` },
    { label: "Account", value: `${accountLabel} · ${customerName(data, tx.customerId)}` },
    { label: "Type", value: TRANSACTION_TYPE[tx.type] },
  ]

  async function claim() {
    await run((s) => s.claimReview("transaction", tx.id), `${tx.id} is now assigned to you`)
  }

  return (
    <div className="flex flex-col gap-5">
      {isPending && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-2">
            {standing === "unassigned" && (
              <Button variant="secondary" onClick={() => void claim()} disabled={claiming}>
                {claiming ? <Spinner aria-hidden="true" /> : <Hand aria-hidden="true" />} Claim review
              </Button>
            )}
            <Button onClick={() => setDialog("approve")} disabled={approvalBlocker !== null}>
              <BadgeCheck aria-hidden="true" /> Approve
            </Button>
            <Button variant="destructive" onClick={() => setDialog("reject")} disabled={decisionBlocker !== null}>
              <XCircle aria-hidden="true" /> Reject
            </Button>
            <Button variant="secondary" onClick={() => setDialog("escalate")} disabled={tx.escalated}>
              <Flag aria-hidden="true" /> {tx.escalated ? "Escalated" : "Escalate"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {approvalBlocker ? (
              <>
                <span className="font-semibold text-[#F87171]">Approval unavailable:</span> {approvalBlocker.detail}
              </>
            ) : (
              "All blocking checks pass. Approval posts the amount, issues any receipt and records the decision in one step."
            )}
          </p>
        </div>
      )}

      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-xs text-muted-foreground">{tx.direction === "credit" ? "Credit" : "Debit"}</p>
        <p className="font-heading text-3xl font-extrabold tabular-nums">
          {tx.direction === "debit" ? "−" : ""}
          {formatGhs(tx.amount)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {isPending
            ? "Pending — not included in any balance until independently approved."
            : tx.status === "rejected"
              ? "Rejected — never affected any balance."
              : tx.status === "reversed"
                ? "Approved, then compensated by a linked reversal. The original record is preserved and both postings count, netting to zero."
                : "Approved posting. It can no longer be edited; corrections use a linked reversal."}
        </p>
      </div>

      <Tabs defaultValue="details">
        <ScrollableTabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="validation">Validation</TabsTrigger>
          <TabsTrigger value="evidence">Evidence</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </ScrollableTabsList>

        <TabsContent value="details" className="mt-4">
          <DetailList
            items={[
              { label: "Customer", value: <RecordLink to={routes.customer} id={tx.customerId}>{customerName(data, tx.customerId)}</RecordLink> },
              { label: "Account", value: <RecordLink to={routes.account} id={tx.accountId}>{`${accountLabel} · ${account ? account.status : "missing"}`}</RecordLink> },
              ...(tx.loanId ? [{ label: "Loan", value: <RecordLink to={routes.loan} id={tx.loanId} mono>{tx.loanId}</RecordLink> }] : []),
              { label: "Channel", value: CHANNEL[tx.channel] },
              { label: "Submitted by (maker)", value: `${userName(data, tx.initiatedBy)} · ${formatDateTime(tx.createdAt)}` },
              { label: "Collector", value: tx.collectorId ? <RecordLink to={routes.collector} id={tx.collectorId}>{collectorName(data, tx.collectorId)}</RecordLink> : "—" },
              {
                label: "Reviewer (checker)",
                value: tx.reviewedBy ? `${userName(data, tx.reviewedBy)} · ${formatDateTime(tx.reviewedAt!)}` : tx.assignedReviewerId ? `Assigned to ${userName(data, tx.assignedReviewerId)}` : "Not yet assigned",
              },
              { label: isPending ? "Waiting" : "Turnaround", value: formatDuration((tx.reviewedAt ?? now) - tx.createdAt) },
              ...(tx.reviewReason ? [{ label: tx.status === "rejected" ? "Rejection reason" : "Reviewer note", value: tx.reviewReason, wide: true }] : []),
              ...(tx.reversalOf ? [{ label: "Reverses", value: <RecordLink to={routes.transaction} id={tx.reversalOf} mono>{tx.reversalOf}</RecordLink> }] : []),
              ...(tx.reversedBy ? [{ label: "Reversed by", value: <RecordLink to={routes.transaction} id={tx.reversedBy} mono>{tx.reversedBy}</RecordLink> }] : []),
              ...(tx.collectedAt ? [{ label: "Collected in the field", value: `${formatDateTime(tx.collectedAt)}${tx.collectionMethod ? ` · ${COLLECTION_METHOD[tx.collectionMethod]}` : ""}` }] : []),
              ...(tx.correctionOf ? [{ label: "Corrects rejected", value: <RecordLink to={routes.transaction} id={tx.correctionOf} mono>{tx.correctionOf}</RecordLink> }] : []),
              ...(correctionFor(data, tx.id) ? [{ label: "Corrected by", value: <RecordLink to={routes.transaction} id={correctionFor(data, tx.id)!.id} mono>{correctionFor(data, tx.id)!.id}</RecordLink> }] : []),
              ...(tx.batchId ? [{ label: "Reconciliation batch", value: <RecordLink to={routes.reconciliation} id={tx.batchId} mono>{tx.batchId}</RecordLink> }] : []),
              {
                label: "Receipt",
                value: receipt ? (
                  <RecordLink to={routes.receipt} id={receipt.id}>{`${receipt.id} · issued ${formatDateTime(receipt.issuedAt)}${tx.status === "reversed" ? " · voided by reversal" : ""}`}</RecordLink>
                ) : (
                  "None (issued only for approved collections, deposits and repayments)"
                ),
                wide: true,
              },
            ]}
          />
        </TabsContent>

        <TabsContent value="validation" className="mt-4 flex flex-col gap-3">
          {isPending ? (
            <>
              <WorkflowChecks checks={checks} label={`Validation results for ${tx.id}`} />
              {postingEffect(data, tx, now) && <p className="text-xs text-muted-foreground">If approved: {postingEffect(data, tx, now)}</p>}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              This transaction was {tx.status === "reversed" ? "approved and later reversed" : tx.status} by {userName(data, tx.reviewedBy)}. Decided records are immutable, so no further validation applies.
            </p>
          )}
        </TabsContent>

        <TabsContent value="evidence" className="mt-4 flex flex-col gap-4">
          <EvidencePanel data={data} tx={tx} />
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <RecordHistory data={data} ids={[tx.id, ...(tx.reversalOf ? [tx.reversalOf] : []), ...(tx.reversedBy ? [tx.reversedBy] : []), ...(tx.correctionOf ? [tx.correctionOf] : [])]} />
        </TabsContent>
      </Tabs>

      {receipt && (
        <Link to={`${routes.receipt}?view=${receipt.id}`} className={cn(buttonVariants({ variant: "secondary" }), "self-start")}>
          <ReceiptText aria-hidden="true" /> View receipt
        </Link>
      )}

      <ApproveDialog
        open={dialog === "approve"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Approve ${tx.id}?`}
        description="Confirm the details. Approval is final: the record becomes immutable and can only be corrected by a separately approved reversal."
        summary={summary}
        effect={postingEffect(data, tx, now) || undefined}
        confirmLabel="Approve transaction"
        onConfirm={async (note) => {
          const result = await run((s) => s.approveTransaction(tx.id, note), `${tx.id} approved`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
      <RejectDialog
        open={dialog === "reject"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Reject ${tx.id}?`}
        description={`${formatGhs(tx.amount)} for ${customerName(data, tx.customerId)} will not be posted. ${tx.type === "reversal" ? "The original transaction stays approved." : tx.type === "loan_disbursement" ? "The loan stays approved; a new disbursement can be requested." : "No balance changes."}`}
        correctionLabel={tx.type === "reversal" || tx.type === "loan_disbursement" ? undefined : "Request a corrected resubmission from the maker"}
        onConfirm={async (reason, requestCorrection) => {
          const result = await run((s) => s.rejectTransaction(tx.id, reason, { requestCorrection }), `${tx.id} rejected`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message, field: result.error.fields?.reason }
        }}
      />
      <EscalateDialog
        open={dialog === "escalate"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Escalate ${tx.id}?`}
        description="The item stays pending and is flagged as urgent. No financial decision is made."
        onConfirm={async (category, reason) => {
          const result = await run((s) => s.escalateApproval("transaction", tx.id, reason, category), `${tx.id} escalated`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
    </div>
  )
}

function EvidencePanel({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const routes = usePortal().recordRoutes
  const index = getIndex(data)
  const assignment = tx.assignmentId ? index.assignmentsById.get(tx.assignmentId) : undefined
  const original = tx.reversalOf ? index.txById.get(tx.reversalOf) : undefined
  const loan = tx.loanId ? index.loansById.get(tx.loanId) : undefined
  return (
    <>
      <DemoNotice title="Recorded evidence only">
        <span className="inline-flex gap-1.5">
          <CameraOff aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          This prototype captures no GPS location, photograph, signature or identity check. The evidence below is the fictional record entered by the maker.
        </span>
      </DemoNotice>
      <DetailList items={[{ label: "Maker's notes", value: tx.notes || "No notes recorded.", wide: true }, { label: "Channel", value: CHANNEL[tx.channel] }, { label: "Recorded at", value: formatDateTime(tx.createdAt) }]} />
      {assignment && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">Field visit</h3>
          <DetailList
            items={[
              { label: "Assignment", value: <RecordLink to={routes.assignment} id={assignment.id} mono>{assignment.id}</RecordLink> },
              { label: "Purpose", value: ASSIGNMENT_PURPOSE[assignment.purpose] },
              { label: "Scheduled", value: formatDate(assignment.scheduledFor) },
              { label: "Expected vs recorded", value: `${formatGhs(assignment.expectedAmount)} expected · ${formatGhs(tx.amount)} recorded` },
              { label: "Instructions", value: assignment.instructions || "—", wide: true },
            ]}
          />
        </section>
      )}
      {original && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">Original transaction being reversed</h3>
          <DetailList
            items={[
              { label: "Original", value: <RecordLink to={routes.transaction} id={original.id} mono>{original.id}</RecordLink> },
              { label: "Status", value: TRANSACTION_STATUS[original.status].label },
              { label: "Amount", value: `${original.direction === "debit" ? "−" : ""}${formatGhs(original.amount)} ${TRANSACTION_TYPE[original.type].toLowerCase()}` },
              { label: "Approved", value: original.reviewedAt ? `${formatDateTime(original.reviewedAt)} by ${userName(data, original.reviewedBy)}` : "—" },
            ]}
          />
        </section>
      )}
      {loan && tx.type === "loan_disbursement" && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">Loan being disbursed</h3>
          <DetailList
            items={[
              { label: "Loan", value: <RecordLink to={routes.loan} id={loan.id} mono>{loan.id}</RecordLink> },
              { label: "Approved principal", value: formatGhs(loan.principal) },
              { label: "Approved by", value: loan.decidedAt ? `${userName(data, loan.decidedBy)} · ${formatDateTime(loan.decidedAt)}` : "—" },
              { label: "Purpose", value: loan.purpose },
            ]}
          />
        </section>
      )}
    </>
  )
}
