import type { ReactNode } from "react"

/** Compact labelled figure for detail panels. */
export function MiniStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold tabular-nums">{value}</p>
    </div>
  )
}

export type SimpleListItem = { key: string; primary: ReactNode; secondary?: ReactNode; trailing?: ReactNode }

/** Bordered list of related records inside detail panels and tabs. */
export function SimpleList({ items, empty }: { items: SimpleListItem[]; empty: string }) {
  if (items.length === 0) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
      {items.map((item) => (
        <li key={item.key} className="flex items-center justify-between gap-3 px-3 py-2.5">
          <span className="flex min-w-0 flex-col">
            {item.primary}
            {item.secondary && <span className="truncate text-xs text-muted-foreground">{item.secondary}</span>}
          </span>
          {item.trailing && <span className="shrink-0">{item.trailing}</span>}
        </li>
      ))}
    </ul>
  )
}
