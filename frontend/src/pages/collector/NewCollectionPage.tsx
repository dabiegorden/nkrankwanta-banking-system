import { useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, CheckCircle2, CircleAlert, CloudOff, Eye, LayoutDashboard, Printer, RefreshCw, RotateCcw, Search, Send } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { acknowledgmentForQueued, acknowledgmentForTransaction, type AcknowledgmentDetails } from "@/components/collector/acknowledgment"
import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { draftToInput, emptyDraft, type CollectionDraft } from "@/components/collector/collection-draft"
import { CollectionFields } from "@/components/collector/CollectionFields"
import { collectorIdFor } from "@/components/collector/collector-portal"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { CheckboxField, SelectField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { ACCOUNT_TYPE, ASSIGNMENT_PURPOSE, COLLECTION_METHOD, CUSTOMER_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { collectorCustomerIds, getIndex } from "@/lib/banking-selectors"
import { assignmentWorkBlocker, COLLECTOR_TRANSACTION_TYPES, PURPOSE_COLLECTION_TYPES, validateCollection } from "@/lib/banking-workflow"
import { formatDateTime, formatGhs, fromDateTimeInputValue } from "@/lib/format"
import { cn, createSubmissionId, matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import { useOfflineQueueStore } from "@/src/stores/offlineQueueStore"
import type { BankingDataset, CollectionInput, FieldAssignment } from "@/src/types/banking.types"

type Step = 1 | 2 | 3 | 4
const STEPS = ["Customer", "Details", "Review", "Result"] as const
type Outcome = { kind: "submitted"; details: AcknowledgmentDetails; txId: string } | { kind: "queued"; details: AcknowledgmentDetails }

/** Open visits for a customer that can take a collection today. */
function eligibleAssignments(data: BankingDataset, collectorId: string, customerId: string, now: number): FieldAssignment[] {
  return data.assignments
    .filter((a) => a.collectorId === collectorId && a.customerId === customerId && !assignmentWorkBlocker(a, now) && PURPOSE_COLLECTION_TYPES[a.purpose].length > 0)
    .sort((a, b) => a.scheduledFor - b.scheduledFor)
}

/** Draft defaults for a visit: its collection type and, for repayments, the customer's only open loan. */
function draftFor(data: BankingDataset, assignment: FieldAssignment | undefined, now: number): CollectionDraft {
  if (!assignment) return emptyDraft(now)
  const type = PURPOSE_COLLECTION_TYPES[assignment.purpose][0] ?? ""
  const draft = emptyDraft(now, type)
  if (type === "loan_repayment") {
    const loans = (getIndex(data).loansByCustomer.get(assignment.customerId) ?? []).filter((l) => ["disbursed", "active", "overdue"].includes(l.status))
    if (loans.length === 1) return { ...draft, loanId: loans[0].id, accountId: loans[0].accountId }
  }
  return draft
}

export function NewCollectionPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const online = useOnlineStatus()
  const simulatedOffline = useOfflineQueueStore((s) => s.offline[userId] ?? false)
  const enqueue = useOfflineQueueStore((s) => s.enqueue)
  const { pending, run } = useBankingAction()
  const [params] = useSearchParams()
  const collectorId = collectorIdFor(data, userId) ?? ""
  const offline = simulatedOffline || !online

  // Quick links can open the form for a visit (?assignment=) or a customer (?customer=).
  const [initial] = useState(() => {
    const assignment = data.assignments.find((a) => a.id === params.get("assignment") && a.collectorId === collectorId)
    const customerId = assignment?.customerId ?? params.get("customer") ?? ""
    const valid = collectorCustomerIds(data, collectorId).has(customerId)
    return { customerId: valid ? customerId : "", assignmentId: valid && assignment && !assignmentWorkBlocker(assignment, now) ? assignment.id : "", assignment: valid ? assignment : undefined }
  })
  const [step, setStep] = useState<Step>(initial.customerId ? 2 : 1)
  const [submissionId, setSubmissionId] = useState(createSubmissionId)
  const [customerId, setCustomerId] = useState(initial.customerId)
  const [assignmentId, setAssignmentId] = useState(initial.assignmentId)
  const [draft, setDraft] = useState<CollectionDraft>(() => draftFor(data, initial.assignmentId ? initial.assignment : undefined, now))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [customerQuery, setCustomerQuery] = useState("")

  const index = getIndex(data)
  const customer = customerId ? index.customersById.get(customerId) : undefined
  const assignments = customerId ? eligibleAssignments(data, collectorId, customerId, now) : []
  const assignment = assignments.find((a) => a.id === assignmentId)
  const allowedTypes = assignment ? PURPOSE_COLLECTION_TYPES[assignment.purpose] : COLLECTOR_TRANSACTION_TYPES

  function reset() {
    setStep(1)
    setSubmissionId(createSubmissionId())
    setCustomerId("")
    setAssignmentId("")
    setDraft(emptyDraft(Date.now()))
    setErrors({})
    setFormError(null)
    setConfirmed(false)
    setOutcome(null)
  }

  function chooseCustomer(id: string) {
    const first = eligibleAssignments(data, collectorId, id, now)[0]
    setCustomerId(id)
    setAssignmentId(first?.id ?? "")
    setDraft(draftFor(data, first, now))
    setErrors({})
    setFormError(null)
    setStep(2)
  }

  /** Builds the service input and runs the shared validation rules on this device first. */
  function prepare(): CollectionInput | null {
    const { input, amountError } = draftToInput(draft, { clientSubmissionId: submissionId, customerId, assignmentId: assignmentId || null })
    const local = input ? validateCollection(data, collectorId, input, Date.now()) : { fields: { type: "Select a collection type." }, scope: null }
    const fields = { ...local.fields, ...(amountError ? { amount: amountError } : {}) }
    setErrors(fields)
    setFormError(local.scope)
    return input && !local.scope && Object.keys(fields).length === 0 ? input : null
  }

  async function submit() {
    const input = prepare()
    if (!input) {
      setStep(2)
      return
    }
    if (offline) {
      const record = enqueue({ kind: "collection", ownerId: userId, datasetGeneratedAt: data.meta.generatedAt, payload: input })
      if (record.kind === "collection") setOutcome({ kind: "queued", details: acknowledgmentForQueued(data, record, collectorId) })
      setStep(4)
      return
    }
    const result = await run((s) => s.submitCollection(input), { title: "Collection submitted", description: "Pending independent verification." }, { toastError: false })
    if (result.ok) {
      setOutcome({ kind: "submitted", txId: result.data.transaction.id, details: acknowledgmentForTransaction(data, result.data.transaction) })
      setStep(4)
    } else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
      if (result.error.fields) setStep(2)
    }
  }

  return (
    <>
      <PageHeader title="New Collection" description="Record a deposit or loan repayment collected from one of your customers. Every collection is submitted for independent verification by a bank officer before it counts." />
      <Stepper step={step} />

      {offline && step < 4 && (
        <Alert>
          <CloudOff aria-hidden="true" />
          <AlertTitle>{simulatedOffline ? "Simulated offline mode is on" : "This device is offline"}</AlertTitle>
          <AlertDescription>
            The collection will be saved on this device as an UNSYNCHRONIZED record. It reaches the verification queue only after you synchronize. <Link to="/collector/sync" className="underline">Open the offline queue</Link>.
          </AlertDescription>
        </Alert>
      )}
      {formError && step < 4 && (
        <Alert variant="destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        {step === 1 && <CustomerStep data={data} now={now} collectorId={collectorId} query={customerQuery} onQuery={setCustomerQuery} onChoose={chooseCustomer} />}

        {step === 2 && customer && (
          <SectionCard title={`Collection details · ${customer.fullName}`} description={`${customer.id} · ${customer.area}`}>
            <form
              noValidate
              className="flex flex-col gap-5"
              onSubmit={(e) => {
                e.preventDefault()
                if (prepare()) setStep(3)
              }}
            >
              <SelectField
                label="Related field assignment"
                value={assignmentId}
                onChange={(e) => {
                  const next = assignments.find((a) => a.id === e.target.value)
                  setAssignmentId(e.target.value)
                  setDraft((d) => ({ ...draftFor(data, next, now), amount: d.amount, collectedAt: d.collectedAt, method: d.method, notes: d.notes }))
                }}
                placeholder="No assignment (unscheduled collection)"
                options={assignments.map((a) => ({ value: a.id, label: `${a.id} · ${ASSIGNMENT_PURPOSE[a.purpose]} · expected ${formatGhs(a.expectedAmount)}` }))}
                error={errors.assignmentId}
                description={assignments.length ? "Linking a visit submits it; the visit completes when the collection is approved." : "No open collection visit today for this customer. You may still record a collection for your own customer."}
              />
              <CollectionFields data={data} customerId={customer.id} draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} errors={errors} allowedTypes={allowedTypes} now={now} />
              {errors.clientSubmissionId && <p className="text-sm text-[#F87171]">{errors.clientSubmissionId}</p>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button type="button" variant="secondary" size="lg" onClick={() => setStep(1)}>
                  <ArrowLeft aria-hidden="true" /> Change customer
                </Button>
                <Button type="submit" size="lg">
                  Review collection <ArrowRight aria-hidden="true" />
                </Button>
              </div>
            </form>
          </SectionCard>
        )}

        {step === 3 && customer && (
          <SectionCard title="Review collection" description="Check every detail with the customer before submitting.">
            <div className="flex flex-col gap-5">
              <ReviewSummary data={data} customerName={customer.fullName} collectorName={data.users.find((u) => u.id === userId)?.displayName ?? "—"} draft={draft} assignment={assignment} />
              <CheckboxField
                checked={confirmed}
                onCheckedChange={setConfirmed}
                label="I confirm these details are correct and the money was received from the customer."
                description="Submitting creates a pending record for independent verification. It does not change any balance."
              />
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button type="button" variant="secondary" size="lg" onClick={() => setStep(2)} disabled={pending}>
                  <ArrowLeft aria-hidden="true" /> Edit details
                </Button>
                <Button type="button" size="lg" disabled={!confirmed || pending} onClick={() => void submit()}>
                  {pending ? <Spinner aria-hidden="true" /> : offline ? <CloudOff aria-hidden="true" /> : <Send aria-hidden="true" />}
                  {pending ? "Submitting…" : offline ? "Save to offline queue" : "Submit for verification"}
                </Button>
              </div>
            </div>
          </SectionCard>
        )}

        {step === 4 && outcome && <ResultStep data={data} outcome={outcome} onAnother={reset} />}
      </div>
    </>
  )
}

function Stepper({ step }: { step: Step }) {
  return (
    <ol className="mx-auto grid w-full max-w-3xl grid-cols-4 gap-2" aria-label="Collection steps">
      {STEPS.map((label, i) => {
        const n = (i + 1) as Step
        const state = n < step ? "done" : n === step ? "current" : "todo"
        return (
          <li key={label} aria-current={state === "current" ? "step" : undefined} className="flex flex-col items-center gap-1.5 text-center">
            <span
              className={cn(
                "flex size-9 items-center justify-center rounded-full border text-sm font-bold tabular-nums",
                state === "done" && "border-success/50 bg-success/15 text-success",
                state === "current" && "border-primary bg-primary text-primary-foreground",
                state === "todo" && "border-border bg-elevated text-muted-foreground"
              )}
            >
              {state === "done" ? <CheckCircle2 aria-hidden="true" className="size-4" /> : n}
            </span>
            <span className={cn("text-xs", state === "current" ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {label}
              <span className="sr-only">{state === "done" ? " (completed)" : state === "current" ? " (current step)" : ""}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function CustomerStep({ data, now, collectorId, query, onQuery, onChoose }: { data: BankingDataset; now: number; collectorId: string; query: string; onQuery: (q: string) => void; onChoose: (id: string) => void }) {
  const list = useMemo(() => {
    const scope = collectorCustomerIds(data, collectorId)
    const index = getIndex(data)
    return data.customers
      .filter((c) => scope.has(c.id) && matchesQuery(query, c.fullName, c.id, c.area, ...(index.accountsByCustomer.get(c.id) ?? []).map((a) => a.accountNumber)))
      .map((c) => ({ customer: c, visits: eligibleAssignments(data, collectorId, c.id, now), accounts: (index.accountsByCustomer.get(c.id) ?? []).filter((a) => a.status === "active") }))
      .sort((a, b) => b.visits.length - a.visits.length || a.customer.fullName.localeCompare(b.customer.fullName))
  }, [data, collectorId, query, now])

  return (
    <SectionCard title="Select customer" description="Only customers assigned to you are listed. Customers with a visit due today appear first.">
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Search assigned customers</span>
          <InputGroup className="h-11">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput type="search" value={query} autoComplete="off" placeholder="Name, reference or account number" onChange={(e) => onQuery(e.target.value)} className="text-base" />
          </InputGroup>
        </label>
        {list.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">No matching customers in your workload.</p>
        ) : (
          <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto pr-1" aria-label="Your customers">
            {list.slice(0, 40).map(({ customer, visits, accounts }) => {
              const disabled = customer.status === "suspended" || accounts.length === 0
              return (
                <li key={customer.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChoose(customer.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3 text-left outline-none hover:border-primary/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{customer.fullName}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {customer.id} · {customer.area} · {accounts.map((a) => `${maskAccountNumber(a.accountNumber)} ${ACCOUNT_TYPE[a.type]}`).join(", ") || "no active account"}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {visits.length > 0 && <StatusBadge status={{ label: `${visits.length} visit due`, tone: "primary" }} />}
                      {customer.status !== "active" && <StatusBadge status={CUSTOMER_STATUS[customer.status]} />}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </SectionCard>
  )
}

function ReviewSummary({ data, customerName: name, collectorName, draft, assignment }: { data: BankingDataset; customerName: string; collectorName: string; draft: CollectionDraft; assignment: FieldAssignment | undefined }) {
  const account = getIndex(data).accountsById.get(draft.accountId)
  const rows: [string, string][] = [
    ["Customer", name],
    ["Account", account ? `${maskAccountNumber(account.accountNumber)} · ${ACCOUNT_TYPE[account.type]}` : "—"],
    ...(draft.loanId ? [["Loan", draft.loanId] as [string, string]] : []),
    ["Collector", collectorName],
    ["Collection type", draft.type ? TRANSACTION_TYPE[draft.type] : "—"],
    ["Method", COLLECTION_METHOD[draft.method]],
    ["Related assignment", assignment ? `${assignment.id} · ${ASSIGNMENT_PURPOSE[assignment.purpose]}` : "None"],
    ["Collected at", formatDateTime(fromDateTimeInputValue(draft.collectedAt))],
    ["Notes", draft.notes.trim() || "—"],
  ]
  const { input } = draftToInput(draft, { clientSubmissionId: "review-only", customerId: "", assignmentId: null })
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-primary/40 bg-primary/8 p-4 text-center">
        <p className="text-xs text-muted-foreground">Amount to submit</p>
        <p className="font-heading text-4xl font-extrabold tabular-nums">{input ? formatGhs(input.amount) : "—"}</p>
      </div>
      <dl className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1 bg-surface px-3.5 py-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-sm font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ResultStep({ data, outcome, onAnother }: { data: BankingDataset; outcome: Outcome; onAnother: () => void }) {
  const queued = outcome.kind === "queued"
  const tx = outcome.kind === "submitted" ? getIndex(data).txById.get(outcome.txId) : undefined
  const details = tx ? acknowledgmentForTransaction(data, tx) : outcome.details
  return (
    <section aria-labelledby="result-heading" className="flex flex-col gap-5">
      <div role="status" className={cn("flex flex-col items-center gap-2 rounded-2xl border p-6 text-center", queued ? "border-warning/40 bg-warning/8" : "border-info/40 bg-info/8")}>
        {queued ? <CloudOff aria-hidden="true" className="size-10 text-warning" /> : <CheckCircle2 aria-hidden="true" className="size-10 text-info" />}
        <h2 id="result-heading" className="text-xl font-extrabold">
          {queued ? "Saved on this device — not yet submitted" : "Submitted for verification"}
        </h2>
        {queued ? (
          <p className="max-w-lg text-sm text-subtle-foreground">This record is UNSYNCHRONIZED. It has not reached the verification queue and has no transaction reference yet. Synchronize from the offline queue when you are back online.</p>
        ) : (
          <>
            <p className="font-mono text-lg font-bold text-primary">{details.transactionId}</p>
            <StatusBadge status={{ label: "Pending verification", tone: "info" }} />
            <p className="max-w-lg text-sm text-subtle-foreground">
              This collection has been submitted for independent verification. It has not yet been approved. Submitted {details.submittedAt ? formatDateTime(details.submittedAt) : ""}.
            </p>
          </>
        )}
      </div>
      <AcknowledgmentDocument details={details} institution={data.settings.institutionDisplayName} />
      <AcknowledgmentPrintCopy details={details} institution={data.settings.institutionDisplayName} />
      <DemoNotice title="Acknowledgment, not a receipt">An approved receipt is issued automatically, once, only after a bank officer approves the collection.</DemoNotice>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="secondary" size="lg" onClick={() => window.print()}>
          <Printer aria-hidden="true" /> Print acknowledgment
        </Button>
        {queued ? (
          <Link to="/collector/sync" className={buttonVariants({ size: "lg" })}>
            <RefreshCw aria-hidden="true" /> Open offline queue
          </Link>
        ) : (
          <Link to={`/collector/transactions?view=${details.transactionId}`} className={buttonVariants({ size: "lg" })}>
            <Eye aria-hidden="true" /> View Transaction
          </Link>
        )}
        <Button variant="secondary" size="lg" onClick={onAnother}>
          <RotateCcw aria-hidden="true" /> Record another collection
        </Button>
        <Link to="/collector/dashboard" className={buttonVariants({ size: "lg", variant: "secondary" })}>
          <LayoutDashboard aria-hidden="true" /> Return to Dashboard
        </Link>
      </div>
    </section>
  )
}
