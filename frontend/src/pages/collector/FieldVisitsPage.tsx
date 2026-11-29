import { useState } from "react"
import { ArrowRight, CircleAlert, CloudOff, MapPinned, Save } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { ASSIGNMENT_PURPOSE, EVIDENCE_STATUS, optionsOf, VISIT_OUTCOME } from "@/lib/banking-labels"
import { DAY_MS } from "@/lib/banking-rules"
import { collectorCustomerIds, customerName, getIndex } from "@/lib/banking-selectors"
import { assignmentWorkBlocker, EVIDENCE_STATUSES, PURPOSE_COLLECTION_TYPES, validateVisit, VISIT_OUTCOMES } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, fromDateInputValue, fromDateTimeInputValue, toDateInputValue, toDateTimeInputValue } from "@/lib/format"
import { createSubmissionId, matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import { useOfflineQueueStore } from "@/src/stores/offlineQueueStore"
import type { AssignmentPurpose, BankingDataset, EvidenceStatus, FieldVisit, VisitInput, VisitOutcome } from "@/src/types/banking.types"

type LocationChoice = "none" | "user_provided" | "simulated"
type VisitForm = {
  assignmentId: string
  customerId: string
  purpose: AssignmentPurpose
  outcome: VisitOutcome | ""
  visitedAt: string
  notes: string
  followUpOn: string
  evidence: EvidenceStatus
  evidenceNote: string
  location: LocationChoice
  locationText: string
}

const OUTCOME_OPTIONS: VisitOutcome[] = ["collection_received", ...VISIT_OUTCOMES]

export function FieldVisitsPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [params] = useSearchParams()
  const collectorId = collectorIdFor(data, userId) ?? ""

  // Visit history (this collector's only).
  const [query, setQuery] = useState("")
  const [outcome, setOutcome] = useState("")
  const [from, setFrom] = useState("")
  const fromTs = fromDateInputValue(from)
  const visits = data.visits
    .filter((v) => v.collectorId === collectorId)
    .filter((v) => matchesQuery(query, v.id, v.assignmentId, customerName(data, v.customerId)) && (!outcome || v.outcome === outcome) && (Number.isNaN(fromTs) || v.visitedAt >= fromTs))

  const columns: DataTableColumn<FieldVisit>[] = [
    { id: "ref", header: "Visit", cell: (v) => <span className="font-mono text-xs">{v.id}</span>, sortValue: (v) => v.id },
    { id: "when", header: "Visited", cell: (v) => <span className="tabular-nums">{formatDateTime(v.visitedAt)}</span>, sortValue: (v) => v.visitedAt, exportValue: (v) => formatDateTime(v.visitedAt) },
    { id: "customer", header: "Customer", cell: (v) => customerName(data, v.customerId), sortValue: (v) => customerName(data, v.customerId).toLowerCase(), exportValue: (v) => customerName(data, v.customerId) },
    { id: "assignment", header: "Assignment", cell: (v) => <RecordLink to="/collector/assignments" id={v.assignmentId} mono>{v.assignmentId}</RecordLink>, sortValue: (v) => v.assignmentId ?? "", exportValue: (v) => v.assignmentId ?? "" },
    { id: "purpose", header: "Purpose", cell: (v) => ASSIGNMENT_PURPOSE[v.purpose], sortValue: (v) => v.purpose, exportValue: (v) => ASSIGNMENT_PURPOSE[v.purpose], hideable: true },
    { id: "outcome", header: "Outcome", cell: (v) => <StatusBadge status={VISIT_OUTCOME[v.outcome]} />, sortValue: (v) => v.outcome, exportValue: (v) => VISIT_OUTCOME[v.outcome].label },
    { id: "collection", header: "Collection", cell: (v) => <RecordLink to="/collector/transactions" id={v.transactionId} mono>{v.transactionId}</RecordLink>, sortValue: (v) => v.transactionId ?? "", exportValue: (v) => v.transactionId ?? "" },
    { id: "followup", header: "Follow-up", cell: (v) => (v.followUpOn ? formatDate(v.followUpOn) : "—"), sortValue: (v) => v.followUpOn ?? 0, exportValue: (v) => (v.followUpOn ? formatDate(v.followUpOn) : ""), hideable: true },
    { id: "evidence", header: "Evidence", cell: (v) => <span className="text-xs text-subtle-foreground">{EVIDENCE_STATUS[v.evidence]}{v.location ? ` · location ${v.location.source === "simulated" ? "simulated" : "user-provided"}` : ""}</span>, exportValue: (v) => EVIDENCE_STATUS[v.evidence], hideable: true },
  ]

  return (
    <>
      <PageHeader title="Field Visits" description="Record what happened on a visit. A visit can end without any money changing hands; collections are recorded through New Collection so they go to independent verification." />
      <VisitRecorder key={params.toString()} data={data} now={now} userId={userId} collectorId={collectorId} params={params} />
      <SectionCard title="Your visit records" description="Every visit you recorded, including those created with a collection." icon={MapPinned}>
        <DataTable
          data={visits}
          columns={columns}
          getRowId={(v) => v.id}
          caption="Your field visit records"
          resetKey={`${query}|${outcome}|${from}`}
          filtered={!!(query || outcome || from)}
          onResetFilters={() => {
            setQuery("")
            setOutcome("")
            setFrom("")
          }}
          empty={{ title: "No visits recorded", description: "Visits you record appear here." }}
          initialSort={{ id: "when", desc: true }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Customer, visit or assignment" />
              <SelectFilter label="Outcome" value={outcome} onChange={setOutcome} options={optionsOf(VISIT_OUTCOME)} allLabel="All outcomes" />
              <DateFilter label="From" value={from} onChange={setFrom} />
            </>
          }
        />
      </SectionCard>
    </>
  )
}

