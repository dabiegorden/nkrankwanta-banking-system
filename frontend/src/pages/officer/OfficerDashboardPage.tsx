import { useMemo, useState } from "react"
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Bell,
  CalendarClock,
  ClipboardCheck,
  Coins,
  FileBarChart2,
  FileClock,
  HandCoins,
  Hourglass,
  ListChecks,
  MapPinned,
  PieChart as PieIcon,
  Scale,
  ShieldAlert,
  TrendingUp,
  TriangleAlert,
  Wallet,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router"

import { CollectorPerformanceChart } from "@/components/dashboard/DashboardCharts"
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { usePortal } from "@/components/dashboard/portal"
import { MiniStat } from "@/components/dashboard/RecordList"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { CollectionPerformanceChart, LoanStatusChart, VerificationOverviewChart, VerificationTrendChart } from "@/components/officer/OfficerCharts"
import { buttonVariants } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useNow } from "@/hooks/use-now"
import { APPROVAL_ACTION, ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, NOTIFICATION_CATEGORY, RECONCILIATION_STATUS, REVIEW_STANDING, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, startOfDay } from "@/lib/banking-rules"
import { assignmentStatus, batchTotals, collectorName, COLLECTION_TYPES, customerName, decisionsSince, pendingItems, userName, visibleNotifications } from "@/lib/banking-selectors"
import { exceptionStanding, reviewStanding } from "@/lib/banking-workflow"
import { formatDate, formatDateTime, formatDuration, formatGhs, formatNumber, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset } from "@/src/types/banking.types"

const PERIODS = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
  { value: 180, label: "Last 180 days" },
]

export function OfficerDashboardPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [periodDays, setPeriodDays] = useState<number>(data.settings.reportPeriodDays)
  const from = now - periodDays * DAY_MS
  const today = startOfDay(now)
  const name = data.users.find((u) => u.id === userId)?.displayName ?? "Bank Officer"
  const periodLabel = PERIODS.find((p) => p.value === periodDays)?.label.toLowerCase() ?? `last ${periodDays} days`

  const figures = useMemo(() => {
    const pendingTx = data.transactions.filter((t) => t.status === "pending_verification")
    const standings = pendingTx.map((t) => reviewStanding(t.initiatedBy, t.assignedReviewerId, userId))
    const pendingLoans = data.loans.filter((l) => l.status === "pending_review")
    const discrepancies = data.reconciliations.filter((b) => b.status === "discrepancy" || b.status === "under_review")
    return {
      pendingTx,
      mine: standings.filter((s) => s === "assigned_to_me").length,
      unassigned: standings.filter((s) => s === "unassigned").length,
      today: decisionsSince(data, null, today),
      myToday: decisionsSince(data, userId, today),
      pendingLoans,
      myLoans: pendingLoans.filter((l) => reviewStanding(l.recordedBy, l.assignedReviewerId, userId) === "assigned_to_me").length,
      approvedValue: data.transactions.filter((t) => COLLECTION_TYPES.includes(t.type) && affectsBalance(t.status) && t.createdAt >= from).reduce((n, t) => n + t.amount, 0),
      discrepancies,
      discrepancyValue: discrepancies.reduce((n, b) => n + Math.abs(batchTotals(data, b).difference), 0),
      myExceptions: data.exceptions.filter((e) => exceptionStanding(e, userId) === "mine").length,
      ready: data.reconciliations.filter((b) => b.status === "pending" && batchTotals(data, b).pending === 0).length,
    }
  }, [data, userId, today, from])

  return (
    <>
      <PageHeader
        title="Bank Officer Dashboard"
        description="Transaction verification and operational oversight. All figures are calculated live from fictional demo records."
        actions={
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
        }
      />

      <div className="grid min-w-0 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <WelcomeBanner name={name} illustration="shield" subtitle="Review transactions, monitor collections and oversee daily banking operations from one centralized platform." />

          <SectionCard title="Your workload" description="Items you can act on now. Institution-wide figures follow below." icon={ClipboardCheck}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <MiniStat label="Reviews assigned to you" value={figures.mine} />
              <MiniStat label="Unassigned, eligible" value={figures.unassigned} />
              <MiniStat label="Your decisions today" value={figures.myToday.approved + figures.myToday.rejected} />
              <MiniStat label="Loan reviews assigned to you" value={figures.myLoans} />
              <MiniStat label="Your open exceptions" value={figures.myExceptions} />
            </div>
          </SectionCard>

          <section aria-label="Institution-wide figures" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard icon={Hourglass} label="Awaiting verification" value={formatNumber(figures.pendingTx.length)} hint={`Institution-wide · ${formatGhs(figures.pendingTx.reduce((n, t) => n + t.amount, 0))} pending`} />
            <StatCard icon={BadgeCheck} accent="success" label="Approved today" value={formatNumber(figures.today.approved)} hint={`${figures.myToday.approved} by you`} />
            <StatCard icon={XCircle} accent="warning" label="Rejected today" value={formatNumber(figures.today.rejected)} hint={`${figures.myToday.rejected} by you`} />
            <StatCard icon={FileClock} accent="violet" label="Pending loan applications" value={formatNumber(figures.pendingLoans.length)} hint={`${figures.myLoans} assigned to you`} />
            <StatCard icon={Coins} accent="info" label={`Approved collections (${periodLabel})`} value={formatGhs(figures.approvedValue)} hint="Field collections, deposits and repayments" />
            <StatCard icon={Scale} accent="warning" label="Unresolved discrepancies" value={formatNumber(figures.discrepancies.length)} hint={`${formatGhs(figures.discrepancyValue)} total difference`} />
          </section>

          <div className="grid min-w-0 gap-6 xl:grid-cols-5">
            <SectionCard className="xl:col-span-3" title="Transaction Verification Trend" description="Decisions per day, by decision time" icon={TrendingUp}>
              <VerificationTrendChart data={data} now={now} />
            </SectionCard>
            <SectionCard className="xl:col-span-2" title="Verification Overview" description={`Submissions in the ${periodLabel}`} icon={PieIcon}>
              <VerificationOverviewChart data={data} from={from} to={now} />
            </SectionCard>
          </div>

          <PriorityQueue data={data} now={now} userId={userId} />

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <SectionCard title="Collection Performance" description="Approved collection value" icon={BarChart3}>
              <CollectionPerformanceChart data={data} now={now} />
            </SectionCard>
            <SectionCard title="Collector Performance" description={`Top collectors by approved value, ${periodLabel}`} icon={Wallet}>
              <CollectorPerformanceChart data={data} from={from} to={now} />
            </SectionCard>
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <SectionCard title="Loan Application Status" description="Submitted applications by status" icon={HandCoins}>
              <LoanStatusChart data={data} />
            </SectionCard>
            <ReconciliationSummary data={data} ready={figures.ready} />
          </div>

          <QuickActions />
        </div>

        <aside className="grid min-w-0 content-start gap-6 md:grid-cols-2 2xl:grid-cols-1" aria-label="Priorities and activity">
          <PriorityActions
            rows={[
              { label: "Transactions you can verify", count: figures.mine + figures.unassigned, to: "/officer/verification", icon: ClipboardCheck },
              { label: "Loan applications to review", count: figures.pendingLoans.length, to: "/officer/loans", icon: HandCoins },
              { label: "Batches ready to reconcile", count: figures.ready, to: "/officer/reconciliation", icon: Scale },
              { label: "Open discrepancies", count: figures.discrepancies.length, to: "/officer/reconciliation", icon: TriangleAlert },
              { label: "Your open exceptions", count: figures.myExceptions, to: "/officer/exceptions", icon: ShieldAlert },
              { label: "Overdue field visits", count: data.assignments.filter((a) => assignmentStatus(a, now) === "overdue").length, to: "/officer/assignments", icon: MapPinned },
            ]}
          />
          <RecentDecisions data={data} now={now} />
          <UpcomingVisits data={data} now={now} />
          <LatestNotifications data={data} now={now} userId={userId} />
        </aside>
      </div>
    </>
  )
}

