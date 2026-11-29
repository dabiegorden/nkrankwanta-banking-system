import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

export type StatAccent = "primary" | "violet" | "success" | "warning" | "info"

const ACCENTS: Record<StatAccent, string> = {
  primary: "bg-primary/12 text-primary ring-primary/25",
  violet: "bg-violet/15 text-violet-soft ring-violet/30",
  success: "bg-success/12 text-success ring-success/25",
  warning: "bg-warning/12 text-warning ring-warning/25",
  info: "bg-info/12 text-info ring-info/25",
}

/** Summary figure tile used across management pages. */
export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  accent = "primary",
  children,
  className,
}: {
  icon: LucideIcon
  label: string
  value: ReactNode
  hint?: ReactNode
  accent?: StatAccent
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-3 overflow-hidden rounded-xl border border-border bg-card p-4", className)}>
      <div className="flex items-start gap-3">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full ring-1", ACCENTS[accent])}>
          <Icon aria-hidden="true" className="size-[1.15rem]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.8rem] font-medium text-subtle-foreground">{label}</p>
          <p className="mt-0.5 truncate font-heading text-xl font-extrabold tracking-tight tabular-nums sm:text-[1.4rem]">{value}</p>
        </div>
      </div>
      {(hint || children) && (
        <div className="flex items-end justify-between gap-2">
          {hint && <div className="min-w-0 text-xs text-muted-foreground">{hint}</div>}
          {children}
        </div>
      )}
    </div>
  )
}

/** Responsive grid for StatCards. */
export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4", className)}>{children}</div>
}
