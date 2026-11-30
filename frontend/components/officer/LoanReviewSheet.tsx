import { useState } from "react"
import { BadgeCheck, Banknote, ExternalLink, Flag, Hand, MessageSquarePlus, Undo2, XCircle } from "lucide-react"
import { Link } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { TextareaField } from "@/components/dashboard/FormFields"
import { usePortal } from "@/components/dashboard/portal"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RepaymentScheduleTable } from "@/components/dashboard/RepaymentScheduleTable"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { RecordHistory } from "@/components/dashboard/RecordHistory"
import { ApproveDialog, EscalateDialog, RejectDialog } from "@/components/officer/ReviewDialogs"
import { WorkflowChecks } from "@/components/officer/WorkflowChecks"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { CUSTOMER_STATUS, LOAN_STATUS, REVIEW_STANDING, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { buildRepaymentSchedule, DISBURSED_STATUSES, LOAN_ASSUMPTIONS, maskAccountNumber, monthlyInstalment, projectedSchedule } from "@/lib/banking-rules"
import { accountBalance, activeDisbursement, customerKycProgress, customerName, getIndex, loanPosition, userName } from "@/lib/banking-selectors"
import { disbursementRequestChecks, firstFailure, loanApprovalChecks, loanDecisionChecks, reviewStanding } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Loan } from "@/src/types/banking.types"

export type LoanTab = "appraisal" | "schedule" | "repayments" | "notes" | "history"

/**
 * Loan appraisal and decision interface. Approval and disbursement are
 * separate: approving moves no money, and a disbursement request creates a
 * pending posting that a different officer must verify.
 */
export function LoanReviewSheet({ loanId, onClose, defaultTab = "appraisal" }: { loanId: string | null; onClose: () => void; defaultTab?: LoanTab }) {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const loan = loanId ? getIndex(data).loansById.get(loanId) : undefined
  const disbursement = loan ? activeDisbursement(data, loan.id) : undefined
  return (
    <DetailSheet
      open={loanId !== null}
      onClose={onClose}
      size="lg"
      title={loan ? `Loan ${loan.id}` : "Loan"}
      description={loan ? `${customerName(data, loan.customerId)} · ${loan.purpose}` : undefined}
      badges={
        loan && (
          <>
            <StatusBadge status={LOAN_STATUS[loan.status]} />
            {loan.status === "pending_review" && <StatusBadge status={REVIEW_STANDING[reviewStanding(loan.recordedBy, loan.assignedReviewerId, userId)]} />}
            {loan.escalated && <StatusBadge status={{ label: "Escalated", tone: "danger" }} />}
            {loan.status === "approved" && disbursement && <StatusBadge status={{ label: "Disbursement pending verification", tone: "info" }} />}
          </>
        )
      }
    >
      {loan ? <LoanBody key={loan.id} data={data} loan={loan} defaultTab={defaultTab} /> : <RecordNotFound label="Loan" />}
    </DetailSheet>
  )
}

