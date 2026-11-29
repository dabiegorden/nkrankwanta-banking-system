import { useMemo, useState } from "react"
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  BookUser,
  CircleCheck,
  CircleDashed,
  CircleOff,
  ClipboardCheck,
  Clock3,
  Database,
  FileBarChart2,
  FlaskConical,
  HandCoins,
  HardDrive,
  ListChecks,
  MapPinned,
  PieChart as PieIcon,
  Scale,
  ServerOff,
  ShieldAlert,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  WalletCards,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router"

import {
  ApprovedPendingChart,
  CollectorPerformanceChart,
  TransactionTrendChart,
  TypeDistributionChart,
} from "@/components/dashboard/DashboardCharts"
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { buttonVariants } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useNow } from "@/hooks/use-now"
import { ENTITY_TYPE, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS } from "@/lib/banking-rules"
import {
  collectorName,
  customerName,
  dashboardMetrics,
  pendingItems,
  percentChange,
  transactionTrend,
} from "@/lib/banking-selectors"
import { formatDateTime, formatGhs, formatGhsCompact, formatNumber, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import { bankingService } from "@/src/services/banking.service"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset } from "@/src/types/banking.types"

const PERIODS = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
  { value: 180, label: "Last 180 days" },
]

export function AdminDashboardPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((state) => state.user?.id)
  const [periodDays, setPeriodDays] = useState<number>(data.settings.reportPeriodDays)
  const from = now - periodDays * DAY_MS
  const metrics = useMemo(() => dashboardMetrics(data, now, periodDays), [data, now, periodDays])
  const daily = useMemo(() => transactionTrend(data, now, "day", 14), [data, now])
  const name = data.users.find((u) => u.id === userId)?.displayName ?? "Administrator"
  const periodLabel = PERIODS.find((p) => p.value === periodDays)?.label.toLowerCase() ?? `last ${periodDays} days`

  return (
    <>
      <PageHeader
        title="Administrator Dashboard"
        description="System overview, user management and operational control. All figures are calculated from fictional demo records."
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
          <WelcomeBanner name={name} subtitle="Manage users, customers, collectors, transactions and banking operations from one centralized platform." />

          <section aria-label="Key figures" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard icon={Users} label="Total customers" value={formatNumber(metrics.totalCustomers)} hint={`${metrics.newCustomers} registered in the ${periodLabel}`} />
            <StatCard
              icon={Wallet}
              accent="violet"
              label="Active collectors"
              value={formatNumber(metrics.activeCollectors)}
              hint={`${metrics.totalCollectors - metrics.activeCollectors} suspended or archived of ${metrics.totalCollectors}`}
            />
            <StatCard
              icon={ArrowLeftRight}
              label={`Transactions (${periodLabel})`}
              value={formatNumber(metrics.transactionsInPeriod)}
              hint={<Change current={metrics.transactionsInPeriod} previous={metrics.transactionsPreviousPeriod} />}
            >
              <Sparkline values={daily.map((d) => d.approved + d.pending + d.rejected)} label="Daily transactions, last 14 days" />
            </StatCard>
            <StatCard
              icon={WalletCards}
              accent="success"
              label="Approved collection value"
              value={formatGhs(metrics.approvedCollectionValue)}
              hint={<Change current={metrics.approvedCollectionValue} previous={metrics.approvedCollectionPrevious} />}
            >
              <Sparkline values={daily.map((d) => d.value)} label="Daily approved collection value, last 14 days" color="var(--chart-3)" />
            </StatCard>
            <StatCard
              icon={HandCoins}
              accent="violet"
              label="Outstanding loan principal"
              value={formatGhs(metrics.outstandingPortfolio)}
              hint={`${metrics.activeLoans} disbursed loans · ${formatGhsCompact(metrics.arrears)} in arrears`}
            />
            <StatCard
              icon={ClipboardCheck}
              accent="warning"
              label="Pending approvals"
              value={formatNumber(metrics.pendingApprovals)}
              hint={`${metrics.overduePending} waiting more than 24 hours`}
            />
          </section>

          <div className="grid min-w-0 gap-6 xl:grid-cols-5">
            <SectionCard className="xl:col-span-3" title="Transaction Trend" description="Monthly transactions from the demo ledger" icon={TrendingUp}>
              <TransactionTrendChart data={data} now={now} />
            </SectionCard>
            <SectionCard className="xl:col-span-2" title="Transaction Distribution" description={`By transaction type, ${periodLabel}`} icon={PieIcon}>
              <TypeDistributionChart data={data} from={from} to={now} />
            </SectionCard>
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <SectionCard title="Collection Performance" description={`Top collectors by approved value, ${periodLabel}`} icon={BarChart3}>
              <CollectorPerformanceChart data={data} from={from} to={now} />
            </SectionCard>
            <SectionCard title="Approved vs Pending" description={`Transaction verification status, ${periodLabel}`} icon={ListChecks}>
              <ApprovedPendingChart data={data} now={now} periodDays={periodDays} />
            </SectionCard>
          </div>

          <QuickActions />
          <RecentTransactions data={data} />
        </div>

        <aside className="grid min-w-0 content-start gap-6 md:grid-cols-2 2xl:grid-cols-1" aria-label="Status and activity">
          <SystemStatus data={data} now={now} />
          <PendingActions data={data} now={now} />
          <RecentActivity data={data} now={now} className="md:col-span-2 2xl:col-span-1" />
        </aside>
      </div>
    </>
  )
}

