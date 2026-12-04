import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "react-router"
import { Ban, ClipboardCheck, HandCoins, Pencil, Play, Repeat, Undo2 } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useNow } from "@/hooks/use-now"
import { useOpenReset } from "@/hooks/use-open-reset"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, TRANSACTION_STATUS, VISIT_OUTCOME } from "@/lib/banking-labels"
import { parseCedisToPesewas, pesewasToDecimal } from "@/lib/banking-rules"
import { formatDate, formatDateTime, formatGhs, fromDateTimeInputValue, toDateTimeInputValue } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiError, ApiResult } from "@/src/services/api-client"
import { customerAccountsService } from "@/src/services/customer-accounts.service"
import {
  accraToday,
  ENABLED_PURPOSES,
  FIELD_KEYS,
  fieldOperationsService as api,
  isCollectionVisit,
  isDue,
  NONFINANCIAL_OUTCOMES,
  type AssignmentInput,
  type AssignmentRecord,
  type NonfinancialOutcome,
  type VisitPayload,
} from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { isNetworkFailure, useLiveFieldQueueStore } from "@/src/stores/liveFieldQueueStore"
import type { AssignmentPriority, AssignmentPurpose } from "@/src/types/banking.types"

export type FieldRole = "administrator" | "bank_officer" | "collector"

const OPEN = ["assigned", "in_progress"]
const parseDate = (iso: string) => Date.parse(`${iso}T12:00:00Z`)

/** Shows a refusal unless it was the step-up prompt (handled by the API client). */
function failure(error: ApiError, setError: (message: string) => void, onError: (error: ApiError) => boolean) {
  if (onError(error)) return
  setError([error.message, ...(error.fields ? Object.values(error.fields) : [])].join(" "))
}

/* --------------------------------------------------------- create / edit -- */

const options = <K extends string>(keys: readonly K[], label: (k: K) => string) => keys.map((k) => ({ value: k, label: label(k) }))