function PriorityQueue({ data, now, userId }: { data: BankingDataset; now: number; userId: string }) {
  const rank = { urgent: 0, high: 1, normal: 2, low: 3 }
  const items = pendingItems(data, now)
    .filter((p) => p.itemType === "transaction")
    .map((p) => ({ item: p, tx: data.transactions.find((t) => t.id === p.id)!, standing: reviewStanding(p.submittedBy, p.reviewerId, userId) }))
    .filter((r) => r.standing === "assigned_to_me" || r.standing === "unassigned")
    .sort((a, b) => rank[a.item.priority] - rank[b.item.priority] || b.item.waitingMs - a.item.waitingMs)
    .slice(0, 6)
  return (
    <SectionCard
      title="Priority Verification Queue"
      description="Assigned to you or unassigned, most urgent first"
      icon={ClipboardCheck}
      action={
        <Link to="/officer/verification" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")}>
          View all <ArrowRight aria-hidden="true" />
        </Link>
      }
      contentClassName="px-0 sm:px-0 pb-2"
    >
      {items.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">No transactions are waiting for you. Well done.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableCaption className="sr-only">Highest-priority transactions you can verify</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4 sm:pl-5">Reference</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Submitted by</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Submitted</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 sm:pr-5">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(({ item, tx, standing }) => (
                <TableRow key={tx.id}>
                  <TableCell className="pl-4 font-mono text-xs font-medium text-primary sm:pl-5">{tx.id}</TableCell>
                  <TableCell>{customerName(data, tx.customerId)}</TableCell>
                  <TableCell className="text-subtle-foreground">{tx.collectorId ? collectorName(data, tx.collectorId) : userName(data, tx.initiatedBy)}</TableCell>
                  <TableCell className="text-subtle-foreground">{TRANSACTION_TYPE[tx.type]}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatGhs(tx.amount)}</TableCell>
                  <TableCell className="text-subtle-foreground tabular-nums">
                    {formatDateTime(tx.createdAt)}
                    <span className="block text-xs">waiting {formatDuration(item.waitingMs)}</span>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      <StatusBadge status={ASSIGNMENT_PRIORITY[item.priority]} />
                      <StatusBadge status={REVIEW_STANDING[standing]} />
                    </span>
                  </TableCell>
                  <TableCell className="pr-4 sm:pr-5">
                    <Link to={`/officer/verification?view=${tx.id}`} className={buttonVariants({ size: "sm" })} aria-label={`Review ${tx.id}`}>
                      Review
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </SectionCard>
  )
}