function LoanBody({ data, loan, defaultTab }: { data: BankingDataset; loan: Loan; defaultTab: LoanTab }) {
  const now = useNow()
  const routes = usePortal().recordRoutes
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { pending, run } = useBankingAction()
  const [dialog, setDialog] = useState<"approve" | "reject" | "return" | "escalate" | "disburse" | null>(null)
  const [note, setNote] = useState("")
  const [noteError, setNoteError] = useState<string | undefined>()

  const index = getIndex(data)
  const customer = index.customersById.get(loan.customerId)
  const account = index.accountsById.get(loan.accountId)
  const position = loanPosition(data, loan, now)
  const disbursed = DISBURSED_STATUSES.includes(loan.status)
  const schedule = disbursed ? buildRepaymentSchedule(loan, position.repaid, now) : projectedSchedule(loan, now)
  const repayments = data.transactions.filter((t) => t.loanId === loan.id).sort((a, b) => b.createdAt - a.createdAt)
  const disbursement = activeDisbursement(data, loan.id)
  const standing = reviewStanding(loan.recordedBy, loan.assignedReviewerId, userId)
  const isPendingReview = loan.status === "pending_review"
  const approvalChecks = isPendingReview ? loanApprovalChecks(data, loan, userId, now) : []
  const disbursementChecks = loan.status === "approved" ? disbursementRequestChecks(data, loan) : []
  const approvalBlocker = firstFailure(approvalChecks)
  const decisionBlocker = isPendingReview ? firstFailure(loanDecisionChecks(data, loan, userId)) : null
  const disbursementBlocker = firstFailure(disbursementChecks)
  const otherLoans = (index.loansByCustomer.get(loan.customerId) ?? []).filter((l) => l.id !== loan.id)
  const kyc = customer ? customerKycProgress(customer) : { done: 0, total: 4 }

  const summary = [
    { label: "Loan", value: loan.id },
    { label: "Customer", value: customerName(data, loan.customerId) },
    { label: "Principal", value: formatGhs(loan.principal) },
    { label: "Terms", value: `${(loan.annualRateBps / 100).toFixed(2)}% flat · ${loan.termMonths} months · ${formatGhs(monthlyInstalment(loan))}/month` },
    { label: "Repayment account", value: maskAccountNumber(account?.accountNumber ?? "") },
  ]

  async function addNote() {
    const result = await run((s) => s.addLoanNote(loan.id, note), "Review note added", { toastError: false })
    if (result.ok) {
      setNote("")
      setNoteError(undefined)
    } else setNoteError(result.error.fields?.note ?? result.error.message)
  }

  return (
    <div className="flex flex-col gap-5">
      {(isPendingReview || loan.status === "approved") && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex flex-wrap gap-2">
            {isPendingReview && standing === "unassigned" && (
              <Button variant="secondary" disabled={pending} onClick={() => void run((s) => s.claimReview("loan", loan.id), `${loan.id} is now assigned to you`)}>
                {pending ? <Spinner aria-hidden="true" /> : <Hand aria-hidden="true" />} Claim review
              </Button>
            )}
            {isPendingReview && (
              <>
                <Button onClick={() => setDialog("approve")} disabled={approvalBlocker !== null}>
                  <BadgeCheck aria-hidden="true" /> Approve
                </Button>
                <Button variant="destructive" onClick={() => setDialog("reject")} disabled={decisionBlocker !== null}>
                  <XCircle aria-hidden="true" /> Reject
                </Button>
                <Button variant="secondary" onClick={() => setDialog("return")} disabled={decisionBlocker !== null}>
                  <Undo2 aria-hidden="true" /> Return for correction
                </Button>
                <Button variant="secondary" onClick={() => setDialog("escalate")} disabled={loan.escalated}>
                  <Flag aria-hidden="true" /> {loan.escalated ? "Escalated" : "Escalate"}
                </Button>
              </>
            )}
            {loan.status === "approved" &&
              (disbursement ? (
                <Link to={`/officer/verification?view=${disbursement.id}`} className={buttonVariants({ variant: "secondary" })}>
                  <ExternalLink aria-hidden="true" /> Open disbursement {disbursement.id}
                </Link>
              ) : (
                <Button onClick={() => setDialog("disburse")} disabled={disbursementBlocker !== null}>
                  <Banknote aria-hidden="true" /> Request disbursement
                </Button>
              ))}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {isPendingReview
              ? approvalBlocker
                ? `Approval unavailable: ${approvalBlocker.detail}`
                : "Approval records the decision only. Funds move after a separately verified disbursement."
              : disbursement
                ? `Disbursement ${disbursement.id} awaits verification by an officer other than ${userName(data, disbursement.initiatedBy)}.`
                : disbursementBlocker
                  ? `Disbursement unavailable: ${disbursementBlocker.detail}`
                  : "Requesting disbursement creates a pending posting to the borrower's account. A different officer must verify it."}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Principal" value={formatGhs(loan.principal)} />
        <MiniStat label="Total payable" value={formatGhs(position.totalPayable)} />
        <MiniStat label={disbursed ? "Outstanding" : "Monthly instalment"} value={formatGhs(disbursed ? position.outstanding : monthlyInstalment(loan))} />
        <MiniStat label={disbursed ? "Arrears" : "Term"} value={disbursed ? formatGhs(position.arrears) : `${loan.termMonths} months`} />
      </div>

      <Tabs defaultValue={defaultTab}>
        <ScrollableTabsList>
          <TabsTrigger value="appraisal">Appraisal</TabsTrigger>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="repayments">Postings ({repayments.length})</TabsTrigger>
          <TabsTrigger value="notes">Notes ({loan.reviewNotes.length})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </ScrollableTabsList>

        <TabsContent value="appraisal" className="mt-4 flex flex-col gap-4">
          {approvalChecks.length > 0 && <WorkflowChecks checks={approvalChecks} label={`Appraisal checks for ${loan.id}`} />}
          {disbursementChecks.length > 0 && <WorkflowChecks checks={disbursementChecks} label={`Disbursement eligibility for ${loan.id}`} />}
          <DetailList
            items={[
              { label: "Customer", value: <RecordLink to={routes.customer} id={loan.customerId}>{customerName(data, loan.customerId)}</RecordLink> },
              { label: "Customer status · KYC", value: customer ? `${CUSTOMER_STATUS[customer.status].label} · ${kyc.done}/${kyc.total} checklist items` : "Missing" },
              { label: "Repayment account", value: account ? <RecordLink to={routes.account} id={account.id}>{`${maskAccountNumber(account.accountNumber)} · ${account.status}`}</RecordLink> : "Missing" },
              { label: "Approved account balance", value: account ? formatGhs(accountBalance(data, account.id)) : "—" },
              { label: "Purpose", value: loan.purpose },
              { label: "Flat annual rate · term", value: `${(loan.annualRateBps / 100).toFixed(2)}% · ${loan.termMonths} months` },
              { label: "Recorded by (maker)", value: `${userName(data, loan.recordedBy)} · ${formatDateTime(loan.appliedAt)}` },
              { label: "Reviewer", value: loan.decidedBy ? `${userName(data, loan.decidedBy)} · ${formatDateTime(loan.decidedAt!)}` : loan.assignedReviewerId ? `Assigned to ${userName(data, loan.assignedReviewerId)}` : "Not yet assigned" },
              { label: "Disbursed", value: loan.disbursedAt ? formatDate(loan.disbursedAt) : "Not disbursed" },
              ...(loan.decisionReason ? [{ label: "Decision note", value: loan.decisionReason, wide: true }] : []),
            ]}
          />
          <section>
            <h3 className="mb-2 text-sm font-semibold">Other loans for this customer ({otherLoans.length})</h3>
            <SimpleList
              empty="No other loans."
              items={otherLoans.map((l) => ({
                key: l.id,
                primary: <RecordLink to={routes.loan} id={l.id} mono>{l.id}</RecordLink>,
                secondary: `${formatGhs(l.principal)} · arrears ${formatGhs(loanPosition(data, l, now).arrears)}`,
                trailing: <StatusBadge status={LOAN_STATUS[l.status]} />,
              }))}
            />
          </section>
          <DemoNotice title="Demo lending assumptions">Flat-interest demonstration terms only. No official Nkrankwanta Community Bank lending policy, credit score or affordability model is applied.</DemoNotice>
        </TabsContent>

        <TabsContent value="schedule" className="mt-4 flex flex-col gap-3">
          {!disbursed && <p className="text-xs text-muted-foreground">Projected schedule as if disbursed today. The actual schedule starts from the verified disbursement date.</p>}
          <RepaymentScheduleTable schedule={schedule} caption={`Repayment schedule for ${loan.id}`} projected={!disbursed} />
          {disbursed && (
            <p className="text-xs text-muted-foreground">
              Repaid {formatGhs(position.repaid)}: outstanding principal {formatGhs(position.outstandingPrincipal)}, remaining interest {formatGhs(position.remainingInterest)}.
            </p>
          )}
          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
            {LOAN_ASSUMPTIONS.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </TabsContent>

        <TabsContent value="repayments" className="mt-4">
          <SimpleList
            empty="No postings recorded for this loan."
            items={repayments.map((t) => ({
              key: t.id,
              primary: <RecordLink to={routes.transaction} id={t.id} mono>{t.id}</RecordLink>,
              secondary: `${TRANSACTION_TYPE[t.type]} · ${formatDateTime(t.createdAt)} · ${userName(data, t.initiatedBy)}`,
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }))}
          />
        </TabsContent>

        <TabsContent value="notes" className="mt-4 flex flex-col gap-3">
          <SimpleList
            empty="No review notes yet."
            items={loan.reviewNotes.map((n) => ({ key: n.id, primary: <span className="text-sm whitespace-normal">{n.text}</span>, secondary: `${userName(data, n.authorId)} · ${formatDateTime(n.at)}` }))}
          />
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!pending) void addNote()
            }}
          >
            <TextareaField label="Add a review note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} error={noteError} description="Notes are audited and never change the loan terms." />
            <Button type="submit" variant="secondary" className="self-end" disabled={pending || !note.trim()}>
              {pending ? <Spinner aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />} Add note
            </Button>
          </form>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <RecordHistory data={data} ids={[loan.id, ...repayments.filter((t) => t.type === "loan_disbursement").map((t) => t.id)]} />
        </TabsContent>
      </Tabs>

      <ApproveDialog
        open={dialog === "approve"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Approve loan ${loan.id}?`}
        description="Confirm the application details. You are the independent reviewer; the recording administrator cannot approve their own entry."
        summary={summary}
        effect="Approval moves no money. The loan waits for a disbursement posting that a second officer must verify."
        confirmLabel="Approve loan"
        noteLabel="Decision note (optional)"
        onConfirm={async (text) => {
          const result = await run((s) => s.approveLoan(loan.id, text), `${loan.id} approved`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
      <RejectDialog
        open={dialog === "reject"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Reject loan ${loan.id}?`}
        description="The application is closed. The recording administrator is notified with your reason."
        onConfirm={async (reason) => {
          const result = await run((s) => s.rejectLoan(loan.id, reason), `${loan.id} rejected`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message, field: result.error.fields?.reason }
        }}
      />
      <RejectDialog
        open={dialog === "return"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Return ${loan.id} for correction?`}
        description="The application goes back to draft so the recording administrator can correct and resubmit it. It then needs a fresh review."
        confirmLabel="Return to draft"
        pendingLabel="Returning…"
        reasonLabel="What must be corrected"
        destructive={false}
        onConfirm={async (reason) => {
          const result = await run((s) => s.returnLoanForCorrection(loan.id, reason), `${loan.id} returned for correction`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message, field: result.error.fields?.reason }
        }}
      />
      <EscalateDialog
        open={dialog === "escalate"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Escalate ${loan.id}?`}
        description="The application stays pending and is flagged as urgent. No decision is made."
        onConfirm={async (category, reason) => {
          const result = await run((s) => s.escalateApproval("loan", loan.id, reason, category), `${loan.id} escalated`, { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
      <ApproveDialog
        open={dialog === "disburse"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Request disbursement of ${loan.id}?`}
        description="This records a pending disbursement posting. It does not move funds by itself."
        summary={summary}
        effect={`A pending credit of ${formatGhs(loan.principal)} to the borrower's account is created. An officer other than you must verify it before the balance changes and the schedule starts.`}
        confirmLabel="Record disbursement request"
        pendingLabel="Recording…"
        noteLabel="Disbursement note (optional)"
        onConfirm={async (text) => {
          const result = await run((s) => s.requestLoanDisbursement(loan.id, text), "Disbursement recorded — awaiting independent verification", { toastError: false })
          return result.ok ? { ok: true } : { ok: false, message: result.error.message }
        }}
      />
    </div>
  )
}
