import { useMemo, useState } from "react"
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Bell,
  CalendarCheck,
  CirclePlus,
  ClipboardList,
  CloudOff,
  Coins,
  FilePenLine,
  Hourglass,
  MapPinned,
  PieChart as PieIcon,
  ReceiptText,
  RefreshCw,
  TrendingUp,
  UserSearch,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { AssignmentCompletionChart, SubmittedApprovedChart } from "@/components/collector/CollectorCharts"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { usePortal } from "@/components/dashboard/portal"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner"
import { CollectionPerformanceChart, VerificationOverviewChart } from "@/components/officer/OfficerCharts"
import { buttonVariants } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useNow } from "@/hooks/use-now"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, ASSIGNMENT_STATUS, NOTIFICATION_CATEGORY, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, startOfDay } from "@/lib/banking-rules"
import { assignmentStatus, collectionDay, customerName, visibleNotifications } from "@/lib/banking-selectors"
import { correctionBlocker } from "@/lib/banking-workflow"
import { formatDateTime, formatGhs, formatNumber, formatRelative, formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import { ownQueue, useOfflineQueueStore } from "@/src/stores/offlineQueueStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

const PERIODS = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
]

export function CollectorDashboardPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const records = useOfflineQueueStore((s) => s.records)
  const [periodDays, setPeriodDays] = useState(30)
  const from = now - periodDays * DAY_MS
  const today = startOfDay(now)
  const collectorId = collectorIdFor(data, userId)
  const name = data.users.find((u) => u.id === userId)?.displayName ?? "Collector"
  const periodLabel = PERIODS.find((p) => p.value === periodDays)?.label.toLowerCase() ?? `last ${periodDays} days`
  const queue = ownQueue(records, userId)

  // The records loaded for a collector are already only their own; reversals are not collections.
  const figures = useMemo(() => {
    const collections = data.transactions.filter((t) => t.type !== "reversal")
    const todays = data.assignments.filter((a) => a.collectorId === collectorId && a.status !== "cancelled" && startOfDay(a.scheduledFor) === today)
    const submittedToday = collections.filter((t) => collectionDay(t) === today)
    const pending = collections.filter((t) => t.status === "pending_verification")
    return {
      todays,
      completedToday: todays.filter((a) => a.status === "submitted" || a.status === "completed").length,
      visitsToday: data.visits.filter((v) => startOfDay(v.visitedAt) === today).length,
      submittedToday: submittedToday.reduce((n, t) => n + t.amount, 0),
      submittedTodayCount: submittedToday.length,
      approvedPeriod: collections.filter((t) => affectsBalance(t.status) && t.createdAt >= from).reduce((n, t) => n + t.amount, 0),
      pending,
      rejected: collections.filter((t) => t.status === "rejected" && correctionBlocker(data, t, userId) === null),
      recent: collections.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 6),
    }
  }, [data, collectorId, today, from, userId])

  return (
    <>
      <PageHeader
        title="Collector Dashboard"
        description="Your field work today. Figures come from your own fictional demo records; submitted amounts are not money posted until a bank officer approves them."
        actions={
          <>
            <Link to="/collector/collections/new" className={buttonVariants({ size: "lg" })}>
              <CirclePlus aria-hidden="true" /> New Collection
            </Link>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Period</span>
              <NativeSelect value={String(periodDays)} onChange={(e) => setPeriodDays(Number(e.target.value))} className="[&>select]:h-9">
                {PERIODS.map((p) => (
                  <NativeSelectOption key={p.value} value={p.value}>
                    {p.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          </>
        }
      />

      <div className="grid min-w-0 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <WelcomeBanner name={name} subtitle="Manage assigned customers, record field visits and submit daily collections from one centralized platform." />

          <section aria-label="Today's figures" className="@container">
            <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
              <StatCard icon={ClipboardList} label="Today's assigned visits" value={formatNumber(figures.todays.length)} hint={`${figures.todays.filter((a) => assignmentStatus(a, now) === "in_progress").length} in progress`} />
              <StatCard icon={CalendarCheck} accent="success" label="Completed visits" value={`${figures.completedToday}/${figures.todays.length}`} hint={`${figures.visitsToday} visit record(s) today`} />
              <StatCard icon={Coins} accent="info" label="Submitted today" value={formatGhs(figures.submittedToday)} hint={`${figures.submittedTodayCount} collection(s) · not yet money posted`} />
              <StatCard icon={BadgeCheck} accent="violet" label={`Approved (${periodLabel})`} value={formatGhs(figures.approvedPeriod)} hint="Independently verified collections" />
              <StatCard icon={Hourglass} accent="warning" label="Pending verification" value={formatNumber(figures.pending.length)} hint={formatGhs(figures.pending.reduce((n, t) => n + t.amount, 0))} />
              <StatCard icon={CloudOff} accent={queue.some((r) => r.status !== "synchronized") ? "warning" : "primary"} label="Offline queue" value={formatNumber(queue.filter((r) => r.status !== "synchronized").length)} hint="Records saved on this device" />
            </div>
          </section>

          <TodaysAssignments data={data} now={now} items={figures.todays} />

          <div className="grid min-w-0 gap-6 xl:grid-cols-5">
            <SectionCard className="xl:col-span-3" title="Daily & Weekly Collection Trend" description="Approved collection value by day or week" icon={TrendingUp}>
              <CollectionPerformanceChart data={data} now={now} />
            </SectionCard>
            <SectionCard className="xl:col-span-2" title="Collection Status" description={`Your submissions in the ${periodLabel}`} icon={PieIcon}>
              <VerificationOverviewChart data={data} from={from} to={now} />
            </SectionCard>
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <SectionCard title="Submitted versus Approved" description="By collection day" icon={BarChart3}>
              <SubmittedApprovedChart data={data} now={now} />
            </SectionCard>
            <SectionCard title="Assignment Completion" description={`Visits scheduled from the ${periodLabel} to next week`} icon={MapPinned}>
              <AssignmentCompletionChart data={data} now={now} from={from} />
            </SectionCard>
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <TransactionList title="Recent Collections" icon={Coins} data={data} items={figures.recent} empty="No collections submitted yet." to="/collector/collections" />
            <TransactionList title="Pending Verification" icon={Hourglass} data={data} items={figures.pending.slice(0, 6)} empty="Nothing is waiting for verification." to="/collector/transactions" />
          </div>

          <QuickActions />
        </div>

        <aside className="grid min-w-0 content-start gap-6 md:grid-cols-2 2xl:grid-cols-1" aria-label="Attention and activity">
          <NeedsAttention data={data} items={figures.rejected} />
          <SyncStatus />
          <LatestNotifications data={data} now={now} userId={userId} />
        </aside>
      </div>
    </>
  )
}

function TodaysAssignments({ data, now, items }: { data: BankingDataset; now: number; items: BankingDataset["assignments"] }) {
  const sorted = items.slice().sort((a, b) => a.scheduledFor - b.scheduledFor)
  return (
    <SectionCard
      title="Today's Field Assignments"
      icon={ClipboardList}
      action={
        <Link to="/collector/assignments" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")}>
          All assignments <ArrowRight aria-hidden="true" />
        </Link>
      }
    >
      {sorted.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No visits are scheduled for you today.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {sorted.map((a) => {
            const status = assignmentStatus(a, now)
            return (
              <li key={a.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link to={`/collector/assignments?view=${a.id}`} className="block truncate font-semibold hover:text-primary">
                      {customerName(data, a.customerId)}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.id} · {a.area} · {formatTime(a.scheduledFor)}
                    </p>
                  </div>
                  <StatusBadge status={ASSIGNMENT_STATUS[status]} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-subtle-foreground">
                  <span>{ASSIGNMENT_PURPOSE[a.purpose]}</span>
                  {a.expectedAmount > 0 && <span className="tabular-nums">· expected {formatGhs(a.expectedAmount)}</span>}
                  <StatusBadge status={ASSIGNMENT_PRIORITY[a.priority]} className="h-5" />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}

function TransactionList({ title, icon, data, items, empty, to }: { title: string; icon: LucideIcon; data: BankingDataset; items: Transaction[]; empty: string; to: string }) {
  return (
    <SectionCard
      title={title}
      icon={icon}
      action={
        <Link to={to} className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          View all
        </Link>
      }
    >
      {items.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <Link to={`/collector/transactions?view=${t.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                  {t.id}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {customerName(data, t.customerId)} · {TRANSACTION_TYPE[t.type]} · {formatDateTime(t.createdAt)}
                </p>
              </div>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                <StatusBadge status={TRANSACTION_STATUS[t.status]} className="h-5" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}

function NeedsAttention({ data, items }: { data: BankingDataset; items: Transaction[] }) {
  return (
    <SectionCard title="Rejected — Needs Your Attention" icon={FilePenLine} description="Corrections requested by a reviewer">
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rejected submissions are waiting for a correction.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.slice(0, 5).map((t) => (
            <li key={t.id} className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
              <Link to={`/collector/transactions?view=${t.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                {t.id}
              </Link>
              <p className="text-xs text-muted-foreground">
                {customerName(data, t.customerId)} · {formatGhs(t.amount)}
              </p>
              <p className="mt-1 text-xs break-words">{t.reviewReason}</p>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}

function SyncStatus() {
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const online = useOnlineStatus()
  const records = useOfflineQueueStore((s) => s.records)
  const simulated = useOfflineQueueStore((s) => s.offline[userId] ?? false)
  const lastAttempt = useOfflineQueueStore((s) => s.lastAttempt[userId])
  const queue = ownQueue(records, userId)
  const waiting = queue.filter((r) => r.status === "queued" || r.status === "failed").length
  const attention = queue.filter((r) => r.status === "requires_attention").length
  return (
    <SectionCard
      title="Synchronization"
      icon={RefreshCw}
      action={
        <Link to="/collector/sync" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          Open queue
        </Link>
      }
    >
      <ul className="flex flex-col gap-2 text-sm">
        <li className="flex items-center justify-between gap-2">
          <span className="text-subtle-foreground">Device network</span>
          <StatusBadge status={online ? { label: "Online", tone: "success" } : { label: "Offline", tone: "warning" }} />
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-subtle-foreground">Simulated offline mode</span>
          <StatusBadge status={simulated ? { label: "On", tone: "warning" } : { label: "Off", tone: "neutral" }} />
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-subtle-foreground">Waiting to sync</span>
          <span className="font-semibold tabular-nums">{waiting}</span>
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="text-subtle-foreground">Needs attention</span>
          <span className={cn("font-semibold tabular-nums", attention > 0 && "text-warning")}>{attention}</span>
        </li>
        <li className="text-xs text-muted-foreground">Last local sync attempt: {lastAttempt ? formatDateTime(lastAttempt) : "never"}. Records sync with this browser's demo service only; no live server is connected.</li>
      </ul>
    </SectionCard>
  )
}

const QUICK_ACTIONS: { label: string; to: string; icon: LucideIcon; accent: "primary" | "violet" }[] = [
  { label: "New Collection", to: "/collector/collections/new", icon: CirclePlus, accent: "primary" },
  { label: "Search Customer", to: "/collector/customer-search", icon: UserSearch, accent: "violet" },
  { label: "View My Assignments", to: "/collector/assignments", icon: ClipboardList, accent: "primary" },
  { label: "Record Field Visit", to: "/collector/visits", icon: MapPinned, accent: "violet" },
  { label: "View Receipts", to: "/collector/receipts", icon: ReceiptText, accent: "primary" },
  { label: "Sync Pending Records", to: "/collector/sync", icon: RefreshCw, accent: "violet" },
]

function QuickActions() {
  return (
    <SectionCard title="Quick Actions" icon={Zap}>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {QUICK_ACTIONS.map((action) => (
          <li key={action.label}>
            <Link
              to={action.to}
              className={cn(
                "flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-xl border p-3 text-center text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                action.accent === "primary" ? "border-primary/30 bg-primary/8 hover:border-primary/60 hover:bg-primary/14" : "border-violet/30 bg-violet/10 hover:border-violet/60 hover:bg-violet/16"
              )}
            >
              <action.icon aria-hidden="true" className={cn("size-6", action.accent === "primary" ? "text-primary" : "text-violet-soft")} />
              {action.label}
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  )
}

function LatestNotifications({ data, now, userId }: { data: BankingDataset; now: number; userId: string }) {
  const portal = usePortal()
  const latest = visibleNotifications(data, portal.role, userId).slice(0, 4)
  return (
    <SectionCard
      title="Notifications"
      icon={Bell}
      action={
        <Link to="/collector/notifications" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          View all
        </Link>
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
