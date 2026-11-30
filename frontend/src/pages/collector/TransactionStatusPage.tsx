import { useState } from "react"
import { BadgeCheck, CircleDot, FilePenLine, Hourglass, Undo2, XCircle, type LucideIcon } from "lucide-react"

import { CollectionDetailSheet } from "@/components/collector/CollectionDetailSheet"
import { collectorIdFor } from "@/components/collector/collector-portal"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter } from "@/components/dashboard/TableFilters"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { Button } from "@/components/ui/button"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { collectorCollections, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { correctionBlocker, correctionFor } from "@/lib/banking-workflow"
import { formatDateTime, formatDuration, formatGhs } from "@/lib/format"
import { cn, matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

type View = "pending" | "approved" | "rejected" | "reversed" | "corrections" | "all"
const PAGE = 20

export function TransactionStatusPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("pending")
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(PAGE)
  const all = collectorCollections(data, collectorIdFor(data, userId) ?? "", userId)
  const requested = (t: Transaction) => (getIndex(data).approvalsByItem.get(t.id) ?? []).some((a) => a.action === "correction_requested")
  const filters: Record<View, (t: Transaction) => boolean> = {
    pending: (t) => t.status === "pending_verification",
    approved: (t) => t.status === "approved",
    rejected: (t) => t.status === "rejected",
    reversed: (t) => t.status === "reversed",
    corrections: (t) => t.correctionOf !== null || (t.status === "rejected" && requested(t)),
    all: () => true,
  }
  const list = all.filter(filters[view]).filter((t) => matchesQuery(query, t.id, customerName(data, t.customerId), t.correctionOf))
  const needCorrection = all.filter((t) => t.status === "rejected" && correctionBlocker(data, t, userId) === null).length

  return (
    <>
      <PageHeader title="Transaction Status" description="Follow each submission from collection to independent decision. Pending entries do not count in any balance; rejected entries are kept unchanged and can be corrected only through a new, linked submission." />
      {needCorrection > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/8 px-3 py-2 text-sm">
          <FilePenLine aria-hidden="true" className="size-4 text-primary" />
          {needCorrection} rejected submission{needCorrection === 1 ? "" : "s"} can be corrected. Open the Corrections tab.
        </p>
      )}
      <QueueTabs
        label="Transaction status views"
        value={view}
        onChange={(v) => {
          setView(v)
          setLimit(PAGE)
        }}
        views={[
          { value: "pending", label: "Pending verification", count: all.filter(filters.pending).length },
          { value: "approved", label: "Approved", count: all.filter(filters.approved).length },
          { value: "rejected", label: "Rejected", count: all.filter(filters.rejected).length },
          { value: "reversed", label: "Reversed", count: all.filter(filters.reversed).length },
          { value: "corrections", label: "Corrections", count: all.filter(filters.corrections).length },
          { value: "all", label: "All", count: all.length },
        ]}
      >
        <div className="flex flex-col gap-3">
          <SearchFilter value={query} onChange={setQuery} placeholder="Reference or customer" />
          {list.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">No submissions in this view.</p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Submissions">
              {list.slice(0, limit).map((t) => (
                <StatusCard key={t.id} data={data} tx={t} now={now} userId={userId} onOpen={openView} />
              ))}
            </ul>
          )}
          {list.length > limit && (
            <Button variant="secondary" className="self-center" onClick={() => setLimit((l) => l + PAGE)}>
              Show more ({list.length - limit} remaining)
            </Button>
          )}
        </div>
      </QueueTabs>
      <CollectionDetailSheet txId={viewId} onClose={closeView} />
    </>
  )
}

type Stage = { label: string; icon: LucideIcon; state: "done" | "current" | "todo" | "failed" }

/** The three lifecycle stages shown inline: submitted, independent review, decision. */
function stages(tx: Transaction): Stage[] {
  const decided = tx.status !== "pending_verification"
  const decision: Stage =
    tx.status === "rejected"
      ? { label: "Rejected", icon: XCircle, state: "failed" }
      : tx.status === "reversed"
        ? { label: "Approved, then reversed", icon: Undo2, state: "done" }
        : tx.status === "approved"
          ? { label: "Approved", icon: BadgeCheck, state: "done" }
          : { label: "Decision", icon: CircleDot, state: "todo" }
  return [
    { label: "Submitted", icon: CircleDot, state: "done" },
    { label: decided ? "Reviewed" : "Awaiting review", icon: Hourglass, state: decided ? "done" : "current" },
    decision,
  ]
}

function StatusCard({ data, tx, now, userId, onOpen }: { data: BankingDataset; tx: Transaction; now: number; userId: string; onOpen: (id: string) => void }) {
  const correction = correctionFor(data, tx.id)
  const canCorrect = tx.status === "rejected" && correctionBlocker(data, tx, userId) === null
  return (
    <li className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4", canCorrect ? "border-primary/50" : "border-border")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <button type="button" onClick={() => onOpen(tx.id)} className="rounded font-mono text-sm font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {tx.id}
          </button>
          <p className="text-xs text-muted-foreground">
            {customerName(data, tx.customerId)} · {TRANSACTION_TYPE[tx.type]} · submitted {formatDateTime(tx.createdAt)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="font-heading text-lg font-extrabold tabular-nums">{formatGhs(tx.amount)}</span>
          <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
        </div>
      </div>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={`Progress of ${tx.id}`}>
        {stages(tx).map((stage, i) => (
          <li key={stage.label} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="h-px w-5 bg-border" />}
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5",
                stage.state === "done" && "border-success/40 text-success",
                stage.state === "current" && "border-info/40 text-info",
                stage.state === "todo" && "border-border text-muted-foreground",
                stage.state === "failed" && "border-destructive/40 text-[#F87171]"
              )}
            >
              <stage.icon aria-hidden="true" className="size-3" />
              {stage.label}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-subtle-foreground">
        {tx.status === "pending_verification"
          ? `Waiting ${formatDuration(now - tx.createdAt)} for an independent officer.`
          : `${tx.status === "rejected" ? "Rejected" : "Decided"} by ${userName(data, tx.reviewedBy)}${tx.reviewedAt ? ` on ${formatDateTime(tx.reviewedAt)}` : ""}.`}
        {tx.reviewReason && <span className="block break-words">Reason: {tx.reviewReason}</span>}
        {tx.correctionOf && <span className="block text-violet-soft">Corrected resubmission of {tx.correctionOf}.</span>}
        {correction && <span className="block text-violet-soft">Corrected by {correction.id} ({TRANSACTION_STATUS[correction.status].label.toLowerCase()}).</span>}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={canCorrect ? "default" : "secondary"} onClick={() => onOpen(tx.id)}>
          {canCorrect ? (
            <>
              <FilePenLine aria-hidden="true" /> Review and correct
            </>
          ) : (
            "View timeline"
          )}
        </Button>
      </div>
    </li>
  )
}
