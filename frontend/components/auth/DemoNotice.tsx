import type { ReactNode } from "react"
import { FlaskConical } from "lucide-react"

import { cn } from "@/lib/utils"

/** Clearly labels simulated behaviour so it is never mistaken for a live control. */
export function DemoNotice({
  title = "Demo environment",
  children,
  className,
}: {
  title?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div
      role="note"
      className={cn(
        "flex gap-3 rounded-lg border border-violet/35 bg-violet/10 px-3.5 py-3 text-left text-sm",
        className
      )}
    >
      <FlaskConical aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-violet-soft" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold text-violet-soft">{title}</p>
        <div className="leading-relaxed text-subtle-foreground">{children}</div>
      </div>
    </div>
  )
}