function VisitRecorder({ data, now, userId, collectorId, params }: { data: BankingDataset; now: number; userId: string; collectorId: string; params: URLSearchParams }) {
  const { pending, run } = useBankingAction()
  const online = useOnlineStatus()
  const simulatedOffline = useOfflineQueueStore((s) => s.offline[userId] ?? false)
  const enqueue = useOfflineQueueStore((s) => s.enqueue)
  const offline = simulatedOffline || !online
  const index = getIndex(data)
  const scope = collectorCustomerIds(data, collectorId)
  const openAssignments = data.assignments.filter((a) => a.collectorId === collectorId && !assignmentWorkBlocker(a, now)).sort((a, b) => a.scheduledFor - b.scheduledFor)

  const blank = (): VisitForm => {
    const assignment = openAssignments.find((a) => a.id === params.get("assignment"))
    const customerId = assignment?.customerId ?? (scope.has(params.get("customer") ?? "") ? params.get("customer")! : "")
    const requested = params.get("outcome") as VisitOutcome | null
    return {
      assignmentId: assignment?.id ?? "",
      customerId,
      purpose: assignment?.purpose ?? "account_follow_up",
      outcome: requested && OUTCOME_OPTIONS.includes(requested) ? requested : "",
      visitedAt: toDateTimeInputValue(Date.now()),
      notes: "",
      followUpOn: "",
      evidence: "notes_only",
      evidenceNote: "",
      location: "none",
      locationText: "",
    }
  }
  const [form, setForm] = useState<VisitForm>(blank)
  const [submissionId, setSubmissionId] = useState(createSubmissionId)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const set = (patch: Partial<VisitForm>) => setForm((f) => ({ ...f, ...patch }))
  const assignment = openAssignments.find((a) => a.id === form.assignmentId)
  const purpose = assignment?.purpose ?? form.purpose
  const collectionVisit = PURPOSE_COLLECTION_TYPES[purpose].length > 0

  function toInput(): VisitInput | null {
    if (!form.outcome || form.outcome === "collection_received") return null
    return {
      clientSubmissionId: submissionId,
      assignmentId: form.assignmentId || null,
      customerId: form.customerId,
      purpose,
      outcome: form.outcome,
      visitedAt: fromDateTimeInputValue(form.visitedAt),
      notes: form.notes,
      followUpOn: form.followUpOn ? fromDateInputValue(form.followUpOn) : null,
      evidence: form.evidence,
      evidenceNote: form.evidenceNote,
      location: form.location === "none" ? null : { source: form.location, description: form.location === "simulated" ? form.locationText || "Simulated demo location" : form.locationText },
    }
  }

  async function submit() {
    setSaved(null)
    const input = toInput()
    if (!form.customerId) {
      setErrors({ customerId: "Select the customer you visited." })
      return
    }
    if (!input) {
      setErrors({ outcome: "Select the visit outcome." })
      return
    }
    const local = validateVisit(data, collectorId, input, Date.now())
    setErrors(local.fields)
    setFormError(local.scope)
    if (local.scope || Object.keys(local.fields).length) return
    if (offline) {
      enqueue({ kind: "visit", ownerId: userId, datasetGeneratedAt: data.meta.generatedAt, payload: input })
      setSaved("Visit saved on this device (UNSYNCHRONIZED). Synchronize it from the offline queue when you are back online.")
    } else {
      const result = await run((s) => s.recordFieldVisit(input), "Field visit recorded", { toastError: false })
      if (!result.ok) {
        setErrors(result.error.fields ?? {})
        setFormError(result.error.message)
        return
      }
      setSaved(`Visit ${result.data.visit.id} recorded at ${formatDateTime(result.data.visit.recordedAt)}.${assignment && form.outcome !== "customer_visited" ? " The assignment stays open for another attempt." : ""}`)
    }
    setForm({ ...blank(), assignmentId: "", customerId: "", outcome: "" })
    setSubmissionId(createSubmissionId())
  }

  return (
    <SectionCard title="Record a field visit" icon={MapPinned} description="Recorded with your name and the time you save it.">
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!pending) void submit()
        }}
      >
        {offline && (
          <Alert>
            <CloudOff aria-hidden="true" />
            <AlertTitle>Offline</AlertTitle>
            <AlertDescription>The visit will be queued on this device and recorded when you synchronize.</AlertDescription>
          </Alert>
        )}
        {formError && (
          <Alert variant="destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}
        {saved && (
          <p role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
            {saved}
          </p>
        )}
        <FormGrid>
          <SelectField
            label="Related assignment"
            value={form.assignmentId}
            onChange={(e) => {
              const next = openAssignments.find((a) => a.id === e.target.value)
              set({ assignmentId: e.target.value, ...(next ? { customerId: next.customerId, purpose: next.purpose } : {}) })
            }}
            placeholder="No assignment (unscheduled visit)"
            options={openAssignments.map((a) => ({ value: a.id, label: `${a.id} · ${customerName(data, a.customerId)} · ${ASSIGNMENT_PURPOSE[a.purpose]}` }))}
            error={errors.assignmentId}
            description="Open visits you can work on today."
          />
          <SelectField
            label="Customer"
            required
            value={form.customerId}
            disabled={!!assignment}
            onChange={(e) => set({ customerId: e.target.value })}
            placeholder="Select a customer"
            options={data.customers.filter((c) => scope.has(c.id)).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.id}` }))}
            error={errors.customerId}
          />
          <TextField label="Visit date and time" required type="datetime-local" max={toDateTimeInputValue(now)} value={form.visitedAt} onChange={(e) => set({ visitedAt: e.target.value })} error={errors.visitedAt} className="[&_input]:[color-scheme:dark]" />
          <SelectField
            label="Visit purpose"
            required
            value={purpose}
            disabled={!!assignment}
            onChange={(e) => set({ purpose: e.target.value as AssignmentPurpose })}
            options={optionsOf(ASSIGNMENT_PURPOSE)}
            error={errors.purpose}
            description={assignment ? "Taken from the assignment." : undefined}
          />
          <SelectField
            label="Visit outcome"
            required
            value={form.outcome}
            onChange={(e) => set({ outcome: e.target.value as VisitOutcome })}
            placeholder="Select the outcome"
            options={OUTCOME_OPTIONS.map((o) => ({ value: o, label: VISIT_OUTCOME[o].label, disabled: o === "customer_visited" && collectionVisit }))}
            error={errors.outcome}
          />
          <TextField label={`Follow-up date${form.outcome === "follow_up_required" ? "" : " (optional)"}`} required={form.outcome === "follow_up_required"} type="date" min={toDateInputValue(now)} max={toDateInputValue(now + 60 * DAY_MS)} value={form.followUpOn} onChange={(e) => set({ followUpOn: e.target.value })} error={errors.followUpOn} className="[&_input]:[color-scheme:dark]" />
        </FormGrid>

        {form.outcome === "collection_received" ? (
          <div className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/8 p-4">
            <p className="text-sm">
              Money is recorded through <span className="font-semibold">New Collection</span>, which creates the visit record and the pending transaction together, so the amount goes to independent verification.
            </p>
            <Link
              to={`/collector/collections/new?${form.assignmentId ? `assignment=${form.assignmentId}` : `customer=${form.customerId}`}`}
              aria-disabled={!form.customerId}
              className={buttonVariants({ size: "lg", className: !form.customerId ? "pointer-events-none self-start opacity-50" : "self-start" })}
            >
              Continue to New Collection <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <>
            <TextareaField label={`Visit notes${form.outcome === "customer_visited" ? " (optional)" : ""}`} required={form.outcome !== "customer_visited" && form.outcome !== ""} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} error={errors.notes} description="Fictional notes only. Do not record real personal information." />
            <FormGrid>
              <SelectField label="Evidence or documentation" required value={form.evidence} onChange={(e) => set({ evidence: e.target.value as EvidenceStatus })} options={EVIDENCE_STATUSES.map((s) => ({ value: s, label: EVIDENCE_STATUS[s] }))} error={errors.evidence} description="No photographs, signatures or identity documents are captured." />
              {form.evidence === "reference_recorded" && <TextField label="Fictional reference" required maxLength={200} value={form.evidenceNote} onChange={(e) => set({ evidenceNote: e.target.value })} error={errors.evidenceNote} placeholder="e.g. DEMO-SLIP-0042" />}
              <SelectField
                label="Location (optional)"
                value={form.location}
                onChange={(e) => set({ location: e.target.value as LocationChoice })}
                options={[
                  { value: "none", label: "Not recorded" },
                  { value: "user_provided", label: "Describe it myself (user-provided)" },
                  { value: "simulated", label: "Simulated demo location" },
                ]}
                error={errors.location}
                description="Never GPS. Location is optional and always labelled with its source."
              />
              {form.location !== "none" && (
                <TextField
                  label={form.location === "simulated" ? "Simulated location label" : "Location description"}
                  required={form.location === "user_provided"}
                  maxLength={120}
                  value={form.locationText}
                  onChange={(e) => set({ locationText: e.target.value })}
                  error={errors.location}
                  placeholder={form.location === "simulated" ? "Simulated demo location" : "e.g. Customer's stall, Central Market"}
                />
              )}
            </FormGrid>
            <DemoNotice title="Demonstration evidence only">Evidence fields are fictional demonstration information. No location tracking, camera or signature capture is used.</DemoNotice>
            <Button type="submit" size="lg" className="self-start" disabled={pending}>
              {pending ? <Spinner aria-hidden="true" /> : offline ? <CloudOff aria-hidden="true" /> : <Save aria-hidden="true" />}
              {pending ? "Saving…" : offline ? "Save visit to offline queue" : "Save visit outcome"}
            </Button>
          </>
        )}
        {errors.clientSubmissionId && <p className="text-sm text-[#F87171]">{errors.clientSubmissionId}</p>}
      </form>
      {index.customersById.size === 0 && <p className="mt-3 text-sm text-muted-foreground">No customers are assigned to you yet.</p>}
    </SectionCard>
  )
}
