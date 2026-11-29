import { Bell, CheckCheck } from "lucide-react"
import { useNavigate } from "react-router"

import type { PortalConfig } from "@/components/dashboard/portal"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useNow } from "@/hooks/use-now"
import { NOTIFICATION_CATEGORY } from "@/lib/banking-labels"
import { visibleNotifications } from "@/lib/banking-selectors"
import { announceResult } from "@/lib/feedback"
import { formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData, useBankingStore } from "@/src/stores/bankingStore"

/** In-app notifications only. No email or SMS is sent. */
export function NotificationBell({ portal }: { portal: PortalConfig }) {
  const data = useBankingData()
  const mutate = useBankingStore((state) => state.mutate)
  const userId = useAuthStore((state) => state.user?.id ?? "")
  const navigate = useNavigate()
  const now = useNow()

  const notifications = visibleNotifications(data, portal.role, userId)
  const unread = notifications.filter((n) => !n.readBy.includes(userId))
  const latest = notifications.slice(0, 6)

  async function openNotification(id: string, link: string | null) {
    await mutate((service) => service.markNotificationsRead([id]))
    const target = link ? portal.resolveLink(link) : null
    if (target) navigate(target)
  }

  async function markAll() {
    const result = await mutate((service) => service.markNotificationsRead("all"))
    announceResult(result, { title: "All notifications marked as read" })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-lg" className="relative rounded-full" aria-label={`Notifications, ${unread.length} unread`} />
        }
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread.length > 0 && (
          <span aria-hidden="true" className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.62rem] font-bold text-primary-foreground tabular-nums">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between px-3 py-2.5 text-sm font-semibold text-foreground">
            Notifications
            <span className="text-xs font-normal text-muted-foreground">{unread.length} unread</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-0" />
        <DropdownMenuGroup className="max-h-80 overflow-y-auto p-1">
          {latest.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications.</p>}
          {latest.map((n) => {
            const isUnread = !n.readBy.includes(userId)
            return (
              <DropdownMenuItem key={n.id} onClick={() => openNotification(n.id, n.link)} className="items-start gap-2.5 px-2.5 py-2">
                <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", isUnread ? "bg-primary" : "bg-transparent ring-1 ring-border")} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className={cn("text-sm leading-snug", isUnread ? "font-semibold" : "text-subtle-foreground")}>
                    {n.title}
                    {isUnread && <span className="sr-only"> (unread)</span>}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{n.message}</span>
                  <span className="text-[0.7rem] text-muted-foreground">
                    {NOTIFICATION_CATEGORY[n.category]} · {formatRelative(n.createdAt, now)}
                  </span>
                </span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-0" />
        <DropdownMenuGroup className="flex gap-1 p-1">
          <DropdownMenuItem onClick={markAll} disabled={unread.length === 0} className="flex-1 justify-center">
            <CheckCheck aria-hidden="true" />
            Mark all read
          </DropdownMenuItem>
          {portal.notificationsPath && (
            <DropdownMenuItem onClick={() => navigate(portal.notificationsPath!)} className="flex-1 justify-center font-medium text-primary">
              View all
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
