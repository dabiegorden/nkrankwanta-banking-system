import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/** Titled surface for dashboard widgets and page sections. */
export function SectionCard({
  title,
  description,
  icon: Icon,
  action,
  children,
  className,
  contentClassName,
  headingLevel = 2,
}: {
  title: string
  description?: string
  icon?: LucideIcon
  action?: ReactNode
  children: ReactNode
  className?: string
  contentClassName?: string
  headingLevel?: 2 | 3
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3"
  return (
    <section className={cn("flex min-w-0 flex-col rounded-xl border border-border bg-card", className)}>
      <header className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          {Icon && <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />}
          <div className="min-w-0">
            <Heading className="text-base leading-snug font-bold">{title}</Heading>
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0 print:hidden">{action}</div>}
      </header>
      <div className={cn("flex-1 px-4 pt-3 pb-4 sm:px-5", contentClassName)}>{children}</div>
    </section>
  )
}
