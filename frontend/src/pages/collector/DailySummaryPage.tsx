import { useMemo, useState } from "react"
import { BadgeCheck, CalendarCheck, CircleAlert, Coins, FileCheck2, Footprints, Hourglass, Printer, Scale, Send, XCircle } from "lucide-react"
import { useSearchParams } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { CheckboxField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { COLLECTION_METHOD, RECONCILIATION_STATUS, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, maskAccountNumber, parseCedisToPesewas, pesewasToDecimal, startOfDay } from "@/lib/banking-rules"
import { batchTotals, collectionDay, collectorCollections, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { declarableCollections } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue, toDateInputValue } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

type Totals = { count: number; submitted: number; approved: number; pending: number; rejected: number }

function totalsOf(list: readonly Transaction[]): Totals {
  const t: Totals = { count: list.length, submitted: 0, approved: 0, pending: 0, rejected: 0 }
  for (const tx of list) {
    t.submitted += tx.amount
    if (affectsBalance(tx.status)) t.approved += tx.amount
    else if (tx.status === "pending_verification") t.pending += tx.amount
    else t.rejected += tx.amount
  }
  return t
}

export function DailySummaryPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [params, setParams] = useSearchParams()
  const [viewId, openView, closeView] = useViewParam()
  const collectorId = collectorIdFor(data, userId) ?? ""
  const dateValue = params.get("date") ?? toDateInputValue(now)
  const parsed = fromDateInputValue(dateValue)
  const day = Number.isNaN(parsed) ? startOfDay(now) : startOfDay(parsed)

  const records = useMemo(() => collectorCollections(data, collectorId, userId).filter((t) => collectionDay(t) === day), [data, collectorId, userId, day])
  const totals = totalsOf(records)
  const visits = data.visits.filter((v) => v.collectorId === collectorId && startOfDay(v.visitedAt) === day)
  const batches = data.reconciliations.filter((b) => b.collectorId === collectorId && startOfDay(b.businessDate) === day)
  const declared = batches.reduce((n, b) => n + b.declaredTotal, 0)
  const breakdown = useMemo(() => {
    const map = new Map<string, Totals & { label: string }>()
    for (const tx of records) {
      const key = `${tx.type}|${tx.collectionMethod ?? "unknown"}`
      const label = `${TRANSACTION_TYPE[tx.type]} · ${tx.collectionMethod ? COLLECTION_METHOD[tx.collectionMethod] : "Method not recorded"}`
      const row = map.get(key) ?? { label, ...totalsOf([]) }
      const add = totalsOf([tx])
      map.set(key, { label, count: row.count + 1, submitted: row.submitted + add.submitted, approved: row.approved + add.approved, pending: row.pending + add.pending, rejected: row.rejected + add.rejected })
    }
    return [...map.values()].sort((a, b) => b.submitted - a.submitted)
  }, [records])

  const columns: DataTableColumn<Transaction>[] = [
    { id: "ref", header: "Reference", cell: (t) => <RecordLink to="/collector/transactions" id={t.id} mono>{t.id}</RecordLink>, sortValue: (t) => t.id },
    { id: "time", header: "Collected", cell: (t) => <span className="tabular-nums">{formatDateTime(t.collectedAt ?? t.createdAt)}</span>, sortValue: (t) => t.collectedAt ?? t.createdAt, exportValue: (t) => formatDateTime(t.collectedAt ?? t.createdAt) },
    { id: "customer", header: "Customer", cell: (t) => customerName(data, t.customerId), sortValue: (t) => customerName(data, t.customerId).toLowerCase(), exportValue: (t) => customerName(data, t.customerId) },
    { id: "account", header: "Account", cell: (t) => <span className="font-mono text-xs">{maskAccountNumber(getIndex(data).accountsById.get(t.accountId)?.accountNumber ?? "")}</span>, exportValue: (t) => maskAccountNumber(getIndex(data).accountsById.get(t.accountId)?.accountNumber ?? ""), hideable: true },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type] },
    { id: "amount", header: "Amount", cell: (t) => <span className="font-semibold">{formatGhs(t.amount)}</span>, sortValue: (t) => t.amount, exportValue: (t) => pesewasToDecimal(t.amount), align: "right" },
    { id: "status", header: "Verification", cell: (t) => <StatusBadge status={TRANSACTION_STATUS[t.status]} />, sortValue: (t) => t.status, exportValue: (t) => TRANSACTION_STATUS[t.status].label },
    { id: "batch", header: "Declaration", cell: (t) => <RecordLink to="/collector/daily-summary" id={t.batchId} mono>{t.batchId}</RecordLink>, sortValue: (t) => t.batchId ?? "", exportValue: (t) => t.batchId ?? "" },
  ]
  const viewing = viewId ? data.reconciliations.find((b) => b.id === viewId && b.collectorId === collectorId) : undefined

  return (
    <>
      <PageHeader
        title="Daily Summary"
        description="Your collections for one business day, and the cash declaration you hand over for independent reconciliation."
        actions={
          <>
            <DateFilter
              label="Business date"
              value={toDateInputValue(day)}
              onChange={(value) =>
                setParams((current) => {
                  const next = new URLSearchParams(current)
                  if (value) next.set("date", value)
                  else next.delete("date")
                  return next
                })
              }
            />
            <Button variant="secondary" size="lg" className="self-end" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print summary
            </Button>
          </>
        }
      />
      <p className="hidden text-sm print:block">
        Daily collection summary · {formatDate(day)} · {data.users.find((u) => u.id === userId)?.displayName} · fictional academic demonstration record
      </p>
      <section aria-label={`Figures for ${formatDate(day)}`} className="@container">
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
          <StatCard icon={Footprints} label="Customer visits" value={visits.length} hint={formatDate(day)} />
          <StatCard icon={CalendarCheck} accent="info" label="Collections submitted" value={totals.count} hint={formatGhs(totals.submitted)} />
          <StatCard icon={BadgeCheck} accent="success" label="Approved value" value={formatGhs(totals.approved)} hint="Independently verified" />
          <StatCard icon={Hourglass} accent="warning" label="Pending value" value={formatGhs(totals.pending)} hint="Not yet money posted" />
          <StatCard icon={XCircle} accent="warning" label="Rejected value" value={formatGhs(totals.rejected)} />
          <StatCard icon={Coins} accent="violet" label="Declared cash" value={batches.length ? formatGhs(declared) : "Not declared"} hint="Your hand-over declaration" />
          <StatCard
            icon={Scale}
            label="Reconciliation"
            value={batches.length ? `${batches.length} batch${batches.length === 1 ? "" : "es"}` : "None"}
            hint={batches.map((b) => `${b.id}: ${RECONCILIATION_STATUS[b.status].label}`).join(" · ") || "Declare to start reconciliation"}
            className="@md:col-span-2"
          />
        </div>
      </section>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard title="Breakdown by type and method" icon={Coins} contentClassName="px-0 sm:px-0">
            {breakdown.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">No collections on this date.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableCaption className="sr-only">Collections by type and method for {formatDate(day)}</TableCaption>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4 sm:pl-5">Type · method</TableHead>
                      <TableHead className="text-right">Entries</TableHead>
                      <TableHead className="text-right">Submitted</TableHead>
                      <TableHead className="text-right">Approved</TableHead>
                      <TableHead className="text-right">Pending</TableHead>
                      <TableHead className="pr-4 text-right sm:pr-5">Rejected</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {breakdown.map((r) => (
                      <TableRow key={r.label}>
                        <TableCell className="pl-4 sm:pl-5">{r.label}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.count}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatGhs(r.submitted)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatGhs(r.approved)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatGhs(r.pending)}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums sm:pr-5">{formatGhs(r.rejected)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
          <DataTable
            data={records}
            columns={columns}
            getRowId={(t) => t.id}
            caption={`Collections on ${formatDate(day)}`}
            resetKey={String(day)}
            exportName={`daily-summary-${toDateInputValue(day)}`}
            onExported={(n) => void run((s) => s.recordExport("transaction", `Exported own daily collection summary for ${formatDate(day)}`, n), "Export recorded in audit log", { toastError: false })}
            empty={{ title: "No collections on this date", description: "Choose another business date or record a collection." }}
            initialSort={{ id: "time", desc: false }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6 print:hidden">
          <DeclarationForm key={`${day}|${batches.length}`} data={data} day={day} now={now} collectorId={collectorId} userId={userId} />
          <SectionCard title="Declarations for this date" icon={FileCheck2}>
            {batches.length === 0 ? (
              <p className="text-sm text-muted-foreground">No declaration submitted yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {batches.map((b) => (
                  <li key={b.id}>
                    <button type="button" onClick={() => openView(b.id)} className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-left outline-none hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="min-w-0">
                        <span className="block font-mono text-xs text-primary">{b.id}</span>
                        <span className="block text-xs text-muted-foreground">
                          Declared {formatGhs(b.declaredTotal)} · {b.transactionIds.length} entries
                        </span>
                      </span>
                      <StatusBadge status={RECONCILIATION_STATUS[b.status]} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>

      <DetailSheet open={viewId !== null} onClose={closeView} title={viewing ? `Declaration ${viewing.id}` : "Declaration"} description={viewing ? `Business date ${formatDate(viewing.businessDate)}` : undefined} badges={viewing && <StatusBadge status={RECONCILIATION_STATUS[viewing.status]} />}>
        {viewing ? <BatchDetail data={data} batchId={viewing.id} /> : <RecordNotFound label="Declaration" />}
      </DetailSheet>
    </>
  )
}

function BatchDetail({ data, batchId }: { data: BankingDataset; batchId: string }) {
  const batch = data.reconciliations.find((b) => b.id === batchId)!
  const totals = batchTotals(data, batch)
  return (
    <div className="flex flex-col gap-4">
      <DetailList
        items={[
          { label: "Declared cash", value: formatGhs(totals.declared) },
          { label: "Approved postings", value: formatGhs(totals.approved) },
          { label: "Pending verification", value: formatGhs(totals.pending) },
          { label: "Rejected entries", value: formatGhs(totals.rejected) },
          { label: "Difference (declared − approved)", value: formatGhs(totals.difference) },
          { label: "Submitted", value: formatDateTime(batch.submittedAt) },
          { label: "Reviewing officer", value: batch.reviewerId ? userName(data, batch.reviewerId) : "Not yet assigned" },
          { label: "Entries", value: batch.transactionIds.join(", "), wide: true },
        ]}
      />
      {batch.notes.length > 0 && (
        <ul className="flex flex-col gap-2">
          {batch.notes.map((n) => (
            <li key={n.id} className="rounded-lg border border-border bg-surface px-3 py-2 text-sm">
              <p className="break-words">{n.text}</p>
              <p className="text-xs text-muted-foreground">
                {userName(data, n.authorId)} · {formatDateTime(n.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <DemoNotice title="Reconciled independently">Only a bank officer can mark a declaration matched, flag a discrepancy or resolve it. Amounts are compared, never changed.</DemoNotice>
    </div>
  )
}

/** Declares the cash handed over for the day's undeclared collections. Each collection can be declared once. */
function DeclarationForm({ data, day, now, collectorId, userId }: { data: BankingDataset; day: number; now: number; collectorId: string; userId: string }) {
  const { pending, run } = useBankingAction()
  const eligible = declarableCollections(data, collectorId, userId, day)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(eligible.map((t) => t.id)))
  const [declared, setDeclared] = useState("")
  const [note, setNote] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const chosen = eligible.filter((t) => selected.has(t.id))
  const chosenTotals = totalsOf(chosen)
  const tooOld = day < startOfDay(now) - 14 * DAY_MS

  async function submit() {
    const text = declared.trim()
    const amount = text === "0" || /^0+(\.0{1,2})?$/.test(text) ? 0 : parseCedisToPesewas(text)
    const fields: Record<string, string> = {}
    if (amount === null) fields.declaredTotal = "Enter the cash total you are handing over, e.g. 450 or 450.50."
    if (chosen.length === 0) fields.transactionIds = "Select at least one collection to declare."
    setErrors(fields)
    if (Object.keys(fields).length) return
    const result = await run((s) => s.submitCollectionDeclaration({ businessDate: day, declaredTotal: amount!, transactionIds: chosen.map((t) => t.id), note }), "Declaration submitted for reconciliation", { toastError: false })
    if (!result.ok) {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  return (
    <SectionCard title="Collection declaration" icon={Send} description="Declare the cash you hand over. A bank officer reconciles it against approved postings.">
      {eligible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tooOld ? "Declarations are accepted for the last 14 days only." : "Every collection for this date is already declared, or there are none."}</p>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (confirmed && !pending) void submit()
          }}
        >
          {formError && (
            <Alert variant="destructive" role="alert">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Collections included ({chosen.length} of {eligible.length})</legend>
            <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
              {eligible.map((t) => (
                <li key={t.id}>
                  <label className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                    <Checkbox
                      checked={selected.has(t.id)}
                      onCheckedChange={(on) =>
                        setSelected((s) => {
                          const next = new Set(s)
                          if (on === true) next.add(t.id)
                          else next.delete(t.id)
                          return next
                        })
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-xs">{t.id}</span>
                      <span className="block truncate text-xs text-muted-foreground">{customerName(data, t.customerId)}</span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                      <span className="text-[0.7rem] text-muted-foreground">{TRANSACTION_STATUS[t.status].label}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {errors.transactionIds && <p className="text-sm text-[#F87171]">{errors.transactionIds}</p>}
          </fieldset>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-md bg-surface px-2.5 py-2">
              <dt className="text-muted-foreground">Submitted (selected)</dt>
              <dd className="font-semibold tabular-nums">{formatGhs(chosenTotals.submitted)}</dd>
            </div>
            <div className="rounded-md bg-surface px-2.5 py-2">
              <dt className="text-muted-foreground">Approved so far</dt>
              <dd className="font-semibold tabular-nums">{formatGhs(chosenTotals.approved)}</dd>
            </div>
          </dl>
          <TextField label="Declared cash total (GHS)" required inputMode="decimal" autoComplete="off" placeholder="0.00" value={declared} onChange={(e) => setDeclared(e.target.value)} error={errors.declaredTotal} description="Count the cash yourself. This figure is kept separate from the calculated totals above." />
          <TextareaField label="Note (optional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
          <CheckboxField checked={confirmed} onCheckedChange={setConfirmed} label="I confirm this is the cash I am handing over for the selected collections." description="You cannot mark it reconciled or resolve differences yourself." />
          <Button type="submit" size="lg" disabled={!confirmed || pending}>
            {pending ? <Spinner aria-hidden="true" /> : <Send aria-hidden="true" />} Submit declaration
          </Button>
        </form>
      )}
    </SectionCard>
  )
}
