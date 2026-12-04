import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { CheckCircle2, CircleX, Hand, MessageSquareReply, Scale, ShieldAlert, TriangleAlert, UserRoundCheck } from "lucide-react"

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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { pesewasToDecimal } from "@/lib/banking-rules"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"
import { queryKeys } from "@/src/services/query-keys"
import {
  BATCH_STATUS,
  calendarDay,
  EXCEPTION_CATEGORY,
  FINDING_LABEL,
  LIVE_EXCEPTION_STATUS,
  RECONCILIATION_KEYS,
  RESOLUTION_OUTCOME,
  parseCashAmount,
  reconciliationService as api,
  type BatchDetails,
  type ResolutionOutcome,
} from "@/src/services/reconciliation.service"
import { useAuthStore } from "@/src/stores/authStore"

const when = (iso: string | null | undefined) => (iso ? formatDateTime(Date.parse(iso)) : "—")
const signed = (pesewas: number) => (pesewas === 0 ? formatGhs(0) : `${pesewas > 0 ? "+" : "−"}${formatGhs(Math.abs(pesewas))}`)

/** Declared versus recorded cash, each figure from the server; shortages and excesses are never netted away. */
export function BatchFigures({ details }: { details: BatchDetails }) {
  const f = details.figures
  return (
    <DetailList
      items={[
        { label: "Declared cash", value: <span className="font-heading text-lg font-bold tabular-nums">{formatGhs(f.declaredPesewas)}</span> },
        { label: "Recorded cash collections", value: <span className="tabular-nums">{formatGhs(f.expectedPesewas)}</span> },
        { label: "Approved", value: <span className="tabular-nums">{formatGhs(f.approvedPesewas)}</span> },
        { label: "Pending verification", value: <span className="tabular-nums">{formatGhs(f.pendingPesewas)}</span> },
        { label: "Rejected (cash unexplained until documented)", value: <span className="tabular-nums">{formatGhs(f.rejectedPesewas)}</span> },
        { label: "Reversed after approval", value: <span className="tabular-nums">{formatGhs(f.reversedPesewas)}</span> },
        { label: "Declared − recorded", value: <span className={f.differencePesewas ? "font-semibold text-warning tabular-nums" : "tabular-nums"}>{signed(f.differencePesewas)}</span> },
        { label: "Counted by Bank Officer", value: f.countedPesewas === null ? "Not yet counted" : <span className="tabular-nums">{formatGhs(f.countedPesewas)}</span> },
        ...(f.returnedPesewas ? [{ label: "Documented cash returned", value: <span className="tabular-nums">{formatGhs(f.returnedPesewas)}</span> }] : []),
        { label: "Unexplained difference", value: <span className={f.unexplainedPesewas ? "font-semibold text-destructive tabular-nums" : "text-success tabular-nums"}>{signed(f.unexplainedPesewas)}</span> },
      ]}
    />
  )
}