/* ------------------------------------------------------------ helpers -- */

function Change({ current, previous }: { current: number; previous: number }) {
  const change = percentChange(current, previous)
  if (change === null) return <span>No earlier period to compare</span>
  const up = change >= 0
  return (
    <span>
      <span className={cn("font-semibold", up ? "text-success" : "text-warning")}>
        {up ? "▲" : "▼"} {Math.abs(change).toFixed(1)}%
      </span>{" "}
      vs previous period
    </span>
  )
}

function Sparkline({ values, label, color = "var(--chart-1)" }: { values: number[]; label: string; color?: string }) {
  const max = Math.max(1, ...values)
  const width = 84
  const height = 28
  const step = values.length > 1 ? width / (values.length - 1) : width
  const points = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(" ")
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-7 w-21 shrink-0" role="img" aria-label={label}>
      <polyline points={points} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

const QUICK_ACTIONS: { label: string; to: string; icon: LucideIcon; accent: "primary" | "violet" }[] = [
  { label: "Add User", to: "/admin/users?new=1", icon: UserPlus, accent: "primary" },
  { label: "Register Customer", to: "/admin/customers?new=1", icon: BookUser, accent: "violet" },
  { label: "Add Collector", to: "/admin/collectors?new=1", icon: Wallet, accent: "primary" },
  { label: "Assign Field Visit", to: "/admin/assignments?new=1", icon: MapPinned, accent: "violet" },
  { label: "Review Pending", to: "/admin/approvals", icon: ClipboardCheck, accent: "primary" },
  { label: "Generate Report", to: "/admin/reports", icon: FileBarChart2, accent: "violet" },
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
                action.accent === "primary"
                  ? "border-primary/30 bg-primary/8 hover:border-primary/60 hover:bg-primary/14"
                  : "border-violet/30 bg-violet/10 hover:border-violet/60 hover:bg-violet/16"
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

function RecentTransactions({ data }: { data: BankingDataset }) {
  const recent = [...data.transactions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
  return (
    <SectionCard
      title="Recent Transactions"
      description="Latest entries across field and branch channels"
      icon={ArrowLeftRight}
      action={
        <Link to="/admin/transactions" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")}>
          View all transactions <ArrowRight aria-hidden="true" />
        </Link>
      }
      contentClassName="px-0 sm:px-0 pb-2"
    >
      <Table>
        <TableCaption className="sr-only">Six most recent transactions</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4 sm:pl-5">Reference</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead>Type</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>Collector</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="pr-4 sm:pr-5">Date & time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recent.map((tx) => (
            <TableRow key={tx.id}>
              <TableCell className="pl-4 sm:pl-5">
                <Link to={`/admin/transactions?view=${tx.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                  {tx.id}
                </Link>
              </TableCell>
              <TableCell>{customerName(data, tx.customerId)}</TableCell>
              <TableCell className="text-subtle-foreground">{TRANSACTION_TYPE[tx.type]}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatGhs(tx.amount)}</TableCell>
              <TableCell className="text-subtle-foreground">{collectorName(data, tx.collectorId)}</TableCell>
              <TableCell>
                <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
              </TableCell>
              <TableCell className="pr-4 text-subtle-foreground tabular-nums sm:pr-5">{formatDateTime(tx.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </SectionCard>
  )
}

function StatusRow({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: string; tone: "success" | "info" | "neutral" | "warning" }) {
  const toneClass = { success: "text-success", info: "text-info", neutral: "text-muted-foreground", warning: "text-warning" }[tone]
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", toneClass)} />
      <span className="min-w-0 flex-1 text-sm text-subtle-foreground">{label}</span>
      <span className={cn("text-right text-xs font-semibold", toneClass)}>{value}</span>
    </li>
  )
}

function SystemStatus({ data, now }: { data: BankingDataset; now: number }) {
  const storage = bankingService.getStorageMode()
  const lastChange = data.auditEvents.reduce((latest, e) => Math.max(latest, e.at), data.meta.generatedAt)
  return (
    <SectionCard title="System Status" icon={Activity} description="Honest status of this academic prototype">
      <ul className="divide-y divide-border">
        <StatusRow icon={FlaskConical} label="Demo mode" value="Active" tone="info" />
        <StatusRow
          icon={HardDrive}
          label="Local demo data"
          value={storage === "browser" ? "Saved in this browser" : storage === "memory" ? "Memory only" : "Unavailable"}
          tone={storage === "browser" ? "success" : "warning"}
        />
        <StatusRow icon={ServerOff} label="Backend API" value="Not connected" tone="neutral" />
        <StatusRow icon={Database} label="Database" value="Not connected" tone="neutral" />
        <StatusRow icon={CircleOff} label="Backups" value="Not configured" tone="neutral" />
        <StatusRow icon={Clock3} label="Last data change" value={formatRelative(lastChange, now)} tone="info" />
      </ul>
    </SectionCard>
  )
}

function PendingActions({ data, now }: { data: BankingDataset; now: number }) {
  const pending = pendingItems(data, now)
  const rows: { label: string; count: number; to: string; icon: LucideIcon }[] = [
    { label: "Transactions for verification", count: pending.filter((p) => p.itemType === "transaction").length, to: "/admin/approvals", icon: ArrowLeftRight },
    { label: "Loan applications to review", count: pending.filter((p) => p.itemType === "loan").length, to: "/admin/approvals", icon: HandCoins },
    { label: "Reconciliation reviews", count: pending.filter((p) => p.itemType === "reconciliation").length, to: "/admin/reconciliation", icon: Scale },
    { label: "Open exceptions", count: data.exceptions.filter((e) => e.status !== "resolved").length, to: "/admin/exceptions", icon: ShieldAlert },
    {
      label: "Overdue field visits",
      count: dashboardMetrics(data, now, 30).overdueAssignments,
      to: "/admin/assignments",
      icon: MapPinned,
    },
  ]
  return (
    <SectionCard title="Pending Actions" icon={Clock3}>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.label}>
            <Link to={row.to} className="flex items-center gap-3 rounded-md py-2.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <row.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 text-sm text-subtle-foreground">{row.label}</span>
              <span
                className={cn(
                  "flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-xs font-bold tabular-nums",
                  row.count > 0 ? "bg-primary text-primary-foreground" : "bg-elevated text-muted-foreground"
                )}
              >
                {row.count}
              </span>
              <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  )
}

function RecentActivity({ data, now, className }: { data: BankingDataset; now: number; className?: string }) {
  const events = [...data.auditEvents].sort((a, b) => b.at - a.at).slice(0, 6)
  return (
    <SectionCard
      title="Recent Activities"
      icon={ListChecks}
      className={className}
      action={
        <Link to="/admin/audit-logs" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          Audit logs
        </Link>
      }
    >
      <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-border">
        {events.map((event) => (
          <li key={event.id} className="relative flex gap-3 pl-0">
            <span
              aria-hidden="true"
              className={cn(
                "relative z-10 mt-1.5 size-[11px] shrink-0 rounded-full ring-4 ring-card",
                event.result !== "success" ? "bg-destructive" : event.entityType === "transaction" ? "bg-violet" : "bg-success"
              )}
            />
            <div className="min-w-0">
              <p className="text-sm leading-snug">{event.description}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {event.actorName} · {ENTITY_TYPE[event.entityType]} · {formatRelative(event.at, now)}
                {event.result !== "success" && (
                  <>
                    {" "}
                    · <StatusBadge status={{ label: event.result === "denied" ? "Denied" : "Failed", tone: "danger" }} className="h-5" />
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
        {events.length === 0 && (
          <li className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleDashed aria-hidden="true" className="size-4" /> No activity recorded yet.
          </li>
        )}
      </ol>
      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-3.5" /> Browser-stored demo audit records, not tamper-proof logs.
      </p>
    </SectionCard>
  )
}
