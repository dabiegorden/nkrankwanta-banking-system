import { useState } from "react"
import { Bell, BellOff, CheckCheck, ExternalLink } from "lucide-react"
import { useNavigate } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { usePortal } from "@/components/dashboard/portal"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { NOTIFICATION_CATEGORY, optionsOf } from "@/lib/banking-labels"
import { visibleNotifications } from "@/lib/banking-selectors"
import { formatDateTime, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData, useBankingStore } from "@/src/stores/bankingStore"

const PAGE = 20

/**
 * In-app notification list for the current portal. Shows only notifications
 * addressed to the signed-in user's role, or to them personally, and opens
 * related records on this portal's own pages.
 */
export function NotificationsView({ description }: { description: string }) {
  const portal = usePortal()
  const data = useBankingData()
  const now = useNow()
  const navigate = useNavigate()
  const mutate = useBankingStore((s) => s.mutate)
  const { pending, run } = useBankingAction()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [category, setCategory] = useState("")
  const [readFilter, setReadFilter] = useState("")
  const [limit, setLimit] = useState(PAGE)

  const all = visibleNotifications(data, portal.role, userId)
  const unread = all.filter((n) => !n.readBy.includes(userId))
  const list = all.filter((n) => (!category || n.category === category) && (!readFilter || (readFilter === "unread" ? !n.readBy.includes(userId) : n.readBy.includes(userId))))
  const muted = (Object.entries(data.settings.notificationCategories) as [keyof typeof NOTIFICATION_CATEGORY, boolean][]).filter(([, on]) => !on).map(([c]) => NOTIFICATION_CATEGORY[c])

  async function open(id: string, target: string, isUnread: boolean) {
    if (isUnread) await mutate((s) => s.markNotificationsRead([id]))
    navigate(target)
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        description={description}
        actions={
          <Button size="lg" variant="secondary" disabled={unread.length === 0 || pending} onClick={() => void run((s) => s.markNotificationsRead("all"), "All notifications marked as read")}>
            <CheckCheck aria-hidden="true" /> Mark all as read
          </Button>
        }
      />
      <DemoNotice title="In-app only">No email or SMS is sent. Delivery channels require an approved provider and customer consent in a later phase.</DemoNotice>
      <div className="flex flex-wrap items-end gap-3">
        <SelectFilter label="Category" value={category} onChange={setCategory} options={optionsOf(NOTIFICATION_CATEGORY)} allLabel="All categories" />
        <SelectFilter label="Read state" value={readFilter} onChange={setReadFilter} options={[{ value: "unread", label: "Unread" }, { value: "read", label: "Read" }]} allLabel="All" />
        <p className="pb-2 text-sm text-muted-foreground" aria-live="polite">
          {unread.length} unread of {all.length}
          {muted.length > 0 && ` · muted in settings: ${muted.join(", ")}`}
        </p>
      </div>

      {list.length === 0 ? (
        <Empty className="rounded-xl border border-dashed border-border py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BellOff aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No notifications</EmptyTitle>
            <EmptyDescription>Nothing matches these filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
          {list.slice(0, limit).map((n) => {
            const isUnread = !n.readBy.includes(userId)
            const target = n.link ? portal.resolveLink(n.link) : null
            return (
              <li key={n.id} className={cn("flex flex-col gap-3 border-b border-border p-4 last:border-b-0 sm:flex-row sm:items-start", isUnread && "bg-primary/[0.04]")}>
                <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", isUnread ? "bg-primary/15 text-primary" : "bg-elevated text-muted-foreground")}>
                  <Bell aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={cn("text-sm", isUnread ? "font-semibold" : "text-subtle-foreground")}>{n.title}</p>
                    <StatusBadge status={{ label: NOTIFICATION_CATEGORY[n.category], tone: "neutral" }} />
                    {n.recipientId && <StatusBadge status={{ label: "For you", tone: "violet" }} />}
                    {isUnread && <StatusBadge status={{ label: "Unread", tone: "primary" }} />}
                  </div>
                  <p className="mt-1 text-sm break-words text-muted-foreground">{n.message}</p>
                  <p className="mt-1 text-xs text-muted-foreground" title={formatDateTime(n.createdAt)}>
                    {formatRelative(n.createdAt, now)} · {n.id}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {isUnread && (
                    <Button variant="ghost" size="sm" onClick={() => void mutate((s) => s.markNotificationsRead([n.id]))}>
                      Mark read
                    </Button>
                  )}
                  {target && (
                    <Button variant="secondary" size="sm" onClick={() => void open(n.id, target, isUnread)}>
                      <ExternalLink aria-hidden="true" /> Open record
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {list.length > limit && (
        <Button variant="secondary" className="self-center" onClick={() => setLimit((l) => l + PAGE)}>
          Show more ({list.length - limit} remaining)
        </Button>
      )}
    </>
  )
}
