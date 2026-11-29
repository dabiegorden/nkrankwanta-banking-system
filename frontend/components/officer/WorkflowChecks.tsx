import { CircleAlert, CircleCheck, CircleX } from "lucide-react"

import type { CheckStatus, WorkflowCheck } from "@/lib/banking-workflow"
import { cn } from "@/lib/utils"

const STATUS: Record<CheckStatus, { icon: typeof CircleCheck; label: string; className: string }> = {
  pass: { icon: CircleCheck, label: "Passed", className: "text-success" },
  warn: { icon: CircleAlert, label: "Review", className: "text-warning" },
  fail: { icon: CircleX, label: "Blocks action", className: "text-[#F87171]" },
}

/**
 * Validation results from the shared workflow rules. Each row states its
 * outcome in words, so meaning never depends on colour or icon alone.
 */
export function WorkflowChecks({ checks, label }: { checks: WorkflowCheck[]; label: string }) {
  const failing = checks.filter((c) => c.status === "fail").length
  const warnings = checks.filter((c) => c.status === "warn").length
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {failing ? `${failing} check(s) block this action.` : "No blocking checks."} {warnings ? `${warnings} item(s) need your attention.` : ""}
      </p>
      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
        {checks.map((check) => {
          const status = STATUS[check.status]
          return (
            <li key={check.id} className={cn("flex gap-3 px-3 py-2.5", check.status === "fail" && "bg-destructive/[0.06]")}>
              <status.icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", status.className)} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {check.label} <span className={cn("text-xs font-semibold", status.className)}>· {status.label}</span>
                </p>
                <p className="text-xs break-words text-muted-foreground">{check.detail}</p>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
