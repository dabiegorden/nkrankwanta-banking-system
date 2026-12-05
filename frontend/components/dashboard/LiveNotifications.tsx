import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Bell, BellOff, CheckCheck, CircleAlert, RotateCw } from "lucide-react"
import { Link, useNavigate } from "react-router"

import { LivePagination } from "@/components/dashboard/LiveListStatus"
import { recordRouteFor, usePortal, type PortalConfig } from "@/components/dashboard/portal"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useInbox, useNotificationActions, useUnreadNotifications } from "@/hooks/use-live-notifications"
import { useNow } from "@/hooks/use-now"
import { optionsOf } from "@/lib/banking-labels"
import { formatDateTime, formatRelative } from "@/lib/format"
import { apiErrorOf } from "@/lib/query-client"
import { cn } from "@/lib/utils"
import { INBOX_CATEGORY, type InboxNotification } from "@/src/services/notifications.service"
import { queryKeys } from "@/src/services/query-keys"
import type { EntityType } from "@/src/types/banking.types"

/** Detail page of the record a notification is about, in this portal, if the role has one. */
function targetOf(portal: PortalConfig, n: InboxNotification): string | null {
  if (!n.entityType || !n.entityId) return null
  const route = recordRouteFor(portal, n.entityType as EntityType)
  return route ? `${route}?view=${encodeURIComponent(n.entityId)}` : null
}

const meta = (n: InboxNotification, now: number) => `${INBOX_CATEGORY[n.category] ?? n.category} · ${formatRelative(Date.parse(n.createdAt), now)}`

function UnreadDot({ unread }: { unread: boolean }) {
  return <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", unread ? "bg-primary" : "ring-1 ring-border")} />
}

