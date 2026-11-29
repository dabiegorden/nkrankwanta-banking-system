import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { APPROVAL_ACTION, AUDIT_RESULT } from "@/lib/banking-labels"
import { getIndex, userName } from "@/lib/banking-selectors"
import { formatDateTime } from "@/lib/format"
import type { BankingDataset } from "@/src/types/banking.types"

type Entry = { key: string; at: number; title: string; detail: string; badge: { label: string; tone: "success" | "warning" | "danger" | "info" | "violet" | "neutral" | "primary" } }

/**
 * Approval decisions and audit events for one or more related records, newest
 * first. Read-only: history can never be edited or removed.
 */
export function RecordHistory({ data, ids, limit = 30 }: { data: BankingDataset; ids: string[]; limit?: number }) {
  const idSet = new Set(ids)
  const approvals = ids.flatMap((id) => getIndex(data).approvalsByItem.get(id) ?? [])
  const entries: Entry[] = [
    ...approvals.map((a) => ({
      key: a.id,
      at: a.at,
      title: `${APPROVAL_ACTION[a.action].label} · ${a.itemId}`,
      detail: `${userName(data, a.actorId)}${a.reason ? ` · ${a.reason}` : ""}`,
      badge: { label: "Decision record", tone: "violet" as const },
    })),
    ...data.auditEvents
      .filter((e) => idSet.has(e.entityId))
      .map((e) => ({
        key: e.id,
        at: e.at,
        title: e.description,
        detail: `${e.actorName} · ${e.action} · ${e.correlationId}`,
        badge: AUDIT_RESULT[e.result],
      })),
  ].sort((a, b) => b.at - a.at)

  if (entries.length === 0) return <p className="py-4 text-sm text-muted-foreground">No history recorded yet.</p>
  return (
    <ol className="flex flex-col gap-3 border-l border-border pl-4">
      {entries.slice(0, limit).map((entry) => (
        <li key={entry.key} className="relative">
          <span aria-hidden="true" className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary" />
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 text-sm font-medium break-words">{entry.title}</p>
            <StatusBadge status={entry.badge} className="h-5" />
          </div>
          <p className="text-xs break-words text-muted-foreground">
            {formatDateTime(entry.at)} · {entry.detail}
          </p>
        </li>
      ))}
      {entries.length > limit && <li className="text-xs text-muted-foreground">Showing the latest {limit} of {entries.length} entries.</li>}
    </ol>
  )
}
