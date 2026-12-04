import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { Hand, MessageSquarePlus, Scale, ShieldAlert, UserRoundCheck } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { ReviewerDialog } from "@/components/dashboard/LiveTransactionSheet"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { TRANSACTION_STATUS } from "@/lib/banking-labels"
import { parseCedisToPesewas } from "@/lib/banking-rules"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"
import { queryKeys } from "@/src/services/query-keys"
import {
  EXCEPTION_CATEGORY,
  LIVE_EXCEPTION_SEVERITY,
  LIVE_EXCEPTION_STATUS,
  RECONCILIATION_KEYS,
  RESOLUTION_OUTCOME,
  reconciliationService as api,
  type LiveExceptionCategory,
  type LiveExceptionSeverity,
  type ResolutionOutcome,
} from "@/src/services/reconciliation.service"
import { useAuthStore } from "@/src/stores/authStore"

const when = (iso: string | null | undefined) => (iso ? formatDateTime(Date.parse(iso)) : "—")
const NOTE_KIND: Record<string, string> = {
  created: "Reported",
  note: "Internal note",
  clarification_request: "Asked the Collector",
  clarification_response: "Collector answered",
  assignment: "Assignment",
  escalation: "Escalated",
  resolution: "Resolution",
}

type Dialog = "assign" | "note" | "resolve" | "escalate" | null

/**
 * Exception investigation. Notes are append-only history. Only the assigned
 * Bank Officer resolves, and the server refuses while the underlying issue
 * (pending verification, outstanding correction, batch discrepancy) is open.
 */
