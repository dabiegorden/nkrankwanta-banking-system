import { Bell } from "lucide-react"
import { Link } from "react-router"

import { usePortal } from "@/components/dashboard/portal"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { buttonVariants } from "@/components/ui/button"
import { NOTIFICATION_CATEGORY } from "@/lib/banking-labels"
import { visibleNotifications } from "@/lib/banking-selectors"
import { formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { BankingDataset } from "@/src/types/banking.types"

/** The newest notifications addressed to the signed-in user, linking to this portal's own pages. */
export function LatestNotifications({ data, now, userId, limit = 4 }: { data: BankingDataset; now: number; userId: string; limit?: number }) {
  const portal = usePortal()
  const latest = visibleNotifications(data, portal.role, userId).slice(0, limit)
  return (
    <SectionCard
      title="Notifications"
      icon={Bell}
      action={
        portal.notificationsPath && (
          <Link to={portal.notificationsPath} className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
            View all
          </Link>
        )
      }
    >
      {latest.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notifications.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {latest.map((n) => {
            const target = n.link ? portal.resolveLink(n.link) : null
            const unread = !n.readBy.includes(userId)
            return (
              <li key={n.id} className="flex items-start gap-2.5">
                <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", unread ? "bg-primary" : "ring-1 ring-border")} />
                <div className="min-w-0">
                  {target ? (
                    <Link to={target} className={cn("block text-sm leading-snug hover:text-primary", unread && "font-semibold")}>
                      {n.title}
                    </Link>
                  ) : (
                    <p className={cn("text-sm leading-snug", unread && "font-semibold")}>{n.title}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {NOTIFICATION_CATEGORY[n.category]} · {formatRelative(n.createdAt, now)}
                    {unread && <span className="sr-only"> (unread)</span>}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}