function ReconciliationSummary({ data, ready }: { data: BankingDataset; ready: number }) {
  const statuses = (["pending", "discrepancy", "under_review", "matched", "resolved"] as const).map((s) => ({ status: s, count: data.reconciliations.filter((b) => b.status === s).length }))
  return (
    <SectionCard
      title="Collection Reconciliation"
      description="Batches from the last 30 days of field collections"
      icon={Scale}
      action={
        <Link to="/officer/reconciliation" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          Open
        </Link>
      }
    >
      <ul className="divide-y divide-border">
        {statuses.map((s) => (
          <li key={s.status} className="flex items-center justify-between gap-3 py-2.5">
            <StatusBadge status={RECONCILIATION_STATUS[s.status]} />
            <span className="font-semibold tabular-nums">{s.count}</span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 py-2.5">
          <StatusBadge status={{ label: "Ready to reconcile", tone: "primary" }} />
          <span className="font-semibold tabular-nums">{ready}</span>
        </li>
      </ul>
    </SectionCard>
  )
}

const QUICK_ACTIONS: { label: string; to: string; icon: LucideIcon; accent: "primary" | "violet" }[] = [
  { label: "Review Pending Transactions", to: "/officer/verification", icon: ClipboardCheck, accent: "primary" },
  { label: "Review Loan Applications", to: "/officer/loans", icon: HandCoins, accent: "violet" },
  { label: "Monitor Collectors", to: "/officer/collectors", icon: Wallet, accent: "primary" },
  { label: "Reconcile Collections", to: "/officer/reconciliation", icon: Scale, accent: "violet" },
  { label: "Review Exceptions", to: "/officer/exceptions", icon: ShieldAlert, accent: "primary" },
  { label: "Generate Report", to: "/officer/reports", icon: FileBarChart2, accent: "violet" },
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

function PriorityActions({ rows }: { rows: { label: string; count: number; to: string; icon: LucideIcon }[] }) {
  return (
    <SectionCard title="Priority Actions" icon={ListChecks}>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.label}>
            <Link to={row.to} className="flex items-center gap-3 rounded-md py-2.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <row.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 text-sm text-subtle-foreground">{row.label}</span>
              <span className={cn("flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-xs font-bold tabular-nums", row.count > 0 ? "bg-primary text-primary-foreground" : "bg-elevated text-muted-foreground")}>{row.count}</span>
              <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  )
}

function RecentDecisions({ data, now }: { data: BankingDataset; now: number }) {
  const decisions = data.approvals
    .filter((a) => a.action === "approved" || a.action === "rejected" || a.action === "correction_requested")
    .sort((a, b) => b.at - a.at)
    .slice(0, 6)
  return (
    <SectionCard title="Recent Verification Activity" icon={BadgeCheck}>
      {decisions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decisions recorded yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {decisions.map((a) => (
            <li key={a.id} className="flex items-start gap-3">
              <StatusBadge status={APPROVAL_ACTION[a.action]} className="mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="truncate font-mono text-xs text-primary">{a.itemId}</p>
                <p className="text-xs text-muted-foreground">
                  {userName(data, a.actorId)} · {formatRelative(a.at, now)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  )
}

function UpcomingVisits({ data, now }: { data: BankingDataset; now: number }) {
  const visits = data.assignments
    .filter((a) => ["assigned", "in_progress"].includes(assignmentStatus(a, now)) && a.scheduledFor >= startOfDay(now))
    .sort((a, b) => a.scheduledFor - b.scheduledFor)
    .slice(0, 5)
  return (
    <SectionCard
      title="Upcoming Field Assignments"
      icon={CalendarClock}
      action={
        <Link to="/officer/assignments" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          All visits
        </Link>
      }
    >
      {visits.length === 0 ? (
        <p className="text-sm text-muted-foreground">No upcoming visits scheduled.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visits.map((a) => (
            <li key={a.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/officer/assignments?view=${a.id}`} className="block truncate text-sm font-medium hover:text-primary">
                  {customerName(data, a.customerId)}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {collectorName(data, a.collectorId)} · {ASSIGNMENT_PURPOSE[a.purpose]}
                </p>
              </div>
              <span className="shrink-0 text-xs text-subtle-foreground tabular-nums">{formatDate(a.scheduledFor)}</span>
            </li>
          ))}
        </ul>
      )}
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
        <Link to="/officer/notifications" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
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
