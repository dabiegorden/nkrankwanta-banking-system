import { useMemo } from "react"
import {
  ArrowLeftRight,
  BadgeCheck,
  CalendarClock,
  Coins,
  FileText,
  HandCoins,
  History,
  Hourglass,
  PieChart as PieIcon,
  ReceiptText,
  ShieldCheck,
  TrendingUp,
  Wallet,
  WalletCards,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router"

import { AccountCard } from "@/components/customer/AccountCard"
import { maskedAccount, transactionDate } from "@/components/customer/customer-portal"
import { TransactionTrendChart } from "@/components/dashboard/DashboardCharts"
import { LatestNotifications } from "@/components/dashboard/LatestNotifications"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { QuickActions, type QuickAction } from "@/components/dashboard/QuickActions"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner"
import { CollectionPerformanceChart, VerificationOverviewChart } from "@/components/officer/OfficerCharts"
import { buttonVariants } from "@/components/ui/button"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { useNow } from "@/hooks/use-now"
import { LOAN_STATUS, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DAY_MS, DISBURSED_STATUSES } from "@/lib/banking-rules"
import { accountBalance, loanPosition } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs, formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

const QUICK_ACTIONS: QuickAction[] = [
  { label: "View My Accounts", to: "/customer/accounts", icon: WalletCards, accent: "primary" },
  { label: "Verify Transaction", to: "/customer/verification", icon: ShieldCheck, accent: "violet" },
  { label: "View Transaction History", to: "/customer/transactions", icon: ArrowLeftRight, accent: "primary" },
  { label: "View Receipts", to: "/customer/receipts", icon: ReceiptText, accent: "violet" },
  { label: "Download Account Statement", to: "/customer/statements", icon: FileText, accent: "primary" },
  { label: "View My Loans", to: "/customer/loans", icon: HandCoins, accent: "violet" },
]

/** Status distribution covers the last year; customers transact less often than staff see. */
const STATUS_WINDOW_DAYS = 365

export function CustomerDashboardPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const name = data.users.find((u) => u.id === userId)?.displayName ?? "Customer"

  // The records loaded for a customer are already only their own.
  const figures = useMemo(() => {
    const byNewest = data.transactions.slice().sort((a, b) => b.createdAt - a.createdAt)
    const collections = byNewest.filter((t) => t.channel === "field" && t.type !== "reversal")
    // Reversed collections no longer represent funds held, so they are counted separately.
    const approvedCollections = collections.filter((t) => t.status === "approved")
    const reversedCollections = collections.filter((t) => t.status === "reversed").length
    const pending = byNewest.filter((t) => t.status === "pending_verification")
    const loans = data.loans.filter((l) => DISBURSED_STATUSES.includes(l.status)).map((loan) => ({ loan, position: loanPosition(data, loan, now) }))
    const owing = loans.filter((l) => l.position.outstanding > 0)
    const upcoming = owing.filter((l) => l.position.nextDue).sort((a, b) => a.position.nextDue!.dueDate - b.position.nextDue!.dueDate)
    return {
      balance: data.accounts.reduce((n, a) => n + accountBalance(data, a.id), 0),
      activeAccounts: data.accounts.filter((a) => a.status === "active").length,
      approvedCollections,
      reversedCollections,
      pending,
      loans,
      outstanding: owing.reduce((n, l) => n + l.position.outstanding, 0),
      outstandingPrincipal: owing.reduce((n, l) => n + l.position.outstandingPrincipal, 0),
      upcoming,
      recent: byNewest.slice(0, 6),
      recentCollections: collections.slice(0, 6),
    }
  }, [data, now])
  const next = figures.upcoming[0]

  return (
    <>
      <PageHeader
        title="Customer Dashboard"
        description="Your own accounts and activity. Balances include only independently approved postings; pending items are shown separately. All records are fictional demonstration data."
      />

      <div className="grid min-w-0 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <WelcomeBanner name={name} subtitle="View your accounts, track your transactions and stay informed about your banking activities." />

          <section aria-label="Your summary" className="@container">
            <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
              <StatCard icon={Wallet} label="Total approved balance" value={formatGhs(figures.balance)} hint={`Across ${data.accounts.length} account(s) · approved postings only`} />
              <StatCard icon={WalletCards} accent="violet" label="Active accounts" value={`${figures.activeAccounts}/${data.accounts.length}`} hint="Accounts in your name" />
              <StatCard icon={BadgeCheck} accent="success" label="Approved collections" value={formatNumber(figures.approvedCollections.length)} hint={`${formatGhs(figures.approvedCollections.reduce((n, t) => n + t.amount, 0))} collected in the field${figures.reversedCollections ? ` · ${figures.reversedCollections} later reversed` : ""}`} />
              <StatCard icon={Hourglass} accent="warning" label="Pending verification" value={formatNumber(figures.pending.length)} hint={`${formatGhs(figures.pending.reduce((n, t) => n + t.amount, 0))} · not in your balance`} />
              <StatCard icon={HandCoins} accent="info" label="Outstanding loan balance" value={formatGhs(figures.outstanding)} hint={figures.outstanding ? `${formatGhs(figures.outstandingPrincipal)} principal` : "No loan balance outstanding"} />
              <StatCard
                icon={CalendarClock}
                accent={next && next.position.nextDue!.dueDate < now ? "warning" : "primary"}
                label="Next loan repayment"
                value={next ? formatGhs(next.position.nextDue!.total - next.position.nextDue!.paid) : "None due"}
                hint={next ? `${next.loan.id} · due ${formatDate(next.position.nextDue!.dueDate)}${next.position.nextDue!.dueDate < now ? " (overdue)" : ""}` : "No active loan instalments"}
              />
            </div>
          </section>

          <SectionCard
            title="My Accounts"
            icon={WalletCards}
            action={
              <Link to="/customer/accounts" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
                View all
              </Link>
            }
          >
            {data.accounts.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No accounts are linked to your profile yet.</p>
            ) : (
              <ul className="grid gap-4 md:grid-cols-2">
                {data.accounts.map((a, i) => (
                  <li key={a.id} className="min-w-0">
                    <AccountCard data={data} account={a} to={`/customer/accounts?view=${a.id}`} accent={i % 2 === 0 ? "primary" : "violet"} />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <div className="grid min-w-0 gap-6 xl:grid-cols-5">
            <SectionCard className="xl:col-span-3" title="My Transaction Activity" description="Your monthly transactions" icon={TrendingUp}>
              <TransactionTrendChart data={data} now={now} />
            </SectionCard>
            <SectionCard className="xl:col-span-2" title="Transaction Status" description="Your transactions in the last 12 months" icon={PieIcon}>
              <VerificationOverviewChart data={data} from={now - STATUS_WINDOW_DAYS * DAY_MS} to={now} />
            </SectionCard>
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <SectionCard title="Deposit & Collection Trend" description="Approved deposits, collections and repayments" icon={Coins}>
              <CollectionPerformanceChart data={data} now={now} />
            </SectionCard>
            <LoanProgress items={figures.loans} />
          </div>

          <div className="grid min-w-0 gap-6 xl:grid-cols-2">
            <TransactionList title="Recent Transactions" icon={ArrowLeftRight} data={data} items={figures.recent} empty="No transactions recorded yet." to="/customer/transactions" />
            <TransactionList title="Recent Collections" icon={History} data={data} items={figures.recentCollections} empty="No field collections recorded yet." to="/customer/collections" />
          </div>

          <QuickActions actions={QUICK_ACTIONS} />
        </div>

        <aside className="grid min-w-0 content-start gap-6 md:grid-cols-2 2xl:grid-cols-1" aria-label="Repayments and notifications">
          <UpcomingRepayments items={figures.upcoming} now={now} />
          <LatestNotifications data={data} now={now} userId={userId} />
        </aside>
      </div>
    </>
  )
}

type LoanRow = { loan: BankingDataset["loans"][number]; position: ReturnType<typeof loanPosition> }

function LoanProgress({ items }: { items: LoanRow[] }) {
  return (
    <SectionCard title="Loan Repayment Progress" description="Approved repayments against the total payable" icon={HandCoins}>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">You have no disbursed loans. Repayment progress appears here once a loan is disbursed.</p>
      ) : (
        <ul className="flex flex-col gap-5">
          {items.map(({ loan, position }) => {
            const percent = position.totalPayable ? Math.round((position.repaid / position.totalPayable) * 100) : 0
            return (
              <li key={loan.id} className="flex flex-col gap-2">
                <Progress value={percent} aria-label={`${loan.id} repayment progress`}>
                  <ProgressLabel className="flex min-w-0 flex-wrap items-center gap-2">
                    <Link to={`/customer/loans?view=${loan.id}`} className="font-mono text-xs text-primary hover:underline">
                      {loan.id}
                    </Link>
                    <StatusBadge status={LOAN_STATUS[loan.status]} className="h-5" />
                  </ProgressLabel>
                  <ProgressValue />
                </Progress>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {formatGhs(position.repaid)} repaid of {formatGhs(position.totalPayable)} · {formatGhs(position.outstanding)} outstanding
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}

function UpcomingRepayments({ items, now }: { items: LoanRow[]; now: number }) {
  return (
    <SectionCard
      title="Upcoming Loan Repayments"
      icon={CalendarClock}
      action={
        <Link to="/customer/repayments" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 text-xs")}>
          View all
        </Link>
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No loan instalments are due.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map(({ loan, position }) => {
            const due = position.nextDue!
            const overdue = due.dueDate < now
            return (
              <li key={loan.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link to={`/customer/repayments?loan=${loan.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                    {loan.id}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    Instalment {due.number} · due {formatDate(due.dueDate)}
                  </p>
                </div>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums">{formatGhs(due.total - due.paid)}</span>
                  {overdue && <StatusBadge status={{ label: "Overdue", tone: "warning" }} className="h-5" />}
                </span>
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
                <Link to={`${to}?view=${t.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                  {t.id}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {TRANSACTION_TYPE[t.type]} · {maskedAccount(data, t.accountId)} · {formatDateTime(transactionDate(t))}
                </p>
              </div>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-semibold tabular-nums">
                  {t.direction === "debit" ? "−" : ""}
                  {formatGhs(t.amount)}
                </span>
                <StatusBadge status={TRANSACTION_STATUS[t.status]} className="h-5" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}
