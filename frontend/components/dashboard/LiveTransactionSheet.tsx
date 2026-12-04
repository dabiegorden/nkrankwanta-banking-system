import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { CheckCircle2, CircleX, Hand, Printer, Undo2, UserRoundCheck } from "lucide-react"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, SelectField, TextareaField } from "@/components/dashboard/FormFields"
import { LiveAcknowledgment } from "@/components/dashboard/LiveCollectionSheet"
import { ReceiptView, ReceiptViewPrintCopy } from "@/components/dashboard/ReceiptDocument"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { COLLECTION_METHOD, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { adminUsersService } from "@/src/services/admin-users.service"
import type { ApiResult } from "@/src/services/api-client"
import { INSTITUTION } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { LEDGER_ACCOUNT_LABELS, transactionsService as api, type FinancialReceipt, type TransactionRecord } from "@/src/services/transactions.service"
import { useAuthStore } from "@/src/stores/authStore"

/** A decision changes the transaction, field work, balances and dashboards. */
const FINANCIAL_KEYS = [queryKeys.transactions.all, queryKeys.field.all, queryKeys.operations, queryKeys.accounts.all, queryKeys.self.accounts, queryKeys.collectors.all, queryKeys.loans.all] as const

const when = (iso: string | null | undefined) => (iso ? formatDateTime(Date.parse(iso)) : "—")

function receiptRows(r: FinancialReceipt): [string, string][] {
  return [
    ["Receipt reference", r.reference],
    ["Transaction reference", r.transactionReference],
    ["Customer", `${r.customerName} (${r.customerReference})`],
    ["Account", r.accountNumberMasked],
    ["Transaction type", `${r.typeLabel}${r.method ? ` · ${r.methodLabel}` : ""}`],
    ...(r.loanReference
      ? ([
          ["Loan", r.loanReference],
          ["Applied to principal", formatGhs(r.principalPesewas ?? 0)],
          ["Applied to interest", formatGhs(r.interestPesewas ?? 0)],
        ] as [string, string][])
      : []),
    ["Collected", when(r.collectedAt)],
    ["Approved", when(r.approvedAt)],
    ["Verification", r.verifiedBy],
    ["Journal", r.journalReference],
    ...(r.collectorName ? ([["Collected by", r.collectorName]] as [string, string][]) : []),
    ["Issued", when(r.issuedAt)],
  ]
}

/** Final financial receipt with a print-only copy. A reversed transaction keeps its original receipt, clearly marked. */
export function LiveReceipt({ receiptId, own = false }: { receiptId: string; own?: boolean }) {
  const query = useQuery({ queryKey: queryKeys.transactions.receipt(receiptId), queryFn: () => unwrap(own ? api.myReceipt(receiptId) : api.receipt(receiptId)) })
  if (query.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>The receipt could not be loaded</AlertTitle>
        <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
      </Alert>
    )
  if (!query.data) return <Skeleton role="status" aria-label="Loading receipt" className="h-72 w-full" />
  const r = query.data.receipt
  const props = {
    institution: INSTITUTION,
    reference: r.reference,
    amount: r.amountPesewas,
    reversed: r.reversed,
    rows: receiptRows(r),
    reversalNote: r.reversed ? `This transaction was reversed by ${r.reversalReference} on ${when(r.reversedAt)}. This original receipt is kept for the historical record and no longer represents funds held.` : null,
    footer: `${r.notice}. Amounts are verified ledger postings of an academic prototype.`,
  }
  return (
    <div className="flex flex-col gap-3">
      <ReceiptView {...props} />
      <ReceiptViewPrintCopy {...props} />
      <Button variant="secondary" onClick={() => window.print()} className="self-start print:hidden">
        <Printer aria-hidden="true" /> Print receipt
      </Button>
    </div>
  )
}

type Dialog = "approve" | "reject" | "assign" | "reversal" | null

/**
 * Transaction detail for staff and Collectors with the review workflow:
 * Bank Officers claim, approve (explicit confirmation) or reject (reason,
 * optional correction request); Administrators assign reviewers and request
 * reversals. The server re-checks every permission and state.
 */
export function LiveTransactionSheet({ transactionId, onClose, onOpen }: { transactionId: string | null; onClose: () => void; onOpen?: (id: string) => void }) {
  const role = useAuthStore((s) => s.user?.role)
  const userId = useAuthStore((s) => s.user?.id)
  const query = useQuery({ queryKey: queryKeys.transactions.detail(transactionId ?? ""), queryFn: () => unwrap(api.get(transactionId!)), enabled: Boolean(transactionId) })
  const { run, isPending } = useApiAction(FINANCIAL_KEYS)
  const { handleError } = useReauthentication()
  const [dialog, setDialog] = useState<Dialog>(null)
  const t = query.data?.transaction
  const pending = t?.status === "pending_verification"
  const officer = role === "bank_officer"
  const admin = role === "administrator"
  const mayDecide = Boolean(t && officer && pending && t.initiatedBy !== userId && (!t.assignedReviewerId || t.assignedReviewerId === userId))
  // Loan disbursements and repayments are never reversed in this phase (the server refuses them too).
  const reversible = Boolean(t && admin && t.status === "approved" && (t.type === "field_collection" || t.type === "deposit") && (!t.reversalId || t.reversalStatus === "rejected"))

  async function act<T>(request: () => Promise<ApiResult<T>>, success: string): Promise<boolean> {
    const result = await run(request)
    if (!result.ok) {
      if (!handleError(result.error)) toast.add({ title: "Action not completed", description: result.error.message, type: "error" })
      return false
    }
    toast.add({ title: success, type: "success" })
    return true
  }

  return (
    <DetailSheet
      open={Boolean(transactionId)}
      onClose={onClose}
      size="lg"
      title={t ? `${t.typeLabel} ${t.reference}` : "Transaction"}
      description="Only independently approved transactions post to the ledger. Pending and rejected amounts never change a balance."
      badges={t && <StatusBadge status={TRANSACTION_STATUS[t.status]} />}
      actions={
        t && (
          <>
            {officer && pending && !t.assignedReviewerId && t.initiatedBy !== userId && (
              <Button size="sm" variant="secondary" disabled={isPending} onClick={() => void act(() => api.claim(t.id), "Review claimed")}>
                <Hand aria-hidden="true" /> Claim review
              </Button>
            )}
            {mayDecide && (
              <>
                <Button size="sm" onClick={() => setDialog("approve")}>
                  <CheckCircle2 aria-hidden="true" /> Approve
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDialog("reject")}>
                  <CircleX aria-hidden="true" /> Reject
                </Button>
              </>
            )}
            {admin && pending && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>
                <UserRoundCheck aria-hidden="true" /> {t.assignedReviewerId ? "Reassign reviewer" : "Assign reviewer"}
              </Button>
            )}
            {reversible && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("reversal")}>
                <Undo2 aria-hidden="true" /> Request reversal
              </Button>
            )}
            {role === "collector" && t.status === "rejected" && t.correctionRequested && !t.correctedByReference && (
              <Link
                className={buttonVariants({ size: "sm" })}
                to={`/collector/collections/new?correct=${encodeURIComponent(t.id)}${t.assignmentId ? `&assignment=${encodeURIComponent(t.assignmentId)}` : ""}`}
              >
                Submit correction
              </Link>
            )}
          </>
        )
      }
    >
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The transaction could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!t && !query.isError && <Skeleton role="status" aria-label="Loading transaction" className="h-60 w-full" />}
      {t && query.data && (
        <div className="flex flex-col gap-5">
          {officer && pending && t.initiatedBy === userId && (
            <Alert>
              <AlertTitle>You submitted this transaction</AlertTitle>
              <AlertDescription>Another Bank Officer must verify it.</AlertDescription>
            </Alert>
          )}
          <DetailList
            items={[
              { label: t.direction === "debit" ? "Amount (debit)" : "Amount", value: <span className="font-heading text-lg font-bold tabular-nums">{formatGhs(t.amountPesewas)}</span> },
              { label: "Status", value: TRANSACTION_STATUS[t.status].label },
              { label: "Customer", value: `${t.customerName} (${t.customerReference})` },
              { label: "Account", value: t.accountNumberMasked },
              { label: "Type", value: `${t.typeLabel}${t.collectionMethod ? ` · ${COLLECTION_METHOD[t.collectionMethod]}` : ""}` },
              ...(t.loanReference ? [{ label: "Loan", value: t.loanReference }] : []),
              { label: "Submitted by", value: t.collectorName ?? t.initiatedByName ?? "—" },
              { label: "Collected (reported)", value: when(t.collectedAt) },
              { label: "Received by the bank", value: when(t.submittedAt) },
              { label: "Field visit", value: [t.assignmentReference, t.visitReference].filter(Boolean).join(" · ") || "—" },
              { label: "Reviewer", value: t.assignedReviewerName ?? "Unassigned" },
              ...(t.reviewedAt ? [{ label: "Decided", value: `${t.reviewedByName ?? "—"} · ${when(t.reviewedAt)}` }] : []),
              ...(t.notes ? [{ label: t.type === "reversal" ? "Reversal reason" : "Notes", value: t.notes, wide: true }] : []),
              ...(t.reviewReason ? [{ label: t.status === "rejected" ? "Rejection reason" : "Review notes", value: t.reviewReason, wide: true }] : []),
              ...(t.correctionInstructions ? [{ label: "Correction instructions", value: t.correctionInstructions, wide: true }] : []),
            ]}
          />

          {(t.correctsReference || t.correctedByReference || t.reversesReference || t.reversalReference) && (
            <SectionCard title="Linked transactions" headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {t.correctsReference && <LinkedItem label="Corrects rejected" reference={t.correctsReference} id={t.correctsTransactionId} onOpen={onOpen} />}
                {t.correctedByReference && <LinkedItem label="Corrected by" reference={t.correctedByReference} id={t.correctedById} onOpen={onOpen} />}
                {t.reversesReference && <LinkedItem label="Reverses" reference={t.reversesReference} id={t.reversesTransactionId} onOpen={onOpen} />}
                {t.reversalReference && <LinkedItem label={`Reversal (${t.reversalStatus ? TRANSACTION_STATUS[t.reversalStatus].label.toLowerCase() : "—"})`} reference={t.reversalReference} id={t.reversalId} onOpen={onOpen} />}
              </ul>
            </SectionCard>
          )}

          {query.data.loan && (
            <SectionCard title={`Loan ${query.data.loan.reference}`} headingLevel={3}>
              <DetailList
                items={[
                  { label: "Outstanding principal", value: formatGhs(query.data.loan.outstandingPrincipalPesewas) },
                  { label: "Remaining interest", value: formatGhs(query.data.loan.remainingInterestPesewas) },
                  { label: "Total obligation", value: formatGhs(query.data.loan.outstandingPesewas) },
                  { label: "Arrears", value: formatGhs(query.data.loan.arrearsPesewas) },
                  ...(query.data.loan.proposedAllocation
                    ? [
                        {
                          label: "Proposed allocation",
                          value: `${formatGhs(query.data.loan.proposedAllocation.principalPesewas)} principal · ${formatGhs(query.data.loan.proposedAllocation.interestPesewas)} interest (instalment ${query.data.loan.proposedAllocation.installments.join(", ")})`,
                          wide: true,
                        },
                      ]
                    : []),
                ]}
              />
              <p className="mt-2 text-xs text-muted-foreground">Figures from approved allocations only. The allocation is recalculated when you approve, in case another repayment was approved meanwhile.</p>
            </SectionCard>
          )}

          {query.data.validation && pending && (
            <SectionCard title="Validation results" headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {query.data.validation.map((c) => (
                  <li key={c.id} className="flex items-center gap-2">
                    {c.ok ? <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> : <CircleX aria-hidden="true" className="size-4 text-destructive" />}
                    <span>{c.label}</span>
                    <span className="sr-only">{c.ok ? "passed" : "failed"}</span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}

          {query.data.journal && (
            <SectionCard title={`Ledger journal ${query.data.journal.reference}`} headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {query.data.journal.postings.map((p) => (
                  <li key={p.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {p.direction === "debit" ? "Debit" : "Credit"} · {LEDGER_ACCOUNT_LABELS[p.ledgerAccount]}
                    </span>
                    <span className="tabular-nums">{formatGhs(p.amountPesewas)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">Posted {when(query.data.journal.postedAt)}. Simplified academic ledger; balanced and append-only.</p>
            </SectionCard>
          )}

          {t.receiptId && <LiveReceipt receiptId={t.receiptId} />}
          {!t.receiptId && t.channel === "field" && <LiveAcknowledgment collectionId={t.id} />}

          {query.data.events && query.data.events.length > 0 && (
            <SectionCard title="Review history" headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {query.data.events.map((e) => (
                  <li key={e.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {e.action.replace(/[._]/g, " ")} · {e.actorName ?? e.actorRole}
                      {e.result !== "success" ? ` · ${e.result}` : ""}
                    </span>
                    <span className="text-xs text-muted-foreground">{when(e.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
        </div>
      )}

      {t && (
        <>
          <ConfirmDialog
            open={dialog === "approve"}
            onOpenChange={(open) => setDialog(open ? "approve" : null)}
            title={`Approve ${t.reference}?`}
            description={
              t.type === "reversal"
                ? `This posts a compensating debit of ${formatGhs(t.amountPesewas)} to ${t.accountNumberMasked} and marks ${t.reversesReference} as reversed. It cannot be undone.`
                : t.type === "loan_disbursement"
                  ? `This disburses loan ${t.loanReference}: ${formatGhs(t.amountPesewas)} is credited to ${t.accountNumberMasked} and the repayment schedule starts today. It cannot be undone.`
                  : t.type === "loan_repayment"
                    ? `This applies ${formatGhs(t.amountPesewas)} to loan ${t.loanReference} (oldest instalment first), issues the final receipt and closes the field visit. The deposit account is not changed. It cannot be undone.`
                    : `This credits ${formatGhs(t.amountPesewas)} to ${t.accountNumberMasked}, issues the final receipt and closes the field visit. It cannot be undone.`
            }
            confirmLabel="Approve and post"
            onConfirm={() => act(() => api.approve(t.id, ""), "Transaction approved and posted")}
          />
          <RejectDialog open={dialog === "reject"} onOpenChange={(open) => setDialog(open ? "reject" : null)} transaction={t} act={act} />
          {admin && <AssignReviewerDialog open={dialog === "assign"} onOpenChange={(open) => setDialog(open ? "assign" : null)} transaction={t} act={act} />}
          <ConfirmDialog
            open={dialog === "reversal"}
            onOpenChange={(open) => setDialog(open ? "reversal" : null)}
            title={`Request reversal of ${t.reference}?`}
            description={`A separate pending reversal of the full ${formatGhs(t.amountPesewas)} is created. A Bank Officer must approve it before any balance changes; the original posting and receipt are kept.`}
            confirmLabel="Request reversal"
            destructive
            reasonLabel="Reason for the reversal"
            minReason={10}
            onConfirm={(reason) => act(() => api.requestReversal(t.id, reason), "Reversal requested for independent approval")}
          />
        </>
      )}
    </DetailSheet>
  )
}

function LinkedItem({ label, reference, id, onOpen }: { label: string; reference: string; id: string | null; onOpen?: (id: string) => void }) {
  return (
    <li className="flex flex-wrap justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      {id && onOpen ? (
        <button type="button" className="font-mono text-xs underline underline-offset-2" onClick={() => onOpen(id)}>
          {reference}
        </button>
      ) : (
        <span className="font-mono text-xs">{reference}</span>
      )}
    </li>
  )
}

type Act = <T>(request: () => Promise<ApiResult<T>>, success: string) => Promise<boolean>

function RejectDialog({ open, onOpenChange, transaction: t, act }: { open: boolean; onOpenChange: (open: boolean) => void; transaction: TransactionRecord; act: Act }) {
  const [reason, setReason] = useState("")
  const [correction, setCorrection] = useState(false)
  const [instructions, setInstructions] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const collection = t.type !== "reversal" && t.type !== "loan_disbursement"

  async function submit() {
    const next: Record<string, string> = {}
    if (reason.trim().length < 10) next.reason = "Enter at least 10 characters."
    if (correction && instructions.trim().length < 10) next.instructions = "Give the Collector correction instructions (at least 10 characters)."
    setErrors(next)
    if (Object.keys(next).length) return
    setPending(true)
    const done = await act(() => api.reject(t.id, { reason: reason.trim(), requestCorrection: correction, ...(correction ? { instructions: instructions.trim() } : {}) }), "Transaction rejected")
    setPending(false)
    if (done) {
      setReason("")
      setCorrection(false)
      setInstructions("")
      onOpenChange(false)
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reject ${t.reference}?`}
      description={
        collection
          ? "Nothing is posted and the original record is kept. The Collector sees your reason; the customer is told only that it could not be verified."
          : t.type === "loan_disbursement"
            ? "Nothing is disbursed. The loan returns to approved so a new disbursement can be requested."
            : "The reversal is not posted and the original transaction stays approved."
      }
      submitLabel="Reject"
      pendingLabel="Rejecting…"
      submitVariant="destructive"
      pending={pending}
      onSubmit={() => void submit()}
    >
      <div className="flex flex-col gap-4">
        <TextareaField label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} maxLength={500} />
        {collection && (
          <>
            <CheckboxField label="Ask the Collector for one corrected submission" checked={correction} onCheckedChange={(v) => setCorrection(v === true)} />
            {correction && (
              <TextareaField label="Correction instructions" required value={instructions} onChange={(e) => setInstructions(e.target.value)} error={errors.instructions} maxLength={500} />
            )}
          </>
        )}
      </div>
    </FormDialog>
  )
}

function AssignReviewerDialog({ open, onOpenChange, transaction: t, act }: { open: boolean; onOpenChange: (open: boolean) => void; transaction: TransactionRecord; act: Act }) {
  return (
    <ReviewerDialog
      open={open}
      onOpenChange={onOpenChange}
      reference={t.reference}
      makerId={t.initiatedBy}
      description="Only active Bank Officers with two-factor authentication who did not submit the transaction can review it."
      onAssign={(reviewerId) => act(() => api.assignReviewer(t.id, reviewerId), "Reviewer assigned")}
    />
  )
}

/** Chooses an eligible Bank Officer (active, 2FA, not the maker). Shared by transaction and loan reviews. */
export function ReviewerDialog({
  open,
  onOpenChange,
  reference,
  makerId,
  description,
  onAssign,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  reference: string
  makerId: string | undefined
  description: string
  onAssign: (reviewerId: string) => Promise<boolean>
}) {
  const officers = useQuery({
    queryKey: ["users", "active-officers"],
    queryFn: () => unwrap(adminUsersService.list({ page: 1, pageSize: 100, role: "bank_officer", status: "active" })),
    enabled: open,
  })
  const [reviewerId, setReviewerId] = useState("")
  const [error, setError] = useState<string | undefined>()
  const [pending, setPending] = useState(false)
  const options = (officers.data?.users ?? []).filter((u) => u.id !== makerId && u.twoFactorEnabled).map((u) => ({ value: u.id, label: u.name }))

  async function submit() {
    if (!reviewerId) return setError("Choose a Bank Officer.")
    setPending(true)
    const done = await onAssign(reviewerId)
    setPending(false)
    if (done) {
      setReviewerId("")
      onOpenChange(false)
    }
  }

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={`Assign a reviewer to ${reference}`} description={description} submitLabel="Assign" pending={pending} onSubmit={() => void submit()}>
      <SelectField label="Bank Officer" required value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} options={options} placeholder={officers.isLoading ? "Loading…" : "Choose a Bank Officer"} error={error ?? (officers.isError ? apiErrorOf(officers.error).message : undefined)} />
    </FormDialog>
  )
}