/** The declared collections with their decision and correction state (collection, submission, decision dates kept apart). */
export function BatchMembers({ details }: { details: BatchDetails }) {
  if (details.members.length === 0) return <p className="text-sm text-muted-foreground">No synchronized cash collections were part of this declaration.</p>
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">Collections in declaration {details.batch.reference}</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Reference</TableHead>
            <TableHead className="hidden sm:table-cell">Customer</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="hidden md:table-cell">Collected / received</TableHead>
            <TableHead>Status now</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {details.members.map((m) => (
            <TableRow key={m.transactionId}>
              <TableCell>
                <span className="font-mono text-xs">{m.reference}</span>
                <span className="block text-xs text-muted-foreground">
                  {TRANSACTION_TYPE[m.type as keyof typeof TRANSACTION_TYPE] ?? m.type}
                  {m.loanReference ? ` · ${m.loanReference}` : ""}
                  {m.correctedByReference ? ` · corrected by ${m.correctedByReference}` : ""}
                  {m.reversalReference ? ` · reversed by ${m.reversalReference}` : ""}
                </span>
              </TableCell>
              <TableCell className="hidden sm:table-cell">{m.customerName}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatGhs(m.amountPesewas)}
                {m.effectiveAmountPesewas !== m.amountPesewas && <span className="block text-xs text-muted-foreground">now {formatGhs(m.effectiveAmountPesewas)}</span>}
              </TableCell>
              <TableCell className="hidden text-xs md:table-cell">
                {when(m.collectedAt)}
                <span className="block text-muted-foreground">received {when(m.submittedAt)}</span>
                {m.decidedAt && <span className="block text-muted-foreground">decided {when(m.decidedAt)}</span>}
              </TableCell>
              <TableCell>
                <StatusBadge status={TRANSACTION_STATUS[m.effectiveStatus]} />
                {m.effectiveStatus !== m.statusAtDeclaration && <span className="mt-1 block text-xs text-muted-foreground">was {TRANSACTION_STATUS[m.statusAtDeclaration].label.toLowerCase()}</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

type Dialog = "assign" | "match" | "flag" | "resolve" | "escalate" | "clarify" | null

function MoneyField({ label, value, onChange, error, description }: { label: string; value: string; onChange: (v: string) => void; error?: string; description?: string }) {
  return <TextField label={label} required inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} error={error} description={description} placeholder="0.00" />
}

/**
 * Declaration detail. Administrators assign reviewers; a Bank Officer who is
 * not the Collector claims, counts the cash and matches, flags, resolves
 * (only with a supported explanation) or escalates; Collectors read their
 * own outcome and answer clarification requests. The server re-checks all.
 */
export function LiveReconciliationSheet({ batchId, onClose }: { batchId: string | null; onClose: () => void }) {
  const role = useAuthStore((s) => s.user?.role)
  const userId = useAuthStore((s) => s.user?.id)
  const query = useQuery({ queryKey: queryKeys.reconciliation.detail(batchId ?? ""), queryFn: () => unwrap(api.get(batchId!)), enabled: Boolean(batchId) })
  const { run, isPending } = useApiAction(RECONCILIATION_KEYS)
  const { handleError } = useReauthentication()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [counted, setCounted] = useState("")
  const [returned, setReturned] = useState("0.00")
  const [text, setText] = useState("")
  const [outcome, setOutcome] = useState<ResolutionOutcome>("cash_counted_confirmed")
  const [error, setError] = useState<string | undefined>()
  const d = query.data
  const b = d?.batch
  const officer = role === "bank_officer"
  const collector = role === "collector"
  const mine = Boolean(b && b.assignedReviewerId === userId)
  const open = (name: Exclude<Dialog, null>) => {
    setError(undefined)
    setText("")
    setCounted(b?.countedPesewas != null ? pesewasToDecimal(b.countedPesewas) : b ? pesewasToDecimal(b.declaredPesewas) : "")
    setReturned(b ? pesewasToDecimal(b.returnedPesewas) : "0.00")
    setDialog(name)
  }

  async function act<T>(request: () => Promise<ApiResult<T>>, success: string): Promise<boolean> {
    const result = await run(request)
    if (!result.ok) {
      if (!handleError(result.error)) setError(result.error.message)
      if (!dialog) toast.add({ title: "Action not completed", description: result.error.message, type: "error" })
      return false
    }
    toast.add({ title: success, type: "success" })
    setDialog(null)
    return true
  }

  const amount = (value: string, label: string) => {
    const pesewas = parseCashAmount(value)
    if (pesewas === null) setError(`Enter the ${label} in cedis, for example 120.50.`)
    return pesewas
  }

  const clarification = d?.exceptions.find((e) => e.status !== "resolved")

  return (
    <DetailSheet
      open={Boolean(batchId)}
      onClose={onClose}
      size="lg"
      title={b ? `Cash declaration ${b.reference}` : "Cash declaration"}
      description="Operational reconciliation of physical cash. It never approves a transaction or changes a balance."
      badges={b && <StatusBadge status={BATCH_STATUS[b.status]} />}
      actions={
        b && (
          <>
            {role === "administrator" && ["submitted", "under_review", "discrepancy", "escalated"].includes(b.status) && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>
                <UserRoundCheck aria-hidden="true" /> {b.assignedReviewerId ? "Reassign reviewer" : "Assign reviewer"}
              </Button>
            )}
            {officer && b.status === "submitted" && !b.assignedReviewerId && (
              <Button size="sm" variant="secondary" disabled={isPending} onClick={() => void act(() => api.claim(b.id), "Declaration claimed")}>
                <Hand aria-hidden="true" /> Claim review
              </Button>
            )}
            {officer && mine && b.status === "under_review" && (
              <>
                <Button size="sm" onClick={() => open("match")}>
                  <CheckCircle2 aria-hidden="true" /> Confirm match
                </Button>
                <Button size="sm" variant="destructive" onClick={() => open("flag")}>
                  <TriangleAlert aria-hidden="true" /> Flag discrepancy
                </Button>
              </>
            )}
            {officer && mine && ["discrepancy", "escalated"].includes(b.status) && (
              <Button size="sm" onClick={() => open("resolve")}>
                <Scale aria-hidden="true" /> Resolve
              </Button>
            )}
            {officer && mine && b.status === "discrepancy" && (
              <Button size="sm" variant="secondary" onClick={() => open("escalate")}>
                <ShieldAlert aria-hidden="true" /> Escalate
              </Button>
            )}
            {officer && mine && clarification && (
              <Button size="sm" variant="secondary" onClick={() => open("clarify")}>
                <MessageSquareReply aria-hidden="true" /> Ask Collector
              </Button>
            )}
            {collector && clarification?.feedback?.some((f) => f.kind === "clarification_request") && (
              <Button size="sm" onClick={() => open("clarify")}>
                <MessageSquareReply aria-hidden="true" /> Respond
              </Button>
            )}
          </>
        )
      }
    >
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The declaration could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!d && !query.isError && <Skeleton role="status" aria-label="Loading declaration" className="h-72 w-full" />}
      {d && b && (
        <div className="flex flex-col gap-5">
          {officer && b.collectorId === userId && (
            <Alert>
              <AlertTitle>Your own declaration</AlertTitle>
              <AlertDescription>Another Bank Officer must reconcile it.</AlertDescription>
            </Alert>
          )}
          <DetailList
            items={[
              { label: "Collector", value: b.collectorName ?? "—" },
              { label: "Collection date (Africa/Accra)", value: calendarDay(b.reportingDate) },
              { label: "Declared", value: when(b.submittedAt) },
              { label: "Reviewer", value: b.assignedReviewerName ?? "Unassigned" },
              ...(b.reviewedAt ? [{ label: "Last decision", value: `${b.reviewDecision ?? "—"} · ${b.reviewedByName ?? "—"} · ${when(b.reviewedAt)}` }] : []),
              ...(b.declarationNotes ? [{ label: "Collector notes", value: b.declarationNotes, wide: true }] : []),
              ...(b.reviewNotes ? [{ label: "Review notes (internal)", value: b.reviewNotes, wide: true }] : []),
            ]}
          />
          <SectionCard title="Declared versus recorded cash" description={d.systemMatch ? "Records agree with the declaration. Physical cash still needs an independent count." : "Records and declaration do not yet agree."} headingLevel={3}>
            <BatchFigures details={d} />
          </SectionCard>
          {d.findings.length > 0 && (
            <SectionCard title="Detected issues" headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {d.findings.map((f) => (
                  <li key={f.kind} className="flex flex-wrap justify-between gap-2">
                    <span>
                      <span className="font-medium">{FINDING_LABEL[f.kind] ?? f.kind}</span> · <span className="text-muted-foreground">{f.detail}</span>
                    </span>
                    {f.amountPesewas !== null && <span className="tabular-nums">{formatGhs(Math.abs(f.amountPesewas))}</span>}
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          {d.checks && ["submitted", "under_review"].includes(b.status) && (
            <SectionCard title="Match checks" description="Re-checked by the server when you confirm." headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {d.checks.map((c) => (
                  <li key={c.id} className="flex items-center gap-2">
                    {c.ok ? <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> : <CircleX aria-hidden="true" className="size-4 text-destructive" />}
                    <span>{c.label}</span>
                    <span className="sr-only">{c.ok ? "passed" : "failed"}</span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          <SectionCard title="Collections in this declaration" description="Membership was fixed by the server at declaration and cannot change." headingLevel={3}>
            <BatchMembers details={d} />
          </SectionCard>
          {d.exceptions.length > 0 && (
            <SectionCard title={collector ? "Review feedback" : "Linked exceptions"} headingLevel={3}>
              <ul className="flex flex-col gap-3 text-sm">
                {d.exceptions.map((e) => (
                  <li key={e.id} className="rounded-lg border border-border bg-elevated px-3 py-2">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-mono text-xs">{e.reference}</span> · {e.category ? EXCEPTION_CATEGORY[e.category] : e.title}
                        {e.assignedToName ? <span className="text-muted-foreground"> · {e.assignedToName}</span> : null}
                      </span>
                      <StatusBadge status={LIVE_EXCEPTION_STATUS[e.status]} />
                    </span>
                    {e.feedback?.map((f, i) => (
                      <p key={i} className="mt-2 text-sm">
                        <span className="text-xs text-muted-foreground">
                          {f.kind === "clarification_request" ? "Bank Officer asked" : f.kind === "clarification_response" ? "You answered" : "Note"} · {when(f.createdAt)}
                        </span>
                        <span className="block">{f.body}</span>
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          {d.events && d.events.length > 0 && (
            <SectionCard title="Workflow history" headingLevel={3}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {d.events.map((e) => (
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

      {b && (
        <>
          {role === "administrator" && (
            <ReviewerDialog
              open={dialog === "assign"}
              onOpenChange={(o) => setDialog(o ? "assign" : null)}
              reference={b.reference}
              makerId={b.collectorId}
              description="Choose an active Bank Officer to count and reconcile this declaration."
              onAssign={(reviewerId) => act(() => api.assignReviewer(b.id, reviewerId), "Reviewer assigned")}
            />
          )}
          <FormDialog
            open={dialog === "match"}
            onOpenChange={(o) => setDialog(o ? "match" : null)}
            title={`Confirm ${b.reference} as matched?`}
            description="Only when every collection is approved, the declaration equals the approved total and your own count of the physical cash agrees."
            submitLabel="Confirm match"
            pending={isPending}
            error={error}
            onSubmit={() => {
              const pesewas = amount(counted, "counted cash")
              if (pesewas !== null) void act(() => api.match(b.id, pesewas, text), "Declaration matched")
            }}
          >
            <MoneyField label="Cash you counted (GHS)" value={counted} onChange={setCounted} description={`Declared ${formatGhs(b.declaredPesewas)}`} />
            <TextareaField label="Notes (optional)" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          </FormDialog>
          <FormDialog
            open={dialog === "flag"}
            onOpenChange={(o) => setDialog(o ? "flag" : null)}
            title={`Flag a discrepancy on ${b.reference}`}
            description="An exception is opened and assigned to you. Nothing is approved, posted or changed."
            submitLabel="Flag discrepancy"
            submitVariant="destructive"
            pending={isPending}
            error={error}
            onSubmit={() => {
              const pesewas = amount(counted, "counted cash")
              if (pesewas === null) return
              if (text.trim().length < 10) return setError("Describe the discrepancy (at least 10 characters).")
              void act(() => api.flag(b.id, pesewas, text.trim()), "Discrepancy flagged")
            }}
          >
            <MoneyField label="Cash you counted (GHS)" value={counted} onChange={setCounted} />
            <TextareaField label="What does not agree?" required value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          </FormDialog>
          <FormDialog
            open={dialog === "resolve"}
            onOpenChange={(o) => setDialog(o ? "resolve" : null)}
            title={`Resolve ${b.reference}`}
            description="Allowed only when nothing is pending and your counted cash plus documented returns exactly equal the collected cash. Otherwise escalate."
            submitLabel="Resolve"
            pending={isPending}
            error={error}
            size="lg"
            onSubmit={() => {
              const c = amount(counted, "counted cash")
              const r = c === null ? null : amount(returned, "returned cash")
              if (c === null || r === null) return
              if (text.trim().length < 20) return setError("Record the supporting explanation (at least 20 characters).")
              void act(() => api.resolve(b.id, { countedPesewas: c, returnedPesewas: r, outcome, notes: text.trim() }), "Discrepancy resolved")
            }}
          >
            <FormGrid>
              <MoneyField label="Cash counted (GHS)" value={counted} onChange={setCounted} />
              <MoneyField label="Documented cash returned (GHS)" value={returned} onChange={setReturned} description="Only for rejected or reversed collections" />
            </FormGrid>
            <SelectField
              label="Outcome"
              required
              value={outcome}
              onChange={(e) => setOutcome(e.target.value as ResolutionOutcome)}
              options={(Object.keys(RESOLUTION_OUTCOME) as ResolutionOutcome[]).filter((o) => o !== "not_an_issue").map((o) => ({ value: o, label: RESOLUTION_OUTCOME[o] }))}
            />
            <TextareaField label="Evidence and explanation" required value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          </FormDialog>
          <FormDialog
            open={dialog === "escalate"}
            onOpenChange={(o) => setDialog(o ? "escalate" : null)}
            title={`Escalate ${b.reference}`}
            description="Administrators are notified. Use this when the difference cannot be explained with evidence."
            submitLabel="Escalate"
            pending={isPending}
            error={error}
            onSubmit={() => (text.trim().length < 10 ? setError("Give the reason (at least 10 characters).") : void act(() => api.escalate(b.id, text.trim()), "Discrepancy escalated"))}
          >
            <TextareaField label="Reason" required value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          </FormDialog>
          {clarification && (
            <FormDialog
              open={dialog === "clarify"}
              onOpenChange={(o) => setDialog(o ? "clarify" : null)}
              title={collector ? "Respond to the Bank Officer" : "Ask the Collector for clarification"}
              description={collector ? "Your answer is added to the investigation history and cannot be edited." : "The Collector sees this question and is notified. Internal notes stay internal."}
              submitLabel={collector ? "Send response" : "Send question"}
              pending={isPending}
              error={error}
              onSubmit={() => (text.trim().length < 3 ? setError("Write at least 3 characters.") : void act(() => api.note(clarification.id, text.trim(), !collector), collector ? "Response sent" : "Clarification requested"))}
            >
              <TextareaField label={collector ? "Your response" : "Question"} required value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
            </FormDialog>
          )}
        </>
      )}
    </DetailSheet>
  )
}