export function LiveExceptionSheet({ exceptionId, onClose }: { exceptionId: string | null; onClose: () => void }) {
  const role = useAuthStore((s) => s.user?.role)
  const userId = useAuthStore((s) => s.user?.id)
  const query = useQuery({ queryKey: queryKeys.exceptions.detail(exceptionId ?? ""), queryFn: () => unwrap(api.exception(exceptionId!)), enabled: Boolean(exceptionId) })
  const { run, isPending } = useApiAction(RECONCILIATION_KEYS)
  const { handleError } = useReauthentication()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [text, setText] = useState("")
  const [outcome, setOutcome] = useState<ResolutionOutcome>("explained_supported")
  const [error, setError] = useState<string | undefined>()
  const e = query.data?.exception
  const officer = role === "bank_officer"
  const segment = officer ? "officer" : "admin"
  const open = e && e.status !== "resolved"
  const show = (name: Exclude<Dialog, null>) => {
    setText("")
    setError(undefined)
    setDialog(name)
  }

  async function act<T>(request: () => Promise<ApiResult<T>>, success: string) {
    const result = await run(request)
    if (!result.ok) {
      if (!handleError(result.error)) {
        if (dialog) setError(result.error.message)
        else toast.add({ title: "Action not completed", description: result.error.message, type: "error" })
      }
      return false
    }
    toast.add({ title: success, type: "success" })
    setDialog(null)
    return true
  }

  return (
    <DetailSheet
      open={Boolean(exceptionId)}
      onClose={onClose}
      size="lg"
      title={e ? `Exception ${e.reference}` : "Exception"}
      description="Investigation history is append-only. Resolving never changes a financial record."
      badges={
        e && (
          <>
            <StatusBadge status={LIVE_EXCEPTION_STATUS[e.status]} />
            <StatusBadge status={LIVE_EXCEPTION_SEVERITY[e.severity]} />
          </>
        )
      }
      actions={
        e &&
        open && (
          <>
            {role === "administrator" && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>
                <UserRoundCheck aria-hidden="true" /> {e.assignedTo ? "Reassign" : "Assign"}
              </Button>
            )}
            {officer && !e.assignedTo && (
              <Button size="sm" variant="secondary" disabled={isPending} onClick={() => void act(() => api.assignException(e.id, userId!), "Exception taken")}>
                <Hand aria-hidden="true" /> Take investigation
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => show("note")}>
              <MessageSquarePlus aria-hidden="true" /> Add note
            </Button>
            {officer && e.assignedTo === userId && !e.resolvesThroughBatch && (
              <Button size="sm" onClick={() => show("resolve")}>
                <Scale aria-hidden="true" /> Resolve
              </Button>
            )}
            {e.status !== "escalated" && !e.resolvesThroughBatch && (
              <Button size="sm" variant="secondary" onClick={() => show("escalate")}>
                <ShieldAlert aria-hidden="true" /> Escalate
              </Button>
            )}
          </>
        )
      }
    >
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The exception could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!query.data && !query.isError && <Skeleton role="status" aria-label="Loading exception" className="h-72 w-full" />}
      {e && query.data && (
        <div className="flex flex-col gap-5">
          {e.resolvesThroughBatch && open && (
            <Alert>
              <AlertTitle>Resolved through its declaration</AlertTitle>
              <AlertDescription>
                This discrepancy closes only when declaration{" "}
                <Link className="font-mono underline underline-offset-4" to={`/${segment}/reconciliation?view=${encodeURIComponent(e.batchId ?? "")}`}>
                  {e.batchReference}
                </Link>{" "}
                is resolved with a checked cash count, or escalated there.
              </AlertDescription>
            </Alert>
          )}
          <DetailList
            items={[
              { label: "Category", value: EXCEPTION_CATEGORY[e.category] },
              { label: "Summary", value: e.title },
              { label: "Description", value: <span className="whitespace-pre-line">{e.description}</span>, wide: true },
              ...(e.discrepancyPesewas !== null ? [{ label: e.discrepancyPesewas < 0 ? "Shortage" : "Excess", value: <span className="font-semibold tabular-nums">{formatGhs(Math.abs(e.discrepancyPesewas))}</span> }] : []),
              { label: "Reported", value: `${e.reportedByName ?? "—"} · ${when(e.createdAt)}${e.automatic ? " · automatic" : ""}` },
              { label: "Investigator", value: e.assignedToName ?? "Unassigned" },
              ...(e.batchReference ? [{ label: "Declaration", value: <Link className="font-mono underline underline-offset-4" to={`/${segment}/reconciliation?view=${encodeURIComponent(e.batchId!)}`}>{`${e.batchReference}${e.batchCollectorName ? ` · ${e.batchCollectorName}` : ""}`}</Link> }] : []),
              ...(e.transactionReference
                ? [{ label: "Transaction", value: <span className="flex items-center gap-2"><Link className="font-mono underline underline-offset-4" to={`/${segment}/${officer ? "verification" : "transactions"}?view=${encodeURIComponent(e.transactionId!)}`}>{e.transactionReference}</Link>{e.transactionStatus && <StatusBadge status={TRANSACTION_STATUS[e.transactionStatus]} />}</span> }]
                : []),
              ...(e.loanReference ? [{ label: "Loan", value: <Link className="font-mono underline underline-offset-4" to={`/${segment}/loans?view=${encodeURIComponent(e.loanId!)}`}>{e.loanReference}</Link> }] : []),
              ...(e.assignmentReference ? [{ label: "Field assignment", value: <span className="font-mono">{e.assignmentReference}</span> }] : []),
              ...(e.accountNumberMasked ? [{ label: "Account", value: e.accountNumberMasked }] : []),
              ...(e.resolvedAt ? [{ label: "Resolved", value: `${e.resolvedByName ?? "—"} · ${when(e.resolvedAt)} · ${e.resolutionOutcome ? RESOLUTION_OUTCOME[e.resolutionOutcome] : ""}` }] : []),
            ]}
          />
          <SectionCard title="Investigation history" description="Notes are never edited or removed." headingLevel={3}>
            <ul className="flex flex-col gap-2 text-sm">
              {query.data.notes.map((n) => (
                <li key={n.id} className="rounded-lg border border-border bg-elevated px-3 py-2">
                  <span className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {NOTE_KIND[n.kind] ?? n.kind} · {n.authorName ?? n.authorRole}
                      {n.visibility === "collector" ? " · visible to Collector" : ""}
                    </span>
                    <span>{when(n.createdAt)}</span>
                  </span>
                  <span className="mt-1 block whitespace-pre-line">{n.body}</span>
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>
      )}

      {e && (
        <>
          {role === "administrator" && (
            <ReviewerDialog
              open={dialog === "assign"}
              onOpenChange={(o) => setDialog(o ? "assign" : null)}
              reference={e.reference}
              makerId={undefined}
              description="Choose an active Bank Officer to investigate. People whose own records are concerned are refused by the server."
              onAssign={(assigneeId) => act(() => api.assignException(e.id, assigneeId), "Investigator assigned")}
            />
          )}
          <FormDialog
            open={dialog === "note"}
            onOpenChange={(o) => setDialog(o ? "note" : null)}
            title={`Add a note to ${e.reference}`}
            description="Internal to staff. Use the declaration to ask the Collector for clarification."
            submitLabel="Add note"
            pending={isPending}
            error={error}
            onSubmit={() => (text.trim().length < 3 ? setError("Write at least 3 characters.") : void act(() => api.note(e.id, text.trim()), "Note added"))}
          >
            <TextareaField label="Note" required value={text} onChange={(ev) => setText(ev.target.value)} maxLength={2000} />
          </FormDialog>
          <FormDialog
            open={dialog === "resolve"}
            onOpenChange={(o) => setDialog(o ? "resolve" : null)}
            title={`Resolve ${e.reference}`}
            description="Record the supported explanation. Unexplained financial issues must be escalated instead."
            submitLabel="Resolve"
            pending={isPending}
            error={error}
            onSubmit={() => (text.trim().length < 20 ? setError("Record the evidence (at least 20 characters).") : void act(() => api.resolveException(e.id, outcome, text.trim()), "Exception resolved"))}
          >
            <SelectField
              label="Outcome"
              required
              value={outcome}
              onChange={(ev) => setOutcome(ev.target.value as ResolutionOutcome)}
              options={(Object.keys(RESOLUTION_OUTCOME) as ResolutionOutcome[]).filter((o) => !(e.financial && o === "not_an_issue")).map((o) => ({ value: o, label: RESOLUTION_OUTCOME[o] }))}
            />
            <TextareaField label="Evidence and explanation" required value={text} onChange={(ev) => setText(ev.target.value)} maxLength={2000} />
          </FormDialog>
          <FormDialog
            open={dialog === "escalate"}
            onOpenChange={(o) => setDialog(o ? "escalate" : null)}
            title={`Escalate ${e.reference}`}
            description="Administrators are notified."
            submitLabel="Escalate"
            pending={isPending}
            error={error}
            onSubmit={() => (text.trim().length < 10 ? setError("Give the reason (at least 10 characters).") : void act(() => api.escalateException(e.id, text.trim()), "Exception escalated"))}
          >
            <TextareaField label="Reason" required value={text} onChange={(ev) => setText(ev.target.value)} maxLength={2000} />
          </FormDialog>
        </>
      )}
    </DetailSheet>
  )
}

const CATEGORY_OPTIONS = (Object.keys(EXCEPTION_CATEGORY) as LiveExceptionCategory[]).map((c) => ({ value: c, label: EXCEPTION_CATEGORY[c] }))
const SEVERITY_OPTIONS = (Object.keys(LIVE_EXCEPTION_SEVERITY) as LiveExceptionSeverity[]).map((s) => ({ value: s, label: LIVE_EXCEPTION_SEVERITY[s].label }))

/** Manual report of an operational issue (Administrators and Bank Officers). */
export function ReportExceptionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { run, isPending } = useApiAction(RECONCILIATION_KEYS)
  const { handleError } = useReauthentication()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [form, setForm] = useState({ category: "other" as LiveExceptionCategory, severity: "medium" as LiveExceptionSeverity, title: "", description: "", amount: "" })
  const [error, setError] = useState<string | undefined>()
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }))

  async function submit() {
    if (form.title.trim().length < 5) return setError("Give a short summary (at least 5 characters).")
    if (form.description.trim().length < 10) return setError("Describe the issue (at least 10 characters).")
    let discrepancyPesewas: number | undefined
    if (form.amount.trim()) {
      const negative = form.amount.trim().startsWith("-")
      const pesewas = parseCedisToPesewas(form.amount.trim().replace(/^-/, ""))
      if (pesewas === null) return setError("Enter the amount in cedis, for example -50.00 for a shortage.")
      discrepancyPesewas = negative ? -pesewas : pesewas
    }
    const result = await run(() => api.createException({ requestKey, category: form.category, severity: form.severity, title: form.title.trim(), description: form.description.trim(), discrepancyPesewas }))
    if (!result.ok) {
      if (!handleError(result.error)) setError(result.error.message)
      return
    }
    toast.add({ title: "Exception reported", type: "success" })
    onOpenChange(false)
  }

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Report an operational exception" description="Recorded with your name and kept permanently." submitLabel="Report" pending={isPending} error={error} onSubmit={() => void submit()} size="lg">
      <FormGrid>
        <SelectField label="Category" required value={form.category} onChange={(e) => set("category")(e.target.value)} options={CATEGORY_OPTIONS} />
        <SelectField label="Severity" required value={form.severity} onChange={(e) => set("severity")(e.target.value)} options={SEVERITY_OPTIONS} />
      </FormGrid>
      <TextField label="Summary" required value={form.title} onChange={(e) => set("title")(e.target.value)} maxLength={120} />
      <TextareaField label="Description" required value={form.description} onChange={(e) => set("description")(e.target.value)} maxLength={2000} />
      <TextField label="Amount involved (GHS, optional)" inputMode="decimal" value={form.amount} onChange={(e) => set("amount")(e.target.value)} description="Negative for a shortage, positive for an excess." />
    </FormDialog>
  )
}