/** Header bell for live sessions: polled unread count and the newest messages, read from the server. */
export function LiveNotificationBell({ portal }: { portal: PortalConfig }) {
  const [open, setOpen] = useState(false)
  const unread = useUnreadNotifications().data?.unread ?? 0
  const latest = useInbox({ page: 1, pageSize: 6 }, open)
  const queryClient = useQueryClient()
  // A changed unread count means new or read notifications: refresh every open inbox list.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.notifications.all, "list"] })
  }, [unread, queryClient])
  const actions = useNotificationActions()
  const navigate = useNavigate()
  const now = useNow()

  async function openNotification(n: InboxNotification) {
    if (!n.readAt) await actions.markRead(n.id)
    const target = targetOf(portal, n)
    if (target) navigate(target)
  }

  async function markAll() {
    const result = await actions.markAllRead()
    toast.add(result.ok ? { title: "All notifications marked as read", type: "success" } : { title: "Not updated", description: result.error.message, type: "error" })
  }

  const items = latest.data?.notifications ?? []
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" className="relative rounded-full" aria-label={`Notifications, ${unread} unread`} />}>
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 && (
          <span aria-hidden="true" className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.62rem] font-bold text-primary-foreground tabular-nums">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between px-3 py-2.5 text-sm font-semibold text-foreground">
            Notifications
            <span className="text-xs font-normal text-muted-foreground">{unread} unread</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-0" />
        <DropdownMenuGroup className="max-h-80 overflow-y-auto p-1">
          {latest.isPending && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading…</p>}
          {latest.isError && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Notifications could not be loaded.</p>}
          {latest.data && items.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications.</p>}
          {items.map((n) => (
            <DropdownMenuItem key={n.id} onClick={() => void openNotification(n)} className="items-start gap-2.5 px-2.5 py-2">
              <UnreadDot unread={!n.readAt} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={cn("text-sm leading-snug", n.readAt ? "text-subtle-foreground" : "font-semibold")}>
                  {n.title}
                  {!n.readAt && <span className="sr-only"> (unread)</span>}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{n.message}</span>
                <span className="text-[0.7rem] text-muted-foreground">{meta(n, now)}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-0" />
        <DropdownMenuGroup className="flex gap-1 p-1">
          <DropdownMenuItem onClick={() => void markAll()} disabled={unread === 0 || actions.isPending} className="flex-1 justify-center">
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

/** Dashboard card with the newest notifications of the signed-in user. */
export function LiveLatestNotifications({ limit = 4 }: { limit?: number }) {
  const portal = usePortal()
  const query = useInbox({ page: 1, pageSize: limit })
  const now = useNow()
  const items = query.data?.notifications ?? []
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
      {query.isPending && <Skeleton className="h-16 w-full" />}
      {query.isError && <p className="text-sm text-muted-foreground">Notifications could not be loaded.</p>}
      {query.data && items.length === 0 && <p className="text-sm text-muted-foreground">No notifications.</p>}
      {items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((n) => {
            const target = targetOf(portal, n)
            return (
              <li key={n.id} className="flex items-start gap-2.5">
                <UnreadDot unread={!n.readAt} />
                <div className="min-w-0">
                  {target ? (
                    <Link to={target} className={cn("block text-sm leading-snug hover:text-primary", !n.readAt && "font-semibold")}>
                      {n.title}
                    </Link>
                  ) : (
                    <p className={cn("text-sm leading-snug", !n.readAt && "font-semibold")}>{n.title}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {meta(n, now)}
                    {!n.readAt && <span className="sr-only"> (unread)</span>}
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

const PAGE_SIZE = 20

/** Full personal inbox: filters, pagination, read state and links to the related records. */
export function LiveInbox() {
  const portal = usePortal()
  const navigate = useNavigate()
  const now = useNow()
  const [category, setCategory] = useState("")
  const [state, setState] = useState("")
  const [page, setPage] = useState(1)
  const query = useInbox({ page, pageSize: PAGE_SIZE, category: category || undefined, state: (state || undefined) as "unread" | "read" | undefined })
  const actions = useNotificationActions()
  const data = query.data

  async function open(n: InboxNotification) {
    if (!n.readAt) {
      const result = await actions.markRead(n.id)
      if (!result.ok) {
        toast.add({ title: "Not updated", description: result.error.message, type: "error" })
        return
      }
    }
    const target = targetOf(portal, n)
    if (target) navigate(target)
  }

  async function markAll() {
    const result = await actions.markAllRead()
    toast.add(result.ok ? { title: "All notifications marked as read", type: "success" } : { title: "Not updated", description: result.error.message, type: "error" })
  }

  return (
    <section aria-label="Notifications" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <SelectFilter label="Category" value={category} onChange={(v) => {
            setCategory(v)
            setPage(1)
          }} options={optionsOf(INBOX_CATEGORY)} allLabel="All categories" />
        <SelectFilter
          label="Status"
          value={state}
          onChange={(v) => {
            setState(v)
            setPage(1)
          }}
          options={[
            { value: "unread", label: "Unread" },
            { value: "read", label: "Read" },
          ]}
          allLabel="All"
        />
        <Button variant="secondary" className="sm:ml-auto" onClick={() => void markAll()} disabled={!data || data.unread === 0 || actions.isPending}>
          <CheckCheck aria-hidden="true" />
          Mark all read{data ? ` (${data.unread})` : ""}
        </Button>
      </div>

      {query.isPending && (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Loading notifications…</span>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      )}
      {query.isError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Notifications could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>
              <RotateCw aria-hidden="true" />
              Retry
            </Button>
          </AlertAction>
        </Alert>
      )}
      {data && data.notifications.length === 0 && (
        <Empty className="py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BellOff aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No notifications</EmptyTitle>
            <EmptyDescription>{category || state ? "Try a different filter." : "Updates about your work and records will appear here."}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {data && data.notifications.length > 0 && (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {data.notifications.map((n) => {
              const target = targetOf(portal, n)
              return (
                <li key={n.id} className="flex items-start gap-3 py-3">
                  <UnreadDot unread={!n.readAt} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cn("text-sm leading-snug", !n.readAt && "font-semibold")}>
                        {n.title}
                        {!n.readAt && <span className="sr-only"> (unread)</span>}
                      </p>
                      {n.priority === "high" && <StatusBadge status={{ label: "Important", tone: "warning" }} />}
                    </div>
                    <p className="mt-0.5 text-sm text-subtle-foreground">{n.message}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {INBOX_CATEGORY[n.category] ?? n.category} · <time dateTime={n.createdAt}>{formatDateTime(Date.parse(n.createdAt))}</time> ({formatRelative(Date.parse(n.createdAt), now)})
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                    {target && (
                      <Button size="sm" variant="secondary" onClick={() => void open(n)}>
                        Open
                      </Button>
                    )}
                    {!n.readAt && !target && (
                      <Button size="sm" variant="ghost" onClick={() => void open(n)} disabled={actions.isPending}>
                        Mark read
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          <LivePagination total={data.total} page={page} pageSize={PAGE_SIZE} noun="notifications" onPage={setPage} />
        </>
      )}
    </section>
  )
}