/** Administrator form for a new or not-yet-started assignment. Customers are limited to those allocated to the chosen Collector. */
export function AssignmentFormDialog({
  open,
  onOpenChange,
  editing,
  onError,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing?: AssignmentRecord | null
  onError: (error: ApiError) => boolean
  onSaved: (assignment: AssignmentRecord) => void
}) {
  const blank = { collectorId: "", customerId: "", accountId: "", purpose: "deposit_collection" as AssignmentPurpose, amount: "", scheduledFor: accraToday(), priority: "normal" as AssignmentPriority, instructions: "" }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState<string | null>(null)
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID())
  const { run, isPending } = useApiAction(FIELD_KEYS)

  useOpenReset(open, () => {
    setError(null)
    setRequestKey(crypto.randomUUID())
    setForm(
      editing
        ? {
            collectorId: editing.collectorId,
            customerId: editing.customerId,
            accountId: editing.accountId ?? "",
            purpose: editing.purpose,
            amount: editing.expectedAmountPesewas ? pesewasToDecimal(editing.expectedAmountPesewas) : "",
            scheduledFor: editing.scheduledFor,
            priority: editing.priority,
            instructions: editing.instructions,
          }
        : blank
    )
  })

  const collectors = useQuery({
    queryKey: queryKeys.collectors.list({ status: "active", pageSize: 100 }),
    queryFn: () => unwrap(api.listCollectors({ status: "active", pageSize: 100 })),
    enabled: open && !editing,
  })
  const customers = useQuery({
    queryKey: queryKeys.customers.list({ collectorId: form.collectorId, pageSize: 100 }),
    queryFn: () => unwrap(customerAccountsService.listCustomers({ page: 1, pageSize: 100, collectorId: form.collectorId, sort: "name" })),
    enabled: open && !editing && Boolean(form.collectorId),
  })
  const details = useQuery({
    queryKey: queryKeys.customers.detail(form.customerId),
    queryFn: () => unwrap(customerAccountsService.getCustomer(form.customerId)),
    enabled: open && Boolean(form.customerId),
  })
  const financial = isCollectionVisit(form.purpose)
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  async function submit() {
    setError(null)
    const amount = form.amount.trim() ? parseCedisToPesewas(form.amount.trim()) : null
    if (form.amount.trim() && amount === null) return setError("Enter the expected amount in cedis, e.g. 150 or 150.50.")
    const body: AssignmentInput = {
      collectorId: form.collectorId,
      customerId: form.customerId,
      accountId: form.accountId || null,
      purpose: form.purpose,
      expectedAmountPesewas: financial ? amount : null,
      scheduledFor: form.scheduledFor,
      priority: form.priority,
      instructions: form.instructions.trim(),
    }
    const result: ApiResult<{ assignment: AssignmentRecord }> = editing
      ? await run(() =>
          api.updateAssignment(editing.id, { accountId: body.accountId, expectedAmountPesewas: body.expectedAmountPesewas, scheduledFor: body.scheduledFor, priority: body.priority, instructions: body.instructions })
        )
      : await run(() => api.createAssignment({ ...body, requestKey }))
    if (!result.ok) return failure(result.error, setError, onError)
    toast.add({ title: editing ? "Assignment updated" : `Assignment ${result.data.assignment.reference} created`, type: "success" })
    onSaved(result.data.assignment)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${editing.reference}` : "New field assignment"}
      description={editing ? "Only visits that have not been started can be edited." : "Schedule a visit for one of a Collector's allocated customers. The Collector is notified by email."}
      submitLabel={editing ? "Save changes" : "Create assignment"}
      pendingLabel="Saving…"
      pending={isPending}
      error={error}
      onSubmit={() => void submit()}
      size="lg"
    >
      <FormGrid>
        {editing ? (
          <TextField label="Collector" value={editing.collectorName ?? ""} disabled />
        ) : (
          <SelectField
            label="Collector"
            required
            value={form.collectorId}
            onChange={(e) => set({ collectorId: e.target.value, customerId: "", accountId: "" })}
            placeholder={collectors.isLoading ? "Loading…" : "Select an active Collector"}
            options={(collectors.data?.collectors ?? []).map((c) => ({ value: c.id, label: `${c.name}${c.reference ? ` · ${c.reference}` : ""}${c.operatingArea ? ` · ${c.operatingArea}` : ""}` }))}
          />
        )}
        {editing ? (
          <TextField label="Customer" value={`${editing.customerName} (${editing.customerReference})`} disabled />
        ) : (
          <SelectField
            label="Customer"
            required
            value={form.customerId}
            disabled={!form.collectorId}
            onChange={(e) => set({ customerId: e.target.value, accountId: "" })}
            placeholder={!form.collectorId ? "Choose a Collector first" : customers.data?.customers.length === 0 ? "No customers allocated" : "Select a customer"}
            options={(customers.data?.customers ?? []).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.reference}${c.status !== "active" ? ` · ${c.status.replace("_", " ")}` : ""}` }))}
            description="Allocate customers to Collectors on the Customers page."
          />
        )}
        <SelectField
          label="Purpose"
          required
          value={form.purpose}
          disabled={Boolean(editing)}
          onChange={(e) => set({ purpose: e.target.value as AssignmentPurpose, ...(isCollectionVisit(e.target.value as AssignmentPurpose) ? {} : { amount: "" }) })}
          options={options(ENABLED_PURPOSES, (p) => ASSIGNMENT_PURPOSE[p])}
          description="Loan repayment visits need an active loan whose designated account is selected below."
        />
        <SelectField
          label={financial ? "Account" : "Account (optional)"}
          required={financial}
          value={form.accountId}
          disabled={!form.customerId}
          onChange={(e) => set({ accountId: e.target.value })}
          placeholder={financial ? "Select an active account" : "No specific account"}
          options={(details.data?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.accountNumber.slice(0, 3)}•••${a.accountNumber.slice(-4)} · ${a.type} · ${a.status}`, disabled: financial && a.status !== "active" }))}
        />
        {financial && <TextField label="Expected amount (GHS, optional)" inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set({ amount: e.target.value })} />}
        <TextField label="Scheduled for" required type="date" min={accraToday()} value={form.scheduledFor} onChange={(e) => set({ scheduledFor: e.target.value })} className="[&_input]:[color-scheme:dark]" />
        <SelectField label="Priority" required value={form.priority} onChange={(e) => set({ priority: e.target.value as AssignmentPriority })} options={options(["low", "normal", "high", "urgent"] as const, (p) => ASSIGNMENT_PRIORITY[p].label)} />
      </FormGrid>
      <TextareaField label="Instructions" value={form.instructions} maxLength={500} onChange={(e) => set({ instructions: e.target.value })} description="Operational instructions only. Do not include identity numbers or passwords." />
    </FormDialog>
  )
}

/* ------------------------------------------------- reassign / cancel / review -- */

function ReassignDialog({ assignment, onClose, onError }: { assignment: AssignmentRecord | null; onClose: () => void; onError: (error: ApiError) => boolean }) {
  const [collectorId, setCollectorId] = useState("")
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { run, isPending } = useApiAction(FIELD_KEYS)
  const collectors = useQuery({
    queryKey: queryKeys.collectors.list({ status: "active", pageSize: 100 }),
    queryFn: () => unwrap(api.listCollectors({ status: "active", pageSize: 100 })),
    enabled: Boolean(assignment),
  })
  useOpenReset(Boolean(assignment), () => {
    setCollectorId("")
    setReason("")
    setError(null)
  })
  async function submit() {
    if (!assignment) return
    const result = await run(() => api.reassign(assignment.id, collectorId, reason.trim()))
    if (!result.ok) return failure(result.error, setError, onError)
    toast.add({ title: `${assignment.reference} reassigned`, type: "success" })
    onClose()
  }
  return (
    <FormDialog
      open={Boolean(assignment)}
      onOpenChange={(o) => !o && onClose()}
      title={`Reassign ${assignment?.reference ?? ""}`}
      description="The customer must already be allocated to the new Collector. Both Collectors are notified."
      submitLabel="Reassign"
      pending={isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <SelectField
        label="New Collector"
        required
        value={collectorId}
        onChange={(e) => setCollectorId(e.target.value)}
        placeholder="Select a Collector"
        options={(collectors.data?.collectors ?? []).filter((c) => c.id !== assignment?.collectorId).map((c) => ({ value: c.id, label: `${c.name}${c.reference ? ` · ${c.reference}` : ""}` }))}
      />
      <TextareaField label="Reason" required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
    </FormDialog>
  )
}

function ReasonDialog({
  open,
  title,
  description,
  label,
  submitLabel,
  minLength,
  maxLength,
  destructive,
  extra,
  onSubmit,
  onClose,
  pending,
  error,
}: {
  open: boolean
  title: string
  description: string
  label: string
  submitLabel: string
  minLength: number
  maxLength: number
  destructive?: boolean
  extra?: ReactNode
  onSubmit: (text: string) => void
  onClose: () => void
  pending: boolean
  error: string | null
}) {
  const [text, setText] = useState("")
  useOpenReset(open, () => setText(""))
  const length = text.trim().length
  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={description}
      submitLabel={submitLabel}
      pending={pending}
      error={error}
      submitVariant={destructive ? "destructive" : "default"}
      onSubmit={() => onSubmit(text.trim())}
    >
      {extra}
      <TextareaField
        label={label}
        required
        minLength={minLength}
        maxLength={maxLength}
        value={text}
        onChange={(e) => setText(e.target.value)}
        description={`${minLength}–${maxLength} characters (${length} entered).`}
        error={length > 0 && length < minLength ? `Enter at least ${minLength} characters.` : undefined}
      />
    </FormDialog>
  )
}

/* ------------------------------------------------------------ visit form -- */

/** Collector form for a visit without money. Saved to this device when there is no connection. */
export function VisitDialog({
  open,
  onClose,
  userId,
  assignment,
  customer,
  customerOptions,
  onError,
}: {
  open: boolean
  onClose: () => void
  userId: string
  assignment: AssignmentRecord | null
  customer: { id: string; reference: string } | null
  /** For visits without an assignment: the Collector's allocated customers to choose from. */
  customerOptions?: { id: string; reference: string; label: string }[]
  onError: (error: ApiError) => boolean
}) {
  const [chosen, setChosen] = useState("")
  const [outcome, setOutcome] = useState<NonfinancialOutcome | "">("")
  const [purpose, setPurpose] = useState<AssignmentPurpose>("account_follow_up")
  const [visitedAt, setVisitedAt] = useState(() => toDateTimeInputValue(Date.now()))
  const [notes, setNotes] = useState("")
  const [followUpOn, setFollowUpOn] = useState("")
  const [location, setLocation] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID())
  const enqueue = useLiveFieldQueueStore((s) => s.enqueue)
  const { run, isPending } = useApiAction(FIELD_KEYS)
  const collection = assignment ? isCollectionVisit(assignment.purpose) : false

  const now = useNow()
  useOpenReset(open, () => {
    setOutcome("")
    setVisitedAt(toDateTimeInputValue(Date.now()))
    setNotes("")
    setFollowUpOn("")
    setLocation("")
    setError(null)
    setSubmissionId(crypto.randomUUID())
    setChosen("")
  })

  const outcomes = NONFINANCIAL_OUTCOMES.filter((o) => !(collection && o === "customer_visited"))
  const picked = customerOptions?.find((c) => c.id === chosen)
  const target = assignment ? { id: assignment.customerId, reference: assignment.customerReference } : (customer ?? (picked ? { id: picked.id, reference: picked.reference } : null))

  async function submit() {
    if (!target) return setError("Select the customer you visited.")
    if (!outcome) return setError("Select the visit outcome.")
    const payload: VisitPayload = {
      clientSubmissionId: submissionId,
      assignmentId: assignment?.id ?? null,
      customerId: target.id,
      ...(assignment ? {} : { purpose }),
      outcome,
      visitedAt: new Date(fromDateTimeInputValue(visitedAt)).toISOString(),
      notes: notes.trim(),
      followUpOn: followUpOn || null,
      location: location.trim() || null,
    }
    const result = navigator.onLine ? await run(() => api.recordVisit(payload)) : null
    if (!result || (!result.ok && isNetworkFailure(result.error))) {
      enqueue({ kind: "visit", ownerId: userId, label: `${target.reference}${assignment ? ` · ${assignment.reference}` : ""}`, payload })
      toast.add({ title: "Saved on this device — not yet received by the bank", description: "Synchronize from the Sync page when you are back online.", type: "warning" })
      return onClose()
    }
    if (!result.ok) return failure(result.error, setError, onError)
    toast.add({ title: `Visit ${result.data.visit.reference} recorded`, description: assignment ? "Submitted for Bank Officer review." : undefined, type: "success" })
    onClose()
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={assignment ? `Record visit · ${assignment.reference}` : "Record field visit"}
      description={collection ? "Money received is recorded with New Collection. Use this form when no collection was received." : "Record what happened. Location is optional and entered by you; it is never tracked."}
      submitLabel="Submit visit"
      pending={isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormGrid>
        {!assignment && !customer && customerOptions && (
          <SelectField label="Customer" required value={chosen} onChange={(e) => setChosen(e.target.value)} placeholder="Select an allocated customer" options={customerOptions.map((c) => ({ value: c.id, label: c.label }))} />
        )}
        {!assignment && (
          <SelectField label="Purpose" required value={purpose} onChange={(e) => setPurpose(e.target.value as AssignmentPurpose)} options={options(["kyc_follow_up", "account_follow_up", "deposit_collection"] as const, (p) => ASSIGNMENT_PURPOSE[p])} />
        )}
        <SelectField label="Outcome" required value={outcome} onChange={(e) => setOutcome(e.target.value as NonfinancialOutcome)} placeholder="Select the outcome" options={outcomes.map((o) => ({ value: o, label: VISIT_OUTCOME[o].label }))} />
        <TextField label="Visited at" required type="datetime-local" max={toDateTimeInputValue(now + 5 * 60_000)} value={visitedAt} onChange={(e) => setVisitedAt(e.target.value)} className="[&_input]:[color-scheme:dark]" />
        <TextField label="Follow up on (optional)" type="date" min={accraToday()} value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} className="[&_input]:[color-scheme:dark]" />
      </FormGrid>
      <TextareaField label="Notes" required={outcome !== "customer_visited"} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} description="At least 5 characters unless the customer was simply visited. No identity numbers." />
      <TextField label="Location (optional, your description)" maxLength={120} value={location} onChange={(e) => setLocation(e.target.value)} description="For example “Shop beside the lorry station”. Not GPS." />
    </FormDialog>
  )
}

/* ---------------------------------------------------------------- sheet -- */

/** Assignment detail with the actions the signed-in role may take. The server enforces every rule again. */
export function LiveAssignmentSheet({ assignmentId, role, userId, onClose, onError }: { assignmentId: string | null; role: FieldRole; userId: string; onClose: () => void; onError: (error: ApiError) => boolean }) {
  const navigate = useNavigate()
  const query = useQuery({ queryKey: queryKeys.field.assignment(assignmentId ?? ""), queryFn: () => unwrap(api.getAssignment(assignmentId!)), enabled: Boolean(assignmentId) })
  const [dialog, setDialog] = useState<null | "edit" | "reassign" | "cancel" | "return" | "complete" | "visit">(null)
  const [error, setError] = useState<string | null>(null)
  const { run, isPending } = useApiAction(FIELD_KEYS)
  const a = query.data?.assignment

  const open = a ? OPEN.includes(a.status) : false
  const workable = a ? open && isDue(a) && a.customerAllocated : false
  async function start(target: AssignmentRecord) {
    const result = await run(() => api.start(target.id))
    if (!result.ok) return onError(result.error) || toast.add({ title: "The visit could not be started", description: result.error.message, type: "error" })
    toast.add({ title: `${target.reference} started`, type: "success" })
  }

  const actions = a && (
      <>
        {role === "administrator" && a.status === "assigned" && (
          <Button size="sm" variant="secondary" onClick={() => setDialog("edit")}>
            <Pencil aria-hidden="true" /> Edit
          </Button>
        )}
        {role === "administrator" && open && (
          <>
            <Button size="sm" variant="secondary" onClick={() => setDialog("reassign")}>
              <Repeat aria-hidden="true" /> Reassign
            </Button>
            <Button size="sm" variant="destructive" onClick={() => setDialog("cancel")}>
              <Ban aria-hidden="true" /> Cancel visit
            </Button>
          </>
        )}
        {role === "bank_officer" && a.status === "submitted" && (
          <>
            {!isCollectionVisit(a.purpose) && a.pendingCollections === 0 && (
              <Button size="sm" onClick={() => setDialog("complete")}>
                <ClipboardCheck aria-hidden="true" /> Complete visit
              </Button>
            )}
            {a.pendingCollections === 0 && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("return")}>
                <Undo2 aria-hidden="true" /> Return for follow-up
              </Button>
            )}
          </>
        )}
        {role === "collector" && a.status === "assigned" && workable && (
          <Button size="sm" disabled={isPending} onClick={() => void start(a)}>
            <Play aria-hidden="true" /> Start visit
          </Button>
        )}
        {role === "collector" && workable && isCollectionVisit(a.purpose) && (
          <Button size="sm" onClick={() => navigate(`/collector/collections/new?assignment=${a.id}`)}>
            <HandCoins aria-hidden="true" /> Record collection
          </Button>
        )}
        {role === "collector" && workable && (
          <Button size="sm" variant="secondary" onClick={() => setDialog("visit")}>
            <ClipboardCheck aria-hidden="true" /> Record visit outcome
          </Button>
        )}
      </>
  )

  async function decide(kind: "cancel" | "return" | "complete", text: string) {
    if (!a) return
    setError(null)
    const result = await run(() => (kind === "cancel" ? api.cancel(a.id, text) : api.review(a.id, kind, text)))
    if (!result.ok) return failure(result.error, setError, onError)
    toast.add({ title: kind === "cancel" ? `${a.reference} cancelled` : kind === "complete" ? `${a.reference} completed` : `${a.reference} returned for follow-up`, type: "success" })
    setDialog(null)
  }

  const blocker = a && role === "collector" && OPEN.includes(a.status) && (!a.customerAllocated ? "This customer is no longer allocated to you. Contact your administrator." : !isDue(a) ? `Scheduled for ${formatDate(parseDate(a.scheduledFor))}; it can be started on that day.` : null)
  const officerNote = a && role === "bank_officer" && a.status === "submitted" && (a.pendingCollections > 0 ? "A collection on this visit awaits independent verification; its decision closes the visit (verification is connected in the next phase)." : isCollectionVisit(a.purpose) ? "Collection visits without a collection can be returned for follow-up; an Administrator can cancel them." : null)

  return (
    <>
      <DetailSheet
        open={Boolean(assignmentId)}
        onClose={onClose}
        title={a ? `${a.reference} · ${ASSIGNMENT_PURPOSE[a.purpose]}` : "Field assignment"}
        description={a ? `${a.customerName} (${a.customerReference}) · ${a.customerArea}` : undefined}
        badges={a && (<><StatusBadge status={ASSIGNMENT_STATUS[a.effectiveStatus]} /><StatusBadge status={ASSIGNMENT_PRIORITY[a.priority]} /></>)}
        actions={actions}
        size="lg"
      >
        {query.isError && (
          <Alert variant="destructive">
            <AlertTitle>The assignment could not be loaded</AlertTitle>
            <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
          </Alert>
        )}
        {!a && !query.isError && <Skeleton role="status" aria-label="Loading assignment" className="h-64 w-full" />}
        {a && query.data && (
          <div className="flex flex-col gap-5">
            {(blocker || officerNote) && (
              <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                {blocker || officerNote}
              </p>
            )}
            <DetailList
              items={[
                { label: "Collector", value: a.collectorName ?? "—" },
                { label: "Scheduled for", value: formatDate(parseDate(a.scheduledFor)) },
                { label: "Account", value: a.accountNumberMasked ?? "—" },
                { label: "Expected amount", value: a.expectedAmountPesewas ? formatGhs(a.expectedAmountPesewas) : "—" },
                { label: "Assigned by", value: a.assignedByName ?? "—" },
                { label: "Started", value: a.startedAt ? formatDateTime(Date.parse(a.startedAt)) : "—" },
                { label: "Submitted", value: a.submittedAt ? formatDateTime(Date.parse(a.submittedAt)) : "—" },
                { label: "Pending collections", value: a.pendingCollections },
                ...(a.instructions ? [{ label: "Instructions", value: a.instructions, wide: true }] : []),
                ...(a.reviewedAt ? [{ label: `Last review (${a.reviewDecision === "completed" ? "completed" : "returned"})`, value: `${a.reviewedByName ?? "—"}, ${formatDateTime(Date.parse(a.reviewedAt))}: ${a.reviewNotes ?? ""}`, wide: true }] : []),
                ...(a.cancelledAt ? [{ label: "Cancelled", value: `${formatDateTime(Date.parse(a.cancelledAt))}: ${a.cancellationReason ?? ""}`, wide: true }] : []),
              ]}
            />
            <SectionCard title="Visit history" headingLevel={3}>
              {query.data.visits.length === 0 ? (
                <p className="text-sm text-muted-foreground">No visit has been recorded yet.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {query.data.visits.map((v) => (
                    <li key={v.id} className="rounded-lg border border-border bg-elevated p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs">{v.reference}</span>
                        <StatusBadge status={VISIT_OUTCOME[v.outcome]} />
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Visited {formatDateTime(Date.parse(v.visitedAt))} · received by the bank {formatDateTime(Date.parse(v.recordedAt))}
                      </p>
                      {v.notes && <p className="mt-1">{v.notes}</p>}
                      {v.locationDescription && <p className="mt-1 text-xs text-muted-foreground">Location (Collector's description): {v.locationDescription}</p>}
                      {v.reviewDecision && <p className="mt-1 text-xs">Review: {v.reviewDecision} by {v.reviewedByName} — {v.reviewNotes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
            {query.data.collections.length > 0 && (
              <SectionCard title="Collections on this visit" description="Pending amounts are not credited until independently verified." headingLevel={3}>
                <ul className="flex flex-col gap-2">
                  {query.data.collections.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated p-3 text-sm">
                      <span className="font-mono text-xs">{c.reference}</span>
                      <span className="tabular-nums font-semibold">{formatGhs(c.amountPesewas)}</span>
                      <StatusBadge status={TRANSACTION_STATUS[c.status]} />
                    </li>
                  ))}
                </ul>
              </SectionCard>
            )}
            {query.data.events && query.data.events.length > 0 && (
              <SectionCard title="Audit trail" headingLevel={3}>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {query.data.events.map((e) => (
                    <li key={e.id} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {e.action.replace(/[._]/g, " ")} · {e.actorName ?? e.actorRole}
                        {e.result !== "success" ? ` · ${e.result}` : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">{formatDateTime(Date.parse(e.createdAt))}</span>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            )}
          </div>
        )}
      </DetailSheet>

      {role === "administrator" && (
        <>
          <AssignmentFormDialog open={dialog === "edit"} onOpenChange={(o) => !o && setDialog(null)} editing={a} onError={onError} onSaved={() => setDialog(null)} />
          <ReassignDialog assignment={dialog === "reassign" ? (a ?? null) : null} onClose={() => setDialog(null)} onError={onError} />
        </>
      )}
      <ReasonDialog
        open={dialog === "cancel" || dialog === "return" || dialog === "complete"}
        title={dialog === "cancel" ? `Cancel ${a?.reference}` : dialog === "complete" ? `Complete ${a?.reference}` : `Return ${a?.reference} for follow-up`}
        description={
          dialog === "cancel"
            ? "Cancelled visits cannot be reopened. The Collector is notified."
            : dialog === "complete"
              ? "Confirms the nonfinancial visit outcome. Your name and the time are recorded."
              : "Moves the visit back to in progress so the Collector revisits it. The Collector is notified."
        }
        label={dialog === "cancel" ? "Reason" : "Review notes"}
        submitLabel={dialog === "cancel" ? "Cancel visit" : dialog === "complete" ? "Complete visit" : "Return for follow-up"}
        minLength={dialog === "cancel" ? 3 : 10}
        maxLength={dialog === "cancel" ? 200 : 500}
        destructive={dialog === "cancel"}
        pending={isPending}
        error={error}
        onClose={() => {
          setDialog(null)
          setError(null)
        }}
        onSubmit={(text) => void decide(dialog as "cancel" | "return" | "complete", text)}
      />
      {role === "collector" && <VisitDialog open={dialog === "visit"} onClose={() => setDialog(null)} userId={userId} assignment={a ?? null} customer={null} onError={onError} />}
    </>
  )
}
