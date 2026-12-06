import { useState } from "react"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useSearchParams } from "react-router"
import {
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  CloudOff,
  Download,
  HandCoins,
  Hourglass,
  MapPinned,
  Printer,
  RefreshCw,
  RotateCw,
  TriangleAlert,
  Wifi,
  WifiOff,
} from "lucide-react"

import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { CashDeclaration } from "@/components/collector/CashDeclaration"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { LiveLatestNotifications } from "@/components/dashboard/LiveNotifications"
import { VisitDialog } from "@/components/dashboard/LiveAssignmentSheet"
import { LiveAcknowledgment } from "@/components/dashboard/LiveCollectionSheet"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useLiveList } from "@/hooks/use-live-list"
import { useNow } from "@/hooks/use-now"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { ACCOUNT_TYPE, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE, VISIT_OUTCOME, optionsOf } from "@/lib/banking-labels"
import { MAX_POSTING, parseCedisToPesewas } from "@/lib/banking-rules"
import { downloadCsv, toCsv } from "@/lib/csv"
import { formatDate, formatDateTime, formatGhs, fromDateTimeInputValue, toDateTimeInputValue } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { cn, matchesQuery } from "@/lib/utils"
import { customerAccountsService, type CustomerRecord } from "@/src/services/customer-accounts.service"
import {
  accraToday,
  FIELD_KEYS,
  fieldOperationsService as api,
  INSTITUTION,
  isCollectionVisit,
  isDue,
  LIVE_COLLECTION_TYPES,
  liveCsvName,
  unsynchronizedDetails,
  type AssignmentRecord,
  type CollectionPayload,
  type CollectionRecord,
  type LiveCollectionType,
} from "@/src/services/field-operations.service"
import { dueDay, loansService, LIVE_LOAN_STATUS } from "@/src/services/loans.service"
import { queryKeys } from "@/src/services/query-keys"
import { reconciliationService } from "@/src/services/reconciliation.service"
import { useAuthStore } from "@/src/stores/authStore"
import { isNetworkFailure, ownLiveQueue, refusalGuidance, unsynchronizedLiveCount, useLiveFieldQueueStore, type LiveQueuedRecord, type LiveQueueStatus } from "@/src/stores/liveFieldQueueStore"
import type { CollectionMethod } from "@/src/types/banking.types"

/*
 * Live Collector field pages (Phase 9B). Every record comes from the API and
 * is scoped to the signed-in Collector by the server. Device-only (offline)
 * records live in the separate live queue and are always shown as
 * UNSYNCHRONIZED until the bank confirms them.
 */

const scheduled = (iso: string) => formatDate(Date.parse(`${iso}T12:00:00Z`))

