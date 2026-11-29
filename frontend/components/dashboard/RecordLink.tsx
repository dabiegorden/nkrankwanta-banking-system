import type { ReactNode } from "react"
import { Link } from "react-router"

import { cn } from "@/lib/utils"

/**
 * Link that opens a record's detail panel on its management page. Without a
 * route (the portal has no page for that record type) it renders plain text.
 */
export function RecordLink({
  to,
  id,
  children,
  mono = false,
  className,
}: {
  to: string | undefined
  id: string | null
  children: ReactNode
  mono?: boolean
  className?: string
}) {
  if (!id) return <span className="text-muted-foreground">—</span>
  if (!to) return <span className={cn(mono && "font-mono text-xs", className)}>{children}</span>
  return (
    <Link
      to={`${to}?view=${encodeURIComponent(id)}`}
      className={cn(
        "rounded font-medium text-foreground underline-offset-4 outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        mono && "font-mono text-xs text-primary",
        className
      )}
    >
      {children}
    </Link>
  )
}
