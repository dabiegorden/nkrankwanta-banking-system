import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { AlertTriangle, Banknote, BadgeCheck, BookUser, CalendarClock, ClipboardCheck, HandCoins, Hourglass, Landmark, MapPinned, RotateCw, TriangleAlert, Undo2, UserCheck, UserRoundX, WalletCards } from "lucide-react"

import { PageHeader } from "@/components/dashboard/PageHeader"
import { LiveLatestNotifications } from "@/components/dashboard/LiveNotifications"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { ReconciliationStats } from "@/components/dashboard/ReconciliationStats"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ASSIGNMENT_STATUS, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { fieldOperationsService as api } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

/**
 * Operational dashboard from one protected aggregate endpoint (no table
 * downloads). Submitted amounts are not approved money; approved figures and
 * deposits come from the ledger. Loan figures count approved postings only.
 */
export function LiveOperationsDashboardPage() {
  const user = useAuthStore((s) => s.user)
  const base = user?.role === "administrator" ? "/admin" : "/officer"
  const summary = useQuery({ queryKey: queryKeys.operations, queryFn: () => unwrap(api.summary()), refetchInterval: 60_000 })
  const recent = useQuery({
    queryKey: queryKeys.field.collections({ page: 1, pageSize: 6, status: "pending_verification" }),
    queryFn: () => unwrap(api.listCollections({ page: 1, pageSize: 6, status: "pending_verification" })),
  })
  const review = useQuery({
    queryKey: queryKeys.field.assignments({ status: "submitted", pageSize: 6 }),
    queryFn: () => unwrap(api.listAssignments({ status: "submitted", pageSize: 6, sort: "scheduled" })),
  })
  const s = summary.data

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Operational overview for ${user?.displayName ?? "you"}. Figures come from bank records; submitted collections are pending verification, not approved money.`}
        actions={
          <Button variant="secondary" onClick={() => void summary.refetch()} disabled={summary.isFetching}>
            <RotateCw aria-hidden="true" /> Refresh
          </Button>
        }
      />
      {summary.isError && (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>The dashboard could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(summary.error).message}</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="secondary" onClick={() => void summary.refetch()}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      )}
      {!s && !summary.isError && <Skeleton role="status" aria-label="Loading dashboard" className="h-48 w-full" />}
      {s && (
        <>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            Updated {formatDateTime(Date.parse(s.generatedAt))} · business date {s.date} (Africa/Accra)
          </p>
          <StatGrid>
            <StatCard icon={BookUser} label="Customers" value={s.customers.total} hint={`${s.customers.active} active · ${s.customers.pendingKyc} KYC pending`} />
            <StatCard icon={WalletCards} accent="violet" label="Bank accounts" value={s.accounts.total} hint={`${s.accounts.active} active`} />
            <StatCard icon={UserCheck} accent="success" label="Active Collectors" value={s.collectors.active} hint={`${s.collectors.total} Collector accounts`} />
            <StatCard icon={MapPinned} accent="info" label="Field assignments" value={s.assignments.total} hint={`${s.assignments.open} open · ${s.assignments.today} scheduled today`} />
          </StatGrid>
          <StatGrid>
            <StatCard icon={ClipboardCheck} accent="success" label="Completed visits" value={s.assignments.completed} hint={`${s.visits.total} visits recorded · ${s.visits.today} today`} />
            <StatCard icon={TriangleAlert} accent="warning" label="Overdue / awaiting review" value={`${s.assignments.overdue} / ${s.assignments.awaitingReview}`} />
            <StatCard icon={Hourglass} accent="info" label="Pending collections" value={s.collections.pendingCount} hint={`${formatGhs(s.collections.pendingPesewas)} awaiting verification`} />
            <StatCard icon={HandCoins} label="Submitted collections" value={formatGhs(s.collections.submittedPesewas)} hint={`${s.collections.submittedTodayCount} today · ${formatGhs(s.collections.submittedTodayPesewas)}`} />
          </StatGrid>
          <StatGrid>
            <StatCard icon={BadgeCheck} accent="success" label="Approved collections" value={formatGhs(s.financial.approvedPesewas)} hint={`${s.financial.approvedCount} approved · ${s.financial.receiptsCount} receipts issued`} />
            <StatCard icon={Landmark} accent="violet" label="Customer deposits (ledger)" value={formatGhs(s.financial.customerDepositsPesewas)} hint="Approved postings net of reversals" />
            <StatCard icon={UserRoundX} accent="warning" label="Unassigned reviews" value={s.financial.unassignedReviews} hint={`${s.financial.pendingReversals} reversal${s.financial.pendingReversals === 1 ? "" : "s"} pending`} />
            <StatCard icon={Undo2} label="Rejected / reversed" value={`${s.financial.rejectedCount} / ${s.financial.reversedCount}`} />
          </StatGrid>
          <StatGrid>
            <StatCard icon={HandCoins} label="Loan applications" value={s.loans.applications} hint={`${s.loans.pendingReview} pending review · ${s.loans.drafts} drafts`} />
            <StatCard icon={Banknote} accent="info" label="Awaiting disbursement" value={s.loans.approvedAwaitingRequest + s.loans.pendingDisbursement} hint={`${s.loans.pendingDisbursement} in verification · ${formatGhs(s.loans.disbursedPrincipalPesewas)} disbursed`} />
            <StatCard icon={WalletCards} accent="violet" label="Loans outstanding" value={formatGhs(s.loans.outstandingPesewas)} hint={`${s.loans.active} active · ${formatGhs(s.loans.outstandingPrincipalPesewas)} principal`} />
            <StatCard icon={AlertTriangle} accent="warning" label="Loan arrears" value={formatGhs(s.loans.arrearsPesewas)} hint={`${s.loans.overdueLoans} loans · ${s.loans.pendingRepayments} repayments awaiting verification`} />
          </StatGrid>
          <ReconciliationStats />
          <p role="note" className="flex items-start gap-2 rounded-md border border-border bg-elevated px-3 py-2 text-sm text-subtle-foreground">
            <Landmark aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {s.message}
          </p>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Latest pending collections"
          icon={Hourglass}
          action={
            <Link to={`${base}/${base === "/admin" ? "transactions" : "verification"}`} className={buttonVariants({ variant: "link", size: "sm" })}>
              View all
            </Link>
          }
        >
          {recent.data?.collections.length ? (
            <ul className="flex flex-col gap-2">
              {recent.data.collections.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                  <span>
                    <span className="font-mono text-xs">{c.reference}</span> · {c.customerName}
                    <span className="block text-xs text-muted-foreground">
                      {c.collectorName} · {formatDateTime(Date.parse(c.submittedAt))}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">{formatGhs(c.amountPesewas)}</span>
                    <StatusBadge status={TRANSACTION_STATUS[c.status]} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{recent.isLoading ? "Loading…" : "No collections are pending verification."}</p>
          )}
        </SectionCard>
        <SectionCard
          title="Visits awaiting review"
          icon={CalendarClock}
          action={
            <Link to={`${base}/assignments?status=submitted`} className={buttonVariants({ variant: "link", size: "sm" })}>
              View all
            </Link>
          }
        >
          {review.data?.assignments.length ? (
            <ul className="flex flex-col gap-2">
              {review.data.assignments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
                  <Link to={`${base}/assignments?status=submitted&assignment=${a.id}`} className="hover:underline">
                    <span className="font-mono text-xs">{a.reference}</span> · {a.customerName}
                    <span className="block text-xs text-muted-foreground">{a.collectorName}</span>
                  </Link>
                  <StatusBadge status={ASSIGNMENT_STATUS[a.effectiveStatus]} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{review.isLoading ? "Loading…" : "No submitted visits are waiting."}</p>
          )}
        </SectionCard>
      </div>
      <LiveLatestNotifications />
    </>
  )
}
