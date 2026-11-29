import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type DetailItem = { label: string; value: ReactNode; wide?: boolean }

/** Accessible label/value grid for record details. */
export function DetailList({ items, className }: { items: DetailItem[]; className?: string }) {
  return (
    <dl className={cn("grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2", className)}>
      {items.map((item) => (
        <div key={item.label} className={cn("flex min-w-0 flex-col gap-1 bg-surface px-3.5 py-3", item.wide && "sm:col-span-2")}>
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="text-sm font-medium break-words text-foreground tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
