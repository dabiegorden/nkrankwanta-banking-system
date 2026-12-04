import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Banknote, CheckCircle2, CloudOff, Scale } from "lucide-react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { LiveReconciliationSheet } from "@/components/dashboard/LiveReconciliationSheet"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { pesewasToDecimal } from "@/lib/banking-rules"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { queryKeys } from "@/src/services/query-keys"
import { BATCH_STATUS, parseCashAmount, RECONCILIATION_KEYS, reconciliationService as api } from "@/src/services/reconciliation.service"
import { useAuthStore } from "@/src/stores/authStore"
import { ownLiveQueue, useLiveFieldQueueStore } from "@/src/stores/liveFieldQueueStore"

const accraDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra" }).format(new Date(iso))
const OUTCOME: Record<string, string> = {
  submitted: "Waiting for a Bank Officer to count and reconcile your cash.",
  under_review: "A Bank Officer is reconciling your cash.",
  matched: "Reconciled: your counted cash matched the approved collections.",
  discrepancy: "A difference was found. You may be asked for clarification.",
  escalated: "The difference was escalated for management review.",
  resolved: "The difference was resolved with a documented explanation.",
}

/**
 * Collector's daily cash declaration for one collection date (Africa/Accra).
 * The server lists the eligible synchronized cash collections and fixes the
 * membership and totals; the Collector confirms the physical cash amount.
 * Device-only records are never included: they must be synchronized first
 * or explained, which opens an exception for the reviewer.
 */
