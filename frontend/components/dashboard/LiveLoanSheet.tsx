import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { Banknote, CheckCircle2, CircleX, Hand, Pencil, Send, Undo2, UserRoundCheck } from "lucide-react"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { ReviewerDialog } from "@/components/dashboard/LiveTransactionSheet"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { ACCOUNT_TYPE, COLLECTION_METHOD, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { parseCedisToPesewas, pesewasToDecimal } from "@/lib/banking-rules"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"
import { customerAccountsService } from "@/src/services/customer-accounts.service"
import { dueDay, formatRate, INSTALLMENT_STATUS, LIVE_LOAN_STATUS, LOAN_KEYS, loansService as api, type InstallmentRow, type LoanDetails, type LoanRecord, type LoanRepayment } from "@/src/services/loans.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

const when = (iso: string | null | undefined) => (iso ? formatDateTime(Date.parse(iso)) : "—")

/** Repayment schedule: instalment figures and status come from the server. */
export function LoanScheduleTable({ schedule, caption }: { schedule: InstallmentRow[]; caption: string }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Due</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Principal</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Interest</TableHead>
            <TableHead className="text-right">Instalment</TableHead>
            <TableHead className="text-right">Remaining</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {schedule.map((i) => (
            <TableRow key={i.number}>
              <TableCell className="tabular-nums">{i.number}</TableCell>
              <TableCell>{dueDay(i.dueDate)}</TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatGhs(i.principalPesewas)}</TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatGhs(i.interestPesewas)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatGhs(i.totalPesewas)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatGhs(i.remainingPesewas)}</TableCell>
              <TableCell>
                <StatusBadge status={INSTALLMENT_STATUS[i.status]} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** Terms and position of a loan; obligations count approved allocations only. */
function loanFigures(l: LoanRecord, schedule: LoanDetails["schedule"]) {
  const disbursed = l.status === "active" || l.status === "completed"
  return [
    { label: "Customer", value: `${l.customerName} (${l.customerReference})` },
    { label: "Designated account", value: `${l.accountNumberMasked} · ${ACCOUNT_TYPE[l.accountType as keyof typeof ACCOUNT_TYPE] ?? l.accountType}` },
    { label: "Purpose", value: l.purpose },
    { label: l.approvedPrincipalPesewas === null ? "Requested principal" : "Approved principal", value: <span className="font-heading text-lg font-bold tabular-nums">{formatGhs(l.approvedPrincipalPesewas ?? l.requestedPrincipalPesewas)}</span> },
    { label: "Interest", value: `${formatRate(l.annualRateBps)} a year, flat · ${l.termMonths} monthly instalment${l.termMonths === 1 ? "" : "s"}` },
    { label: "Total interest / payable", value: `${formatGhs(l.totalInterestPesewas)} / ${formatGhs(l.totalPayablePesewas)}` },
    ...(disbursed
      ? [
          { label: "Disbursed", value: dueDay(l.disbursedOn) },
          { label: "Repaid (approved)", value: `${formatGhs(l.repaidPesewas)} · ${formatGhs(l.repaidPrincipalPesewas)} principal, ${formatGhs(l.repaidInterestPesewas)} interest` },
          { label: "Outstanding", value: <span className="font-semibold tabular-nums">{formatGhs(l.outstandingPesewas)}</span> },
          { label: "Arrears", value: l.arrearsPesewas ? <span className="text-warning tabular-nums">{formatGhs(l.arrearsPesewas)} · {schedule.overdueInstallments} overdue</span> : "None" },
          { label: "Next due", value: schedule.nextDue ? `${dueDay(schedule.nextDue.dueDate)} · ${formatGhs(schedule.nextDue.remainingPesewas)}` : "—" },
          ...(l.pendingRepaymentPesewas ? [{ label: "Awaiting verification", value: `${formatGhs(l.pendingRepaymentPesewas)} (not yet applied)` }] : []),
        ]
      : []),
    ...(l.completedAt ? [{ label: "Completed", value: when(l.completedAt) }] : []),
  ]
}

function RepaymentList({ repayments, link }: { repayments: LoanRepayment[]; link: (r: LoanRepayment) => string | null }) {
  if (repayments.length === 0) return <p className="text-sm text-muted-foreground">No repayments recorded yet.</p>
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {repayments.map((r) => {
        const to = link(r)
        return (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2">
            <span className="flex flex-col">
              {to ? (
                <Link to={to} className="font-mono text-xs underline-offset-4 hover:underline">
                  {r.receiptReference ?? r.reference}
                </Link>
              ) : (
                <span className="font-mono text-xs">{r.receiptReference ?? r.reference}</span>
              )}
              <span className="text-xs text-muted-foreground">
                {when(r.collectedAt ?? r.submittedAt)}
                {r.method ? ` · ${COLLECTION_METHOD[r.method]}` : ""}
                {r.collectorName ? ` · ${r.collectorName}` : ""}
                {r.status === "approved" ? ` · ${formatGhs(r.principalPesewas)} principal, ${formatGhs(r.interestPesewas)} interest` : ""}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <span className="font-semibold tabular-nums">{formatGhs(r.amountPesewas)}</span>
              <StatusBadge status={TRANSACTION_STATUS[r.status]} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function LoanBody({ details, repaymentLink }: { details: LoanDetails; repaymentLink: (r: LoanRepayment) => string | null }) {
  const { loan: l, schedule } = details
  return (
    <>
      <DetailList items={loanFigures(l, schedule)} />
      <SectionCard
        title={schedule.projected ? "Projected repayment schedule" : "Repayment schedule"}
        description={schedule.projected ? "Indicative only. The schedule is fixed from the actual disbursement date." : "Repayments settle the oldest instalment first."}
        headingLevel={3}
      >
        <LoanScheduleTable schedule={schedule.schedule} caption={`Repayment schedule for loan ${l.reference}`} />
      </SectionCard>
      <SectionCard title="Repayments" description="Only approved repayments reduce what is owed. Final receipts are issued on approval." headingLevel={3}>
        <RepaymentList repayments={details.repayments} link={repaymentLink} />
      </SectionCard>
      <ul className="list-disc pl-5 text-xs text-muted-foreground">
        {details.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </>
  )
}

function LoadState({ query, label }: { query: { isError: boolean; error: unknown; data?: unknown }; label: string }) {
  if (query.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>The loan could not be loaded</AlertTitle>
        <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
      </Alert>
    )
  if (!query.data) return <Skeleton role="status" aria-label={label} className="h-72 w-full" />
  return null
}

type Dialog = "edit" | "submit" | "assign" | "approve" | "reject" | "return" | "disburse" | null

/**
 * Staff loan detail with the application workflow. Administrators edit and
 * submit drafts and assign reviewers; an independent Bank Officer claims and
 * decides; an approved loan is disbursed through a separately verified
 * transaction. The server re-checks every permission, state and amount.
 */
export function LiveLoanSheet({ loanId, onClose }: { loanId: string | null; onClose: () => void }) {
  const role = useAuthStore((s) => s.user?.role)
  const userId = useAuthStore((s) => s.user?.id)
  const query = useQuery({ queryKey: queryKeys.loans.detail(loanId ?? ""), queryFn: () => unwrap(api.get(loanId!)), enabled: Boolean(loanId) })
  const { run, isPending } = useApiAction(LOAN_KEYS)
  const { handleError } = useReauthentication()
  const [dialog, setDialog] = useState<Dialog>(null)
  const l = query.data?.loan
  const admin = role === "administrator"
  const officer = role === "bank_officer"
  const segment = admin ? "admin" : "officer"
  const reviewing = l?.status === "pending_review"
  const maker = Boolean(l && l.recordedBy === userId)
  const mayDecide = Boolean(l && officer && reviewing && !maker && (!l.assignedReviewerId || l.assignedReviewerId === userId))
  const dialogProps = (name: Exclude<Dialog, null>) => ({ open: dialog === name, onOpenChange: (open: boolean) => setDialog(open ? name : null) })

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
      open={Boolean(loanId)}
      onClose={onClose}
      size="lg"
      title={l ? `Loan ${l.reference}` : "Loan"}
      description="Approval moves no money. Disbursement and every repayment are separate transactions verified by an independent Bank Officer."
      badges={l && <StatusBadge status={LIVE_LOAN_STATUS[l.displayStatus]} />}
      actions={
        l && (
          <>
            {admin && l.status === "draft" && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setDialog("edit")}>
                  <Pencil aria-hidden="true" /> Edit draft
                </Button>
                <Button size="sm" onClick={() => setDialog("submit")}>
                  <Send aria-hidden="true" /> Submit for review
                </Button>
              </>
            )}
            {admin && reviewing && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>
                <UserRoundCheck aria-hidden="true" /> {l.assignedReviewerId ? "Reassign reviewer" : "Assign reviewer"}
              </Button>
            )}
            {officer && reviewing && !l.assignedReviewerId && !maker && (
              <Button size="sm" variant="secondary" disabled={isPending} onClick={() => void act(() => api.claim(l.id), "Review claimed")}>
                <Hand aria-hidden="true" /> Claim review
              </Button>
            )}
            {mayDecide && (
              <>
                <Button size="sm" onClick={() => setDialog("approve")}>
                  <CheckCircle2 aria-hidden="true" /> Approve
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDialog("return")}>
                  <Undo2 aria-hidden="true" /> Return
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDialog("reject")}>
                  <CircleX aria-hidden="true" /> Reject
                </Button>
              </>
            )}
            {(admin || officer) && l.status === "approved" && (
              <Button size="sm" onClick={() => setDialog("disburse")}>
                <Banknote aria-hidden="true" /> Request disbursement
              </Button>
            )}
          </>
        )
      }
    >
      <LoadState query={query} label="Loading loan" />
      {l && query.data && (
        <div className="flex flex-col gap-5">
          {officer && reviewing && maker && (
            <Alert>
              <AlertTitle>You recorded this application</AlertTitle>
              <AlertDescription>Another Bank Officer must review it.</AlertDescription>
            </Alert>
          )}
          {l.disbursement && l.status === "pending_disbursement" && (
            <Alert>
              <AlertTitle>Disbursement awaiting verification</AlertTitle>
              <AlertDescription>
                Transaction{" "}
                {l.disbursement.transactionId ? (
                  <Link className="font-mono underline underline-offset-4" to={`/${segment}/${officer ? "verification" : "transactions"}?view=${encodeURIComponent(l.disbursement.transactionId)}`}>
                    {l.disbursement.reference}
                  </Link>
                ) : (
                  <span className="font-mono">{l.disbursement.reference}</span>
                )}{" "}
                must be approved by a Bank Officer other than the requester before any money is credited.
              </AlertDescription>
            </Alert>
          )}
          <DetailList
            items={[
              { label: "Recorded by", value: `${l.recordedByName ?? "—"} · ${when(l.createdAt)}` },
              { label: "Submitted", value: when(l.submittedAt) },
              { label: "Reviewer", value: l.assignedReviewerName ?? "Unassigned" },
              ...(l.reviewedAt ? [{ label: "Decision", value: `${l.reviewDecision ?? "—"} · ${l.reviewedByName ?? "—"} · ${when(l.reviewedAt)}` }] : []),
              ...(l.decisionReason ? [{ label: l.reviewDecision === "returned" ? "Returned because" : "Reason", value: l.decisionReason, wide: true }] : []),
              ...(l.appraisalNotes ? [{ label: "Appraisal notes", value: l.appraisalNotes, wide: true }] : []),
            ]}
          />
          {query.data.checks && reviewing && (
            <SectionCard title="Eligibility checks" description="Re-checked by the server at approval." headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {query.data.checks.map((c) => (
                  <li key={c.id} className="flex items-center gap-2">
                    {c.ok ? <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> : <CircleX aria-hidden="true" className="size-4 text-destructive" />}
                    <span>{c.label}</span>
                    <span className="sr-only">{c.ok ? "passed" : "failed"}</span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          <LoanBody details={query.data} repaymentLink={(r) => `/${segment}/transactions?view=${encodeURIComponent(r.id)}`} />
          {query.data.events && query.data.events.length > 0 && (
            <SectionCard title="Workflow history" headingLevel={3}>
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

      {l && (
        <>
          {dialog === "edit" && <LoanFormDialog open onOpenChange={(open) => setDialog(open ? "edit" : null)} loan={l} />}
          <ConfirmDialog
            {...dialogProps("submit")}
            title={`Submit ${l.reference} for review?`}
            description="The application can no longer be edited unless a Bank Officer returns it. The customer is told it is under review."
            confirmLabel="Submit for review"
            onConfirm={() => act(() => api.submit(l.id), "Application submitted for review")}
          />
          {admin && (
            <ReviewerDialog
              {...dialogProps("assign")}
              reference={l.reference}
              makerId={l.recordedBy}
              description="Only active Bank Officers with two-factor authentication who did not record the application can review it."
              onAssign={(reviewerId) => act(() => api.assignReviewer(l.id, reviewerId), "Reviewer assigned")}
            />
          )}
          <ConfirmDialog
            {...dialogProps("approve")}
            title={`Approve ${l.reference}?`}
            description={`This approves ${formatGhs(l.requestedPrincipalPesewas)} at ${formatRate(l.annualRateBps)} for ${l.termMonths} months. No money moves: disbursement is a separate, independently verified transaction.`}
            confirmLabel="Approve application"
            reasonLabel="Appraisal notes (optional)"
            minReason={0}
            onConfirm={(notes) => act(() => api.approve(l.id, notes), "Loan approved")}
          />
          <ConfirmDialog
            {...dialogProps("return")}
            title={`Return ${l.reference} for correction?`}
            description="The application goes back to draft so the Administrator can correct and resubmit it."
            confirmLabel="Return to draft"
            reasonLabel="What needs correcting"
            minReason={10}
            onConfirm={(reason) => act(() => api.returnForCorrection(l.id, reason), "Application returned for correction")}
          />
          <ConfirmDialog
            {...dialogProps("reject")}
            title={`Reject ${l.reference}?`}
            description="The decision is final and recorded. The customer is told the application was not approved; your reason stays internal."
            confirmLabel="Reject application"
            destructive
            reasonLabel="Reason for rejection"
            minReason={10}
            onConfirm={(reason) => act(() => api.reject(l.id, reason), "Application rejected")}
          />
          <ConfirmDialog
            {...dialogProps("disburse")}
            title={`Request disbursement of ${l.reference}?`}
            description={`A pending disbursement of ${formatGhs(l.approvedPrincipalPesewas ?? l.requestedPrincipalPesewas)} to ${l.accountNumberMasked} is created. A different Bank Officer must verify it before the account is credited and the schedule starts.`}
            confirmLabel="Request disbursement"
            onConfirm={() => act(() => api.requestDisbursement(l.id), "Disbursement requested for verification")}
          />
        </>
      )}
    </DetailSheet>
  )
}

/** A customer's own loan: no internal notes, reviewer identities or reasons. */
export function LiveOwnLoanSheet({ loanId, onClose }: { loanId: string | null; onClose: () => void }) {
  const query = useQuery({ queryKey: queryKeys.loans.mineDetail(loanId ?? ""), queryFn: () => unwrap(api.myLoan(loanId!)), enabled: Boolean(loanId) })
  const l = query.data?.loan
  return (
    <DetailSheet
      open={Boolean(loanId)}
      onClose={onClose}
      size="lg"
      title={l ? `Loan ${l.reference}` : "Loan"}
      description="Figures count approved repayments only. Academic prototype record, not a bank statement."
      badges={l && <StatusBadge status={LIVE_LOAN_STATUS[l.displayStatus]} />}
    >
      <LoadState query={query} label="Loading loan" />
      {l && query.data && (
        <div className="flex flex-col gap-5">
          {l.status === "rejected" && (
            <Alert>
              <AlertTitle>Application not approved</AlertTitle>
              <AlertDescription>Please contact the bank for more information.</AlertDescription>
            </Alert>
          )}
          <LoanBody details={query.data} repaymentLink={(r) => (r.receiptId ? `/customer/receipts?view=${encodeURIComponent(r.receiptId)}` : null)} />
        </div>
      )}
    </DetailSheet>
  )
}

/** Rate input in percent with up to two decimals, converted to whole basis points. */
function parseRateBps(input: string): number | null {
  const text = input.trim()
  if (/^0+(\.0{1,2})?$/.test(text)) return 0
  return parseCedisToPesewas(text)
}

/**
 * Records a new application (optionally submitting it at once) or edits a
 * draft. The figures shown are the server's own preview; the request key
 * makes a retried creation idempotent.
 */
export function LoanFormDialog({ open, onOpenChange, loan }: { open: boolean; onOpenChange: (open: boolean) => void; loan?: LoanRecord }) {
  const { run, isPending } = useApiAction(LOAN_KEYS)
  const { handleError } = useReauthentication()
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID())
  const [search, setSearch] = useState("")
  const [customerId, setCustomerId] = useState(loan?.customerId ?? "")
  const [accountId, setAccountId] = useState(loan?.accountId ?? "")
  const [purpose, setPurpose] = useState(loan?.purpose ?? "")
  const [principal, setPrincipal] = useState(loan ? pesewasToDecimal(loan.requestedPrincipalPesewas) : "")
  const [rate, setRate] = useState(loan ? (loan.annualRateBps / 100).toFixed(2) : "")
  const [term, setTerm] = useState(loan ? String(loan.termMonths) : "")
  const [submitNow, setSubmitNow] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const customers = useQuery({
    queryKey: queryKeys.customers.list({ loanEligible: true, search }),
    queryFn: () => unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 50, search: search.trim() || undefined, status: "active", kycStatus: "verified", sort: "name" })),
    enabled: open && !loan,
  })
  const details = useQuery({ queryKey: queryKeys.customers.detail(customerId), queryFn: () => unwrap(customerAccountsService.getCustomer(customerId)), enabled: open && Boolean(customerId) })

  const principalPesewas = parseCedisToPesewas(principal.trim())
  const annualRateBps = parseRateBps(rate)
  const termMonths = /^\d{1,2}$/.test(term.trim()) ? Number(term.trim()) : null
  const terms = principalPesewas !== null && annualRateBps !== null && termMonths ? { principalPesewas, annualRateBps, termMonths } : null
  const preview = useQuery({ queryKey: ["loans", "preview", terms], queryFn: () => unwrap(api.preview(terms!)), enabled: open && Boolean(terms), retry: false })

  async function submit() {
    const next: Record<string, string> = {}
    if (!customerId) next.customerId = "Choose the customer."
    if (!accountId) next.accountId = "Choose the designated account."
    if (purpose.trim().length < 3) next.purpose = "Describe the purpose (at least 3 characters)."
    if (principalPesewas === null) next.principalPesewas = "Enter a valid cedi amount greater than 0.00."
    if (annualRateBps === null) next.annualRateBps = "Enter the annual rate as a percentage, e.g. 24.00."
    if (!termMonths) next.termMonths = "Enter the term in whole months."
    setErrors(next)
    setFormError(null)
    if (Object.keys(next).length || !terms) return
    const body = { customerId, accountId, purpose: purpose.trim(), ...terms }
    const result = loan ? await run(() => api.update(loan.id, body)) : await run(() => api.create({ ...body, submit: submitNow, requestKey }))
    if (!result.ok) {
      if (handleError(result.error)) return
      setFormError(result.error.message)
      if (result.error.fields) setErrors(result.error.fields)
      return
    }
    toast.add({ title: loan ? "Draft updated" : submitNow ? `Application ${result.data.loan.reference} submitted for review` : `Draft ${result.data.loan.reference} saved`, type: "success" })
    setRequestKey(crypto.randomUUID())
    onOpenChange(false)
  }

  const customerOptions = loan
    ? [{ value: loan.customerId, label: `${loan.customerName} · ${loan.customerReference}` }]
    : (customers.data?.customers ?? []).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.reference}` }))

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={loan ? `Edit draft ${loan.reference}` : "New loan application"}
      description="Flat interest on the principal; monthly instalments. A Bank Officer other than you must approve it, and nothing is disbursed by approval."
      submitLabel={loan ? "Save draft" : submitNow ? "Save and submit" : "Save draft"}
      pending={isPending}
      error={formError}
      onSubmit={() => void submit()}
    >
      <FormGrid>
        {!loan && <TextField label="Find customer" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or reference" autoComplete="off" description="Active customers with verified KYC only." />}
        <SelectField
          label="Customer"
          required
          value={customerId}
          disabled={Boolean(loan)}
          onChange={(e) => {
            setCustomerId(e.target.value)
            setAccountId("")
          }}
          placeholder={customers.isLoading ? "Loading…" : "Choose the customer"}
          options={customerOptions}
          error={errors.customerId ?? (customers.isError ? apiErrorOf(customers.error).message : undefined)}
        />
        <SelectField
          label="Designated account"
          required
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          placeholder={details.isLoading ? "Loading…" : "Choose the account"}
          options={(details.data?.accounts ?? []).map((a) => ({ value: a.id, label: `•••${a.accountNumber.slice(-4)} · ${ACCOUNT_TYPE[a.type]}${a.status !== "active" ? ` · ${a.status}` : ""}`, disabled: a.status !== "active" }))}
          error={errors.accountId}
          description="Disbursements are credited here. Only active accounts qualify."
        />
        <TextField label="Purpose" required maxLength={80} value={purpose} onChange={(e) => setPurpose(e.target.value)} error={errors.purpose} />
        <TextField label="Principal (GHS)" required inputMode="decimal" autoComplete="off" placeholder="0.00" value={principal} onChange={(e) => setPrincipal(e.target.value)} error={errors.principalPesewas} />
        <TextField label="Annual flat rate (%)" required inputMode="decimal" autoComplete="off" placeholder="24.00" value={rate} onChange={(e) => setRate(e.target.value)} error={errors.annualRateBps} />
        <TextField label="Term (months)" required inputMode="numeric" autoComplete="off" placeholder="6" value={term} onChange={(e) => setTerm(e.target.value)} error={errors.termMonths} />
      </FormGrid>
      {!loan && <CheckboxField className="mt-4" label="Submit for Bank Officer review now" description="Leave unticked to keep a draft you can edit." checked={submitNow} onCheckedChange={setSubmitNow} />}
      <div className="mt-4 rounded-lg border border-border bg-elevated p-3 text-sm" aria-live="polite">
        {!terms && <p className="text-muted-foreground">Enter the principal, rate and term to preview the schedule.</p>}
        {terms && preview.isError && <p className="text-destructive">{apiErrorOf(preview.error).message}</p>}
        {terms && preview.data && (
          <p>
            Total interest <span className="font-semibold tabular-nums">{formatGhs(preview.data.totalInterestPesewas)}</span> · total payable{" "}
            <span className="font-semibold tabular-nums">{formatGhs(preview.data.totalPayablePesewas)}</span> · {preview.data.schedule.length} instalments of about{" "}
            <span className="font-semibold tabular-nums">{formatGhs(preview.data.schedule[0]?.totalPesewas ?? 0)}</span>. Indicative: the schedule is fixed on disbursement.
          </p>
        )}
      </div>
    </FormDialog>
  )
}