function OfflineBanner() {
  const online = useOnlineStatus()
  const userId = useAuthStore((s) => s.user?.id)
  const queued = useLiveFieldQueueStore((s) => unsynchronizedLiveCount(s.records, userId))
  if (online && queued === 0) return null
  return (
    <Alert className={online ? undefined : "border-warning/40 bg-warning/10"}>
      {online ? <CloudOff aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
      <AlertTitle>{online ? `${queued} record${queued === 1 ? "" : "s"} saved on this device only` : "You are offline"}</AlertTitle>
      <AlertDescription>
        {online ? "They have not been received by the bank. " : "New entries are saved on this device and sent when you reconnect. Nothing saved offline is received by the bank until synchronized. "}
        <Link to="/collector/sync" className="font-semibold underline">
          Open Sync
        </Link>
      </AlertDescription>
    </Alert>
  )
}

/* ------------------------------------------------------------- dashboard -- */

export function LiveCollectorDashboardPage() {
  const user = useAuthStore((s) => s.user)
  const today = accraToday()
  const summary = useQuery({ queryKey: queryKeys.field.daily({ date: today }), queryFn: () => unwrap(api.dailySummary({ date: today })) })
  const open = useQuery({ queryKey: queryKeys.field.assignments({ status: "open", pageSize: 8 }), queryFn: () => unwrap(api.listAssignments({ status: "open", pageSize: 8, sort: "scheduled" })) })
  const reconciliation = useQuery({ queryKey: queryKeys.reconciliation.summary, queryFn: () => unwrap(reconciliationService.summary()) })
  const s = summary.data
  return (
    <>
      <PageHeader
        title={`Hello, ${user?.displayName ?? "Collector"}`}
        description="Today's field work from bank records. Submitted collections are pending verification and are not yet credited."
        actions={
          <>
            <Link to="/collector/collections/new" className={buttonVariants({ size: "lg" })}>
              <HandCoins aria-hidden="true" /> New collection
            </Link>
            <Link to="/collector/visits" className={buttonVariants({ size: "lg", variant: "secondary" })}>
              <MapPinned aria-hidden="true" /> Record visit
            </Link>
          </>
        }
      />
      <OfflineBanner />
      {summary.isError && (
        <Alert variant="destructive">
          <AlertTitle>Today's summary could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(summary.error).message}</AlertDescription>
        </Alert>
      )}
      {!s && !summary.isError && <Skeleton role="status" aria-label="Loading today's summary" className="h-28 w-full" />}
      {s && (
        <StatGrid>
          <StatCard icon={CalendarCheck} label="Visits scheduled today" value={s.assignedVisits} hint={`${s.recordedVisits} recorded`} />
          <StatCard icon={HandCoins} accent="violet" label="Collections today" value={s.submittedCollections} hint={formatGhs(s.submittedPesewas)} />
          <StatCard icon={Hourglass} accent="info" label="Pending verification" value={formatGhs(s.pendingPesewas)} hint="Not yet credited" />
          <StatCard icon={TriangleAlert} accent="warning" label="Unsuccessful visits" value={s.unsuccessfulVisits} />
        </StatGrid>
      )}
      {reconciliation.data && (
        <p role="note" className="rounded-md border border-border bg-elevated px-3 py-2 text-sm">
          Cash declarations: {reconciliation.data.pendingReview} awaiting reconciliation · {reconciliation.data.discrepancy + reconciliation.data.escalated} with a difference · {reconciliation.data.matched + reconciliation.data.resolved} completed
          {reconciliation.data.undeclaredPastCollections > 0 ? ` · ${reconciliation.data.undeclaredPastCollections} earlier cash collection(s) not yet declared` : ""}.{" "}
          <Link to="/collector/daily-summary" className="underline underline-offset-4">
            Open Daily Summary
          </Link>
        </p>
      )}
      <SectionCard
        title="Open assignments"
        icon={ClipboardList}
        action={
          <Link to="/collector/assignments" className={buttonVariants({ variant: "link", size: "sm" })}>
            All assignments
          </Link>
        }
      >
        {open.data?.assignments.length ? (
          <ul className="flex flex-col gap-2">
            {open.data.assignments.map((a) => (
              <li key={a.id}>
                <Link to={`/collector/assignments?assignment=${a.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2.5 text-sm hover:border-input">
                  <span>
                    <span className="font-medium">{a.customerName}</span> · {ASSIGNMENT_PURPOSE[a.purpose]}
                    <span className="block text-xs text-muted-foreground">
                      {a.reference} · {scheduled(a.scheduledFor)} · {a.customerArea}
                    </span>
                  </span>
                  <StatusBadge status={ASSIGNMENT_STATUS[a.effectiveStatus]} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{open.isLoading ? "Loading…" : "No open assignments. New visits appear here and are emailed to you."}</p>
        )}
      </SectionCard>
      <LiveLatestNotifications />
    </>
  )
}

/* ---------------------------------------------------------------- visits -- */

export function LiveFieldVisitsPage() {
  const user = useAuthStore((s) => s.user)
  const { handleError } = useReauthentication()
  const [outcome, setOutcome] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [recording, setRecording] = useState(false)
  const list = useLiveList(
    ({ page, search }) => queryKeys.field.visits({ page, search, outcome, from, to }),
    ({ page, search }) => api.listVisits({ page, pageSize: 20, search, outcome: outcome || undefined, from: from || undefined, to: to || undefined }),
    (d) => d.visits,
    `${outcome}|${from}|${to}`
  )
  const customers = useQuery({
    queryKey: queryKeys.customers.list({ mine: true, pageSize: 100 }),
    queryFn: () => unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 100, sort: "name" })),
    enabled: recording,
  })
  const { state } = list
  return (
    <>
      <PageHeader
        title="Field Visits"
        description="Visits you recorded. The visit time is what you reported; “received” is when the bank recorded it. Money received is recorded with New Collection."
        actions={
          <Button size="lg" onClick={() => setRecording(true)}>
            <MapPinned aria-hidden="true" /> Record visit
          </Button>
        }
      />
      <OfflineBanner />
      <section aria-label="Visit list" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Visit reference or customer" />
          <SelectFilter label="Outcome" value={outcome} onChange={setOutcome} options={optionsOf(VISIT_OUTCOME)} allLabel="All outcomes" />
          <DateFilter label="Received from" value={from} onChange={setFrom} />
          <DateFilter label="Received to" value={to} onChange={setTo} />
        </div>
        <LiveListStatus state={state} noun="visits" icon={MapPinned} emptyDescription="Visits you record appear here." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <ul className="flex flex-col gap-2">
              {state.items.map((v) => (
                <li key={v.id} className="rounded-lg border border-border bg-elevated p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{v.customerName}</span> · <span className="font-mono text-xs">{v.reference}</span>
                      {v.assignmentReference && <span className="text-xs text-muted-foreground"> · {v.assignmentReference}</span>}
                    </span>
                    <StatusBadge status={VISIT_OUTCOME[v.outcome]} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Visited {formatDateTime(Date.parse(v.visitedAt))} · received {formatDateTime(Date.parse(v.recordedAt))}
                    {v.transactionReference ? ` · collection ${v.transactionReference}` : ""}
                  </p>
                  {v.notes && <p className="mt-1">{v.notes}</p>}
                  {v.reviewDecision && (
                    <p className="mt-1 text-xs">
                      Review ({v.reviewDecision}) by {v.reviewedByName}: {v.reviewNotes}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <LivePagination total={state.total} page={list.page} pageSize={20} noun="visits" onPage={list.setPage} />
          </>
        )}
      </section>
      <VisitDialog
        open={recording}
        onClose={() => setRecording(false)}
        userId={user?.id ?? ""}
        assignment={null}
        customer={null}
        customerOptions={(customers.data?.customers ?? []).map((c) => ({ id: c.id, reference: c.reference, label: `${c.fullName} · ${c.reference}` }))}
        onError={handleError}
      />
    </>
  )
}

/* ------------------------------------------------------- new collection -- */

type Step = 1 | 2 | 3 | 4
const STEPS = ["Customer", "Visit & account", "Amount", "Confirm"] as const
type Draft = { type: LiveCollectionType | ""; accountId: string; loanId: string; assignmentId: string; amount: string; collectedAt: string; method: CollectionMethod; notes: string }
type Outcome = { kind: "submitted"; collection: CollectionRecord; duplicate: boolean } | { kind: "queued"; record: LiveQueuedRecord }

const emptyDraft = (): Draft => ({ type: "", accountId: "", loanId: "", assignmentId: "", amount: "", collectedAt: toDateTimeInputValue(Date.now()), method: "cash", notes: "" })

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

/**
 * Four-step collection entry. The server derives the Collector from the
 * session, issues the transaction reference and re-checks every rule. One
 * client submission identifier is kept per collection, so a retry or an
 * offline synchronization can never create a second transaction.
 */
export function LiveNewCollectionPage() {
  const user = useAuthStore((s) => s.user)
  const { handleError } = useReauthentication()
  const [params] = useSearchParams()
  const preset = params.get("assignment")
  /** A corrected resubmission of a rejected collection (the server checks the link and the request). */
  const correcting = params.get("correct")
  const [step, setStep] = useState<Step>(1)
  const [customer, setCustomer] = useState<CustomerRecord | null>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID())
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [search, setSearch] = useState("")
  const enqueue = useLiveFieldQueueStore((s) => s.enqueue)
  const { run, isPending } = useApiAction(FIELD_KEYS)
  const online = useOnlineStatus()
  const now = useNow()
  const [appliedPreset, setAppliedPreset] = useState<string | null>(null)

  const presetQuery = useQuery({ queryKey: queryKeys.field.assignment(preset ?? ""), queryFn: () => unwrap(api.getAssignment(preset!)), enabled: Boolean(preset) && step === 1 && !customer })
  // Pre-select the visit opened from an assignment, once (state adjusted during render).
  const presetAssignment = presetQuery.data?.assignment
  if (presetAssignment && !customer && appliedPreset !== presetAssignment.id) {
    const a = presetAssignment
    setAppliedPreset(a.id)
    setCustomer({ id: a.customerId, reference: a.customerReference, fullName: a.customerName, phone: "", address: "", area: a.customerArea, status: a.customerStatus as CustomerRecord["status"], accountCount: 0 })
    setDraft((d) => ({ ...d, assignmentId: a.id, accountId: a.accountId ?? "", type: a.purpose === "loan_repayment" ? "loan_repayment" : "field_collection" }))
    setStep(2)
  }

  const customers = useQuery({
    queryKey: queryKeys.customers.list({ mine: true, search, pageSize: 20 }),
    queryFn: () => unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 20, search: search.trim() || undefined, status: "active", sort: "name" })),
    enabled: step === 1,
    // Offline, the search cannot reach the server: keep the last loaded list and filter it on the device.
    placeholderData: keepPreviousData,
  })
  const customerChoices = (customers.data?.customers ?? []).filter((c) => online || matchesQuery(search, c.fullName, c.reference, c.phone, c.area))
  const accounts = useQuery({ queryKey: queryKeys.customers.detail(customer?.id ?? ""), queryFn: () => unwrap(customerAccountsService.getCustomer(customer!.id)), enabled: Boolean(customer) })
  const visits = useQuery({
    queryKey: queryKeys.field.assignments({ customerId: customer?.id, status: "open", pageSize: 50 }),
    queryFn: () => unwrap(api.listAssignments({ customerId: customer!.id, status: "open", pageSize: 50 })),
    enabled: Boolean(customer),
  })
  const repayable = useQuery({ queryKey: queryKeys.loans.repayable(customer?.id ?? ""), queryFn: () => unwrap(loansService.repayable(customer!.id)), enabled: Boolean(customer) && step >= 2 })
  const collectionVisits = (visits.data?.assignments ?? []).filter((a: AssignmentRecord) => isCollectionVisit(a.purpose) && isDue(a) && a.customerAllocated)
  const chosenVisit = collectionVisits.find((a) => a.id === draft.assignmentId)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const isRepayment = draft.type === "loan_repayment"
  /** A loan visit fixes the account, so only that account's loans can be repaid against it. */
  const repayableLoans = (repayable.data?.loans ?? []).filter((l) => !chosenVisit?.accountId || l.accountId === chosenVisit.accountId)
  const chosenLoan = isRepayment ? repayableLoans.find((l) => l.id === draft.loanId) : undefined

  function reset() {
    setStep(1)
    setCustomer(null)
    setDraft(emptyDraft())
    setErrors({})
    setFormError(null)
    setOutcome(null)
    setSubmissionId(crypto.randomUUID())
  }

  function payload(): CollectionPayload | null {
    const next: Record<string, string> = {}
    const amount = parseCedisToPesewas(draft.amount.trim())
    if (!draft.type) next.type = "Choose the collection type."
    if (!draft.accountId) next.accountId = "Select the account."
    if (isRepayment && !chosenLoan) next.loanId = "Select the loan being repaid."
    if (amount === null) next.amount = "Enter a valid cedi amount greater than 0.00, with up to two decimal places."
    else if (amount > MAX_POSTING) next.amount = `Field collections are limited to ${formatGhs(MAX_POSTING)}.`
    else if (chosenLoan && amount > chosenLoan.collectablePesewas) next.amount = `At most ${formatGhs(chosenLoan.collectablePesewas)} can be collected on this loan (overpayments are not accepted).`
    const collectedAt = fromDateTimeInputValue(draft.collectedAt)
    if (!Number.isFinite(collectedAt)) next.collectedAt = "Enter the collection time."
    else if (collectedAt > now + 5 * 60_000) next.collectedAt = "The collection time cannot be in the future."
    setErrors(next)
    if (Object.keys(next).length || !customer || amount === null) return null
    return {
      clientSubmissionId: submissionId,
      customerId: customer.id,
      accountId: chosenLoan ? chosenLoan.accountId : draft.accountId,
      assignmentId: draft.assignmentId || null,
      ...(chosenLoan ? { loanId: chosenLoan.id } : {}),
      type: draft.type as LiveCollectionType,
      amountPesewas: amount,
      method: draft.method,
      collectedAt: new Date(collectedAt).toISOString(),
      notes: draft.notes.trim(),
      ...(correcting ? { correctsTransactionId: correcting } : {}),
    }
  }

  async function submit() {
    const body = payload()
    if (!body || !customer || !user) return setStep(3)
    setFormError(null)
    const account = accounts.data?.accounts.find((a) => a.id === body.accountId)
    const label = `${customer.reference} · ${chosenLoan ? chosenLoan.reference : account ? `•••${account.accountNumber.slice(-4)}` : "account"}`
    const result = navigator.onLine ? await run(() => api.submitCollection(body)) : null
    if (!result || (!result.ok && isNetworkFailure(result.error))) {
      const record = enqueue({ kind: "collection", ownerId: user.id, label, payload: body })
      setOutcome({ kind: "queued", record })
      return setStep(4)
    }
    if (!result.ok) {
      if (handleError(result.error)) return
      setFormError(result.error.message)
      if (result.error.fields) {
        setErrors(result.error.fields)
        setStep(result.error.fields.amountPesewas || result.error.fields.collectedAt || result.error.fields.type || result.error.fields.loanId ? 3 : 2)
      }
      return
    }
    setOutcome({ kind: "submitted", collection: result.data.collection, duplicate: result.data.duplicate })
    setStep(4)
  }

  return (
    <>
      <PageHeader title="New Collection" description="Record money received from an allocated customer. It is submitted for independent verification and is not credited until approved." />
      {correcting && (
        <Alert>
          <AlertTitle>Corrected submission</AlertTitle>
          <AlertDescription>This collection corrects a rejected one, as the reviewing Bank Officer requested. It gets its own reference and needs a new independent approval; the rejected original is kept unchanged.</AlertDescription>
        </Alert>
      )}
      <OfflineBanner />
      <Stepper step={step} />
      {formError && step < 4 && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>The collection was not accepted</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {step === 1 && (
          <SectionCard title="Choose the customer" description="Only active customers allocated to you are listed.">
            <SearchFilter value={search} onChange={setSearch} placeholder="Name, reference or phone" className="sm:w-full" />
            {customers.isError && <p className="mt-3 text-sm text-destructive">{apiErrorOf(customers.error).message}</p>}
            <ul className="mt-3 flex flex-col gap-2">
              {customerChoices.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomer(c)
                      setDraft(emptyDraft())
                      setStep(2)
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-3 text-left text-sm hover:border-input focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <PersonCell name={c.fullName} detail={`${c.reference} · ${c.area}`} accent="violet" />
                    <span className="text-xs text-muted-foreground">{c.accountCount} account{c.accountCount === 1 ? "" : "s"}</span>
                  </button>
                </li>
              ))}
              {customers.data?.customers.length === 0 && <li className="text-sm text-muted-foreground">No active allocated customers match.</li>}
              {customers.isLoading && <Skeleton className="h-14 w-full" />}
            </ul>
          </SectionCard>
        )}

        {step === 2 && customer && (
          <SectionCard title={`${customer.fullName} · ${customer.reference}`} description="Link the collection to today's visit (if any) and choose the account.">
            <FormGrid>
              <SelectField
                label="Field visit (optional)"
                value={draft.assignmentId}
                onChange={(e) => {
                  const visit = collectionVisits.find((a) => a.id === e.target.value)
                  set({ assignmentId: e.target.value, ...(visit?.accountId ? { accountId: visit.accountId } : {}) })
                }}
                placeholder={collectionVisits.length ? "No visit — unscheduled collection" : "No collection visit due"}
                options={collectionVisits.map((a) => ({ value: a.id, label: `${a.reference} · ${scheduled(a.scheduledFor)}${a.expectedAmountPesewas ? ` · expected ${formatGhs(a.expectedAmountPesewas)}` : ""}` }))}
                error={errors.assignmentId}
              />
              <SelectField
                label="Account"
                required
                value={draft.accountId}
                disabled={Boolean(chosenVisit?.accountId)}
                onChange={(e) => set({ accountId: e.target.value })}
                placeholder={accounts.isLoading ? "Loading…" : "Select an account"}
                options={(accounts.data?.accounts ?? []).map((a) => ({ value: a.id, label: `•••${a.accountNumber.slice(-4)} · ${ACCOUNT_TYPE[a.type]}${a.status !== "active" ? ` · ${a.status}` : ""}`, disabled: a.status !== "active" }))}
                error={errors.accountId}
                description="Only active accounts accept collections."
              />
            </FormGrid>
            <div className="mt-4 flex flex-wrap justify-between gap-2">
              <Button variant="secondary" size="lg" onClick={() => (preset ? reset() : setStep(1))}>
                Back
              </Button>
              <Button size="lg" disabled={!draft.accountId} onClick={() => setStep(3)}>
                Continue
              </Button>
            </div>
          </SectionCard>
        )}

        {step === 3 && customer && (
          <SectionCard title="Amount and details" description="Amounts are stored exactly in pesewas. No payment is processed by this system.">
            <FormGrid>
              <SelectField
                label="Collection type"
                required
                value={draft.type}
                onChange={(e) => set({ type: e.target.value as LiveCollectionType, loanId: "" })}
                placeholder="Select a type"
                options={LIVE_COLLECTION_TYPES.map((t) => ({ value: t, label: t === "deposit" ? "Deposit collection" : TRANSACTION_TYPE[t] }))}
                error={errors.type}
                description="Withdrawals cannot be recorded in the field."
              />
              {isRepayment && (
                <SelectField
                  label="Loan"
                  required
                  value={draft.loanId}
                  onChange={(e) => {
                    const loan = repayableLoans.find((l) => l.id === e.target.value)
                    set({ loanId: e.target.value, ...(loan ? { accountId: loan.accountId } : {}) })
                  }}
                  placeholder={repayable.isLoading ? "Loading…" : repayableLoans.length ? "Select the loan" : "No active loan to repay"}
                  options={repayableLoans.map((l) => ({ value: l.id, label: `${l.reference} · ${l.accountNumberMasked} · collectable ${formatGhs(l.collectablePesewas)}`, disabled: l.collectablePesewas <= 0 }))}
                  error={errors.loanId ?? (repayable.isError ? apiErrorOf(repayable.error).message : undefined)}
                  description={chosenLoan ? `${LIVE_LOAN_STATUS[chosenLoan.displayStatus].label} · next due ${dueDay(chosenLoan.nextDueDate)}${chosenLoan.arrearsPesewas ? ` · arrears ${formatGhs(chosenLoan.arrearsPesewas)}` : ""}${chosenLoan.pendingRepaymentPesewas ? ` · ${formatGhs(chosenLoan.pendingRepaymentPesewas)} awaiting verification` : ""}` : "Only active loans on this customer's accounts are listed."}
                />
              )}
              <TextField label="Amount (GHS)" required inputMode="decimal" autoComplete="off" placeholder="0.00" value={draft.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount ?? errors.amountPesewas} />
              <TextField
                label="Collected at"
                required
                type="datetime-local"
                max={toDateTimeInputValue(now + 5 * 60_000)}
                value={draft.collectedAt}
                onChange={(e) => set({ collectedAt: e.target.value })}
                error={errors.collectedAt}
                className="[&_input]:[color-scheme:dark]"
              />
              <SelectField label="Method" required value={draft.method} onChange={(e) => set({ method: e.target.value as CollectionMethod })} options={optionsOf(COLLECTION_METHOD)} description="Recorded for reference only." />
            </FormGrid>
            <TextareaField label="Notes (optional)" maxLength={500} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} description="No identity numbers or passwords." className="mt-4" />
            <div className="mt-4 flex flex-wrap justify-between gap-2">
              <Button variant="secondary" size="lg" onClick={() => setStep(2)}>
                Back
              </Button>
              <Button size="lg" onClick={() => payload() && setStep(4)}>
                Review
              </Button>
            </div>
          </SectionCard>
        )}

        {step === 4 && customer && !outcome && (
          <SectionCard title="Confirm and submit" description="Check every detail. After submission the amount cannot be edited by you.">
            <DetailList
              items={[
                { label: "Customer", value: `${customer.fullName} (${customer.reference})` },
                { label: "Account", value: (() => { const a = accounts.data?.accounts.find((x) => x.id === (chosenLoan?.accountId ?? draft.accountId)); return a ? `•••${a.accountNumber.slice(-4)} · ${ACCOUNT_TYPE[a.type]}` : "—" })() },
                { label: "Field visit", value: chosenVisit?.reference ?? "Unscheduled" },
                { label: "Type", value: draft.type ? TRANSACTION_TYPE[draft.type] : "—" },
                ...(chosenLoan ? [{ label: "Loan", value: `${chosenLoan.reference} (collectable ${formatGhs(chosenLoan.collectablePesewas)})` }] : []),
                { label: "Amount", value: <span className="font-heading text-xl font-bold tabular-nums">{formatGhs(parseCedisToPesewas(draft.amount.trim()) ?? 0)}</span> },
                { label: "Method", value: COLLECTION_METHOD[draft.method] },
                { label: "Collected at", value: formatDateTime(fromDateTimeInputValue(draft.collectedAt)) },
                ...(draft.notes.trim() ? [{ label: "Notes", value: draft.notes.trim(), wide: true }] : []),
              ]}
            />
            {!online && <p className="mt-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">You are offline. Submitting saves this collection on this device only: "Saved on this device (not sent)".</p>}
            <div className="mt-4 flex flex-wrap justify-between gap-2">
              <Button variant="secondary" size="lg" disabled={isPending} onClick={() => setStep(3)}>
                Back
              </Button>
              <Button size="lg" disabled={isPending} onClick={() => void submit()}>
                <HandCoins aria-hidden="true" /> {isPending ? "Submitting…" : online ? "Submit for verification" : "Save on this device"}
              </Button>
            </div>
          </SectionCard>
        )}

        {step === 4 && outcome?.kind === "submitted" && (
          <SectionCard title={outcome.duplicate ? "Already received — original reference shown" : "Submitted for verification"} icon={CheckCircle2}>
            <p className="mb-3 text-sm text-subtle-foreground">
              Transaction reference <span className="font-mono font-semibold text-foreground">{outcome.collection.reference}</span> was issued by the bank. It is pending independent verification and is not yet credited.
            </p>
            <LiveAcknowledgment collectionId={outcome.collection.id} />
            <Button size="lg" className="mt-4" onClick={reset}>
              Record another collection
            </Button>
          </SectionCard>
        )}
        {step === 4 && outcome?.kind === "queued" && outcome.record.kind === "collection" && (
          <SectionCard title="Saved on this device (not sent)" icon={CloudOff}>
            <p className="mb-3 text-sm text-subtle-foreground">This collection has not been received by the bank and has no transaction reference. It is sent automatically when you reconnect, or from the Sync page.</p>
            <AcknowledgmentDocument details={unsynchronizedDetails(outcome.record.payload, outcome.record.label, user?.displayName ?? "")} institution={INSTITUTION} variant="live" />
            <Button size="lg" className="mt-4" onClick={reset}>
              Record another collection
            </Button>
          </SectionCard>
        )}
      </div>
    </>
  )
}

/* -------------------------------------------------------- daily summary -- */

export function LiveDailySummaryPage() {
  const [date, setDate] = useState(accraToday())
  const query = useQuery({ queryKey: queryKeys.field.daily({ date }), queryFn: () => unwrap(api.dailySummary({ date })) })
  const s = query.data

  function exportCsv() {
    if (!s) return
    const rows = s.collections.map((c) => [c.reference, c.customerReference ?? "", c.customerName ?? "", c.accountNumberMasked, TRANSACTION_TYPE[c.type], COLLECTION_METHOD[c.collectionMethod], (c.amountPesewas / 100).toFixed(2), c.collectedAt, c.submittedAt, TRANSACTION_STATUS[c.status].label])
    downloadCsv(liveCsvName(`daily-summary-${s.date}`), toCsv(["Reference", "Customer reference", "Customer", "Account", "Type", "Method", "Amount submitted (GHS)", "Collected at", "Received by bank", "Status"], rows))
  }

  return (
    <>
      <PageHeader
        title="Daily Summary"
        description="Your field work for one business day (Africa/Accra), and your daily cash declaration for independent reconciliation. Submitted amounts are pending until verified."
        actions={
          <>
            <Button variant="secondary" size="lg" disabled={!s?.collections.length} onClick={exportCsv}>
              <Download aria-hidden="true" /> Export CSV
            </Button>
            <Button variant="secondary" size="lg" disabled={!s} onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <DateFilter label="Business date" value={date} onChange={(v) => setDate(v || accraToday())} />
      </div>
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The summary could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!s && !query.isError && <Skeleton role="status" aria-label="Loading summary" className="h-40 w-full" />}
      {s && (
        <>
          <p className="text-xs text-muted-foreground">
            {formatDate(Date.parse(`${s.date}T12:00:00Z`))} · generated {formatDateTime(Date.parse(s.generatedAt))}
          </p>
          <StatGrid>
            <StatCard icon={CalendarCheck} label="Visits scheduled" value={s.assignedVisits} hint={`${s.recordedVisits} visits recorded`} />
            <StatCard icon={TriangleAlert} accent="warning" label="Unsuccessful visits" value={s.unsuccessfulVisits} hint={`${s.followUpVisits} need follow-up`} />
            <StatCard icon={HandCoins} accent="violet" label="Submitted collections" value={s.submittedCollections} hint={`${formatGhs(s.submittedPesewas)} · cash ${formatGhs(s.byMethod.cash)} · MoMo ${formatGhs(s.byMethod.mobile_money)}`} />
            <StatCard icon={Hourglass} accent="info" label="Pending verification" value={formatGhs(s.pendingPesewas)} hint={`Approved ${formatGhs(s.approvedPesewas)} · ${s.rejectedCollections} rejected`} />
          </StatGrid>
          <p role="note" className="rounded-md border border-info/35 bg-info/10 px-3 py-2 text-sm">
            {s.message} The figures below use the date the bank received each record; the cash declaration uses the date the cash was collected.
          </p>
          <CashDeclaration date={date} />
          <SectionCard title="Collections" description="Records received by the bank on this date.">
            {s.collections.length === 0 ? (
              <p className="text-sm text-muted-foreground">No collections were received on this date.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="hidden sm:table-cell">Method</TableHead>
                      <TableHead className="hidden md:table-cell">Received</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.collections.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono text-xs">{c.reference}</TableCell>
                        <TableCell>{c.customerName}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatGhs(c.amountPesewas)}</TableCell>
                        <TableCell className="hidden sm:table-cell">{COLLECTION_METHOD[c.collectionMethod]}</TableCell>
                        <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(c.submittedAt))}</TableCell>
                        <TableCell>
                          <StatusBadge status={TRANSACTION_STATUS[c.status]} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
          <SectionCard title="Visits">
            {s.visits.length === 0 ? (
              <p className="text-sm text-muted-foreground">No visits were recorded on this date.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {s.visits.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                    <span>
                      <span className="font-mono text-xs">{v.reference}</span> · {v.customerName}
                      <span className="block text-xs text-muted-foreground">
                        {v.assignmentReference ?? "Unscheduled"} · visited {formatDateTime(Date.parse(v.visitedAt))}
                      </span>
                    </span>
                    <StatusBadge status={VISIT_OUTCOME[v.outcome]} />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ sync -- */

type Tone = "warning" | "info" | "success" | "danger" | "neutral"
/**
 * The one status vocabulary for device records. A record saved on this device
 * is never a receipt; once the bank accepts it, its server status is shown.
 */
const QUEUE_STATUS: Record<LiveQueueStatus, { label: string; tone: Tone }> = {
  queued: { label: "Saved on this device (not sent)", tone: "warning" },
  synchronizing: { label: "Sending", tone: "info" },
  synchronized: { label: "Pending verification", tone: "info" },
  failed: { label: "Saved on this device (not sent)", tone: "warning" },
  requires_attention: { label: "Needs attention", tone: "danger" },
}
const SERVER_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending_verification: { label: "Pending verification", tone: "info" },
  approved: { label: "Verified", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  reversed: { label: "Rejected", tone: "danger" },
}

/** Status of a device record; after synchronization, the collection's current status at the bank. */
function QueueStatusBadge({ record }: { record: LiveQueuedRecord }) {
  const collectionId = record.status === "synchronized" && record.kind === "collection" ? record.serverId : null
  const server = useQuery({ queryKey: queryKeys.field.collection(collectionId ?? ""), queryFn: () => unwrap(api.getCollection(collectionId!)), enabled: Boolean(collectionId), staleTime: 30_000 })
  if (record.status === "synchronized" && record.kind === "visit") return <StatusBadge status={{ label: "Visit recorded", tone: "success" }} />
  const status = server.data ? (SERVER_STATUS[server.data.collection.status] ?? QUEUE_STATUS.synchronized) : QUEUE_STATUS[record.status]
  return <StatusBadge status={status} />
}

export function LiveSyncPage() {
  const user = useAuthStore((s) => s.user)
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  // Select the stable store array; filtering inside the selector would return a new array on every read.
  const records = ownLiveQueue(useLiveFieldQueueStore((s) => s.records), user?.id)
  const synchronize = useLiveFieldQueueStore((s) => s.synchronize)
  const clearSynchronized = useLiveFieldQueueStore((s) => s.clearSynchronized)
  const discard = useLiveFieldQueueStore((s) => s.discard)
  const [discarding, setDiscarding] = useState<LiveQueuedRecord | null>(null)
  const [busy, setBusy] = useState(false)
  const [viewing, setViewing] = useState<LiveQueuedRecord | null>(null)
  const waiting = records.filter((r) => r.status !== "synchronized")

  async function sync(retry: boolean, ids?: string[]) {
    if (!user) return
    setBusy(true)
    const s = await synchronize(user.id, { retry, ids })
    setBusy(false)
    void Promise.all(FIELD_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    void queryClient.invalidateQueries({ queryKey: queryKeys.navigation })
    toast.add({
      title: s.synchronized ? `${s.synchronized} record${s.synchronized === 1 ? "" : "s"} sent — pending verification` : "Nothing was sent",
      description: [s.failed && `${s.failed} not sent (will retry automatically)`, s.attention && `${s.attention} need${s.attention === 1 ? "s" : ""} attention — review below`, s.stopped && "Stopped: check your connection or sign in again"].filter(Boolean).join(" · ") || undefined,
      type: s.failed || s.attention ? "warning" : "success",
    })
  }

  return (
    <>
      <PageHeader
        title="Sync"
        description="Records saved on this device while offline. They are not received by the bank until sent; each keeps one submission identifier, so sending again never creates a duplicate."
        actions={
          <>
            <Button size="lg" disabled={!online || busy || waiting.length === 0} onClick={() => void sync(true)}>
              <RefreshCw aria-hidden="true" className={busy ? "animate-spin" : undefined} /> {busy ? "Sending…" : "Sync now"}
            </Button>
            <Button size="lg" variant="secondary" disabled={busy || records.length === waiting.length} onClick={() => user && clearSynchronized(user.id)}>
              Clear received
            </Button>
          </>
        }
      />
      <StatGrid>
        <StatCard icon={online ? Wifi : WifiOff} accent={online ? "success" : "warning"} label="Connection" value={online ? "Online" : "Offline"} hint="The browser's network status" />
        <StatCard icon={CloudOff} accent="warning" label="Waiting on this device" value={waiting.length} />
        <StatCard icon={CheckCircle2} accent="success" label="Received (still listed)" value={records.length - waiting.length} />
      </StatGrid>
      <p role="note" className="rounded-md border border-border bg-elevated px-3 py-2 text-sm text-subtle-foreground">
        Stored in this browser only (not encrypted) for your account. Nothing is sent in the background when the app is closed. Records refused by the bank stay here with the reason; they are never discarded automatically.
      </p>
      <SectionCard title="Device queue">
        {records.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is waiting on this device.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {records.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 rounded-lg border border-border bg-elevated p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0">
                  <span className="font-medium">{r.kind === "collection" ? `Collection · ${formatGhs(r.payload.amountPesewas)}` : `Visit · ${VISIT_OUTCOME[r.payload.outcome].label}`}</span>
                  <span className="block text-xs text-muted-foreground">
                    {r.label} · saved {formatDateTime(Date.parse(r.queuedAt))}
                    {r.attempts ? ` · ${r.attempts} attempt${r.attempts === 1 ? "" : "s"}` : ""}
                    {r.officialReference ? ` · reference ${r.officialReference}` : ""}
                  </span>
                  {r.status === "requires_attention" ? (
                    <span className="mt-1 block text-xs">
                      <span className="block text-destructive">{refusalGuidance(r).reason}</span>
                      <span className="block text-subtle-foreground">Next step: {refusalGuidance(r).next}</span>
                    </span>
                  ) : (
                    r.lastError &&
                    r.status !== "synchronized" && (
                      <span className="mt-1 block text-xs text-warning">
                        {r.lastError}
                        {r.status === "failed" && r.nextAttemptAt ? ` Next automatic try ${formatDateTime(Date.parse(r.nextAttemptAt))}.` : ""}
                      </span>
                    )
                  )}
                  {r.lastAttemptAt && <span className="block text-xs text-muted-foreground">Last attempt {formatDateTime(Date.parse(r.lastAttemptAt))}</span>}
                </span>
                <span className="flex shrink-0 flex-wrap items-center gap-2">
                  <QueueStatusBadge record={r} />
                  {r.kind === "collection" && (
                    <Button size="sm" variant="secondary" onClick={() => setViewing(r)}>
                      View
                    </Button>
                  )}
                  {(r.status === "failed" || r.status === "requires_attention") && (
                    <Button size="sm" variant="secondary" disabled={!online || busy} onClick={() => void sync(true, [r.id])}>
                      <RotateCw aria-hidden="true" /> {r.status === "failed" ? "Retry now" : "Try again"}
                    </Button>
                  )}
                  {r.status === "requires_attention" && (
                    <>
                      {r.kind === "collection" && (
                        <Link to={`/collector/collections/new${r.payload.assignmentId ? `?assignment=${encodeURIComponent(r.payload.assignmentId)}` : ""}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                          Enter again
                        </Link>
                      )}
                      <Button size="sm" variant="destructive" onClick={() => setDiscarding(r)}>
                        Discard
                      </Button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <ConfirmDialog
        open={Boolean(discarding)}
        onOpenChange={(open) => !open && setDiscarding(null)}
        title="Discard this saved record?"
        description={
          discarding?.kind === "collection"
            ? `The collection of ${formatGhs(discarding.payload.amountPesewas)} (${discarding.label}) will be removed from this device. The bank never received it, so the cash must still be accounted for at the branch.`
            : "This visit will be removed from this device. The bank never received it."
        }
        confirmLabel="Discard record"
        destructive
        onConfirm={async () => {
          if (user && discarding) discard(user.id, discarding.id)
          setDiscarding(null)
          return true
        }}
      />
      <DetailSheet open={Boolean(viewing)} onClose={() => setViewing(null)} title={viewing?.officialReference ? `Collection ${viewing.officialReference}` : "Collection saved on this device (not sent)"}>
        {viewing?.kind === "collection" &&
          (viewing.serverId ? (
            <LiveAcknowledgment collectionId={viewing.serverId} />
          ) : (
            <>
              <AcknowledgmentDocument details={unsynchronizedDetails(viewing.payload, viewing.label, user?.displayName ?? "")} institution={INSTITUTION} variant="live" />
              <AcknowledgmentPrintCopy details={unsynchronizedDetails(viewing.payload, viewing.label, user?.displayName ?? "")} institution={INSTITUTION} variant="live" />
            </>
          ))}
      </DetailSheet>
    </>
  )
}