export function CashDeclaration({ date }: { date: string }) {
  const userId = useAuthStore((s) => s.user?.id)
  const records = ownLiveQueue(useLiveFieldQueueStore((s) => s.records), userId)
  const unsynced = records.filter((r) => r.kind === "collection" && r.status !== "synchronized" && r.payload.method === "cash" && accraDay(r.payload.collectedAt) === date).length
  const query = useQuery({ queryKey: queryKeys.reconciliation.preview(date), queryFn: () => unwrap(api.preview(date)) })
  const { run, isPending } = useApiAction(RECONCILIATION_KEYS)
  const [selected, open, close] = useViewParam()
  const [declaring, setDeclaring] = useState(false)
  const [amount, setAmount] = useState("")
  const [notes, setNotes] = useState("")
  const [explanation, setExplanation] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<string | undefined>()
  const p = query.data

  function start() {
    setAmount(p ? pesewasToDecimal(p.totals.recordedPesewas) : "")
    setNotes("")
    setExplanation("")
    setConfirmed(false)
    setError(undefined)
    setDeclaring(true)
  }

  async function submit() {
    if (!p) return
    const declaredPesewas = parseCashAmount(amount)
    if (declaredPesewas === null) return setError("Enter the cash you are handing over in cedis, for example 120.50.")
    if (unsynced > 0 && explanation.trim().length < 10) return setError("Synchronize your device first, or explain the unsynchronized records (at least 10 characters).")
    if (!confirmed) return setError("Confirm the declared amount.")
    // The same key is reused on retry so a lost response never creates a second declaration.
    const result = await run(() =>
      api.declare({
        clientSubmissionId: key,
        reportingDate: date,
        declaredPesewas,
        transactionIds: p.eligible.map((r) => r.id),
        notes: notes.trim(),
        unsyncedCount: unsynced,
        unsyncedExplanation: unsynced > 0 ? explanation.trim() : undefined,
        confirm: true,
      })
    )
    if (!result.ok) {
      if (result.error.status !== 0) setKey(crypto.randomUUID())
      return setError(result.error.message)
    }
    setKey(crypto.randomUUID())
    setDeclaring(false)
    toast.add({ title: `Declaration ${result.data.batch.reference} recorded`, description: "Awaiting independent reconciliation.", type: "success" })
  }

  return (
    <SectionCard title="Daily cash declaration" description="Declare the physical cash you collected on this date. The bank calculates the expected totals; nothing here changes a balance.">
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The declaration could not be prepared</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!p && !query.isError && <Skeleton role="status" aria-label="Loading declaration" className="h-32 w-full" />}
      {p && (
        <div className="flex flex-col gap-4">
          {unsynced > 0 && (
            <Alert>
              <CloudOff aria-hidden="true" />
              <AlertTitle>{unsynced} cash record{unsynced === 1 ? " is" : "s are"} still only on this device</AlertTitle>
              <AlertDescription>Synchronize before declaring. If you cannot, you must explain why; the reviewer then investigates before the day can be reconciled.</AlertDescription>
            </Alert>
          )}
          <StatGrid>
            <StatCard icon={Banknote} label="Undeclared cash collections" value={formatGhs(p.totals.recordedPesewas)} hint={`${p.totals.count} synchronized record${p.totals.count === 1 ? "" : "s"}`} />
            <StatCard icon={CheckCircle2} accent="success" label="Approved" value={formatGhs(p.totals.approvedPesewas)} hint={`Pending ${formatGhs(p.totals.pendingPesewas)} · rejected ${formatGhs(p.totals.rejectedPesewas)}`} />
          </StatGrid>
          {p.eligible.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <caption className="sr-only">Undeclared cash collections</caption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead className="hidden sm:table-cell">Customer</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden md:table-cell">Collected / received</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.eligible.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <span className="font-mono text-xs">{r.reference}</span>
                        <span className="block text-xs text-muted-foreground">
                          {TRANSACTION_TYPE[r.type as keyof typeof TRANSACTION_TYPE] ?? r.type}
                          {r.correctsReference ? ` · corrects ${r.correctsReference}` : ""}
                        </span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">{r.customerName}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatGhs(r.amountPesewas)}</TableCell>
                      <TableCell className="hidden text-xs md:table-cell">
                        {formatDateTime(Date.parse(r.collectedAt))}
                        <span className="block text-muted-foreground">received {formatDateTime(Date.parse(r.submittedAt))}</span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={TRANSACTION_STATUS[r.status]} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={Boolean(p.openBatch) || (p.eligible.length === 0 && unsynced === 0)} onClick={start}>
              <Scale aria-hidden="true" /> Declare cash
            </Button>
            <p className="text-xs text-muted-foreground">
              {p.openBatch ? `Declaration ${p.openBatch.reference} for this date is awaiting review.` : p.eligible.length === 0 ? "No undeclared synchronized cash for this date." : p.notice}
            </p>
          </div>
          {p.batches.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="Declarations for this date">
              {p.batches.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                  <span>
                    <span className="font-mono text-xs">{b.reference}</span> · declared {formatGhs(b.declaredPesewas)} · recorded {formatGhs(b.recordedPesewas)}
                    <span className="block text-xs text-muted-foreground">
                      {formatDateTime(Date.parse(b.submittedAt))} · {OUTCOME[b.status]}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <StatusBadge status={BATCH_STATUS[b.status]} />
                    <Button size="sm" variant="secondary" onClick={() => open(b.id)} aria-label={`View ${b.reference}`}>
                      View
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {p && (
        <FormDialog
          open={declaring}
          onOpenChange={setDeclaring}
          title="Declare your cash"
          description={`Collection date ${date}. Recorded synchronized cash: ${formatGhs(p.totals.recordedPesewas)} in ${p.totals.count} record(s). Declare what you actually hold; never adjust it to match.`}
          submitLabel="Submit declaration"
          pending={isPending}
          error={error}
          onSubmit={() => void submit()}
        >
          <TextField label="Cash you are declaring (GHS)" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <TextareaField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          {unsynced > 0 && <TextareaField label="Why are records unsynchronized?" required value={explanation} onChange={(e) => setExplanation(e.target.value)} maxLength={500} />}
          <CheckboxField label="I confirm this is the physical cash I collected and am handing over." description="It cannot be changed after submission." checked={confirmed} onCheckedChange={setConfirmed} />
        </FormDialog>
      )}
      <LiveReconciliationSheet batchId={selected} onClose={close} />
    </SectionCard>
  )
}
