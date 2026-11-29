import { useMemo, useState } from "react"
import { AlertTriangle, CalendarClock, CircleCheck, Coins, Hourglass } from "lucide-react"
import { Link } from "react-router"

import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { SimpleList } from "@/components/dashboard/RecordList"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { LoanReviewSheet } from "@/components/officer/LoanReviewSheet"
import { buttonVariants } from "@/components/ui/button"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { LOAN_STATUS, type LabelTone } from "@/lib/banking-labels"
import { DISBURSED_STATUSES, LOAN_ASSUMPTIONS, pesewasToDecimal, type LoanPosition } from "@/lib/banking-rules"
import { customerName, loanPosition, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatDuration, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Loan, LoanStatus } from "@/src/types/banking.types"

type Row = { loan: Loan; position: LoanPosition; pendingRepayments: number }
type Standing = "overdue" | "on_track" | "repaid"

const STANDING: Record<Standing, LabelTone> = {
  overdue: { label: "In arrears", tone: "warning" },
  on_track: { label: "On track", tone: "success" },
  repaid: { label: "Fully repaid", tone: "neutral" },
}

const standingOf = (r: Row): Standing => (r.position.outstanding === 0 ? "repaid" : r.position.arrears > 0 ? "overdue" : "on_track")

export function LoanRepaymentsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [standing, setStanding] = useState("")
  const [loanStatus, setLoanStatus] = useState("")

  const pendingRepayments = useMemo(() => data.transactions.filter((t) => t.type === "loan_repayment" && t.status === "pending_verification").sort((a, b) => a.createdAt - b.createdAt), [data.transactions])
  const all = useMemo<Row[]>(
    () =>
      data.loans
        .filter((l) => DISBURSED_STATUSES.includes(l.status))
        .map((loan) => ({ loan, position: loanPosition(data, loan, now), pendingRepayments: pendingRepayments.filter((t) => t.loanId === loan.id).reduce((n, t) => n + t.amount, 0) })),
    [data, now, pendingRepayments]
  )
  const rows = all.filter((r) => matchesQuery(query, r.loan.id, customerName(data, r.loan.customerId)) && (!standing || standingOf(r) === standing) && (!loanStatus || r.loan.status === loanStatus))
  const live = all.filter((r) => r.position.outstanding > 0)

  const columns: DataTableColumn<Row>[] = [
    {
      id: "ref",
      header: "Loan ref",
      cell: (r) => (
        <button type="button" onClick={() => openView(r.loan.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {r.loan.id}
        </button>
      ),
      sortValue: (r) => r.loan.id,
    },
    { id: "customer", header: "Customer", cell: (r) => customerName(data, r.loan.customerId), sortValue: (r) => customerName(data, r.loan.customerId).toLowerCase(), exportValue: (r) => customerName(data, r.loan.customerId) },
    {
      id: "instalment",
      header: "Next instalment",
      cell: (r) => (r.position.nextDue ? formatGhs(r.position.nextDue.total - r.position.nextDue.paid) : "—"),
      sortValue: (r) => (r.position.nextDue ? r.position.nextDue.total - r.position.nextDue.paid : 0),
      exportValue: (r) => pesewasToDecimal(r.position.nextDue ? r.position.nextDue.total - r.position.nextDue.paid : 0),
      align: "right",
    },
    { id: "due", header: "Due date", cell: (r) => (r.position.nextDue ? formatDate(r.position.nextDue.dueDate) : "—"), sortValue: (r) => r.position.nextDue?.dueDate ?? Number.MAX_SAFE_INTEGER, exportValue: (r) => (r.position.nextDue ? formatDate(r.position.nextDue.dueDate) : "") },
    { id: "paid", header: "Amount paid", cell: (r) => formatGhs(r.position.repaid), sortValue: (r) => r.position.repaid, exportValue: (r) => pesewasToDecimal(r.position.repaid), align: "right" },
    { id: "principal", header: "Outstanding principal", cell: (r) => <span className="font-semibold">{formatGhs(r.position.outstandingPrincipal)}</span>, sortValue: (r) => r.position.outstandingPrincipal, exportValue: (r) => pesewasToDecimal(r.position.outstandingPrincipal), align: "right" },
    { id: "interest", header: "Remaining interest", cell: (r) => formatGhs(r.position.remainingInterest), sortValue: (r) => r.position.remainingInterest, exportValue: (r) => pesewasToDecimal(r.position.remainingInterest), align: "right", hideable: true },
    { id: "arrears", header: "Arrears", cell: (r) => (r.position.arrears ? <span className="font-semibold text-warning">{formatGhs(r.position.arrears)}</span> : "—"), sortValue: (r) => r.position.arrears, exportValue: (r) => pesewasToDecimal(r.position.arrears), align: "right" },
    { id: "pending", header: "Pending repayments", cell: (r) => (r.pendingRepayments ? formatGhs(r.pendingRepayments) : "—"), sortValue: (r) => r.pendingRepayments, exportValue: (r) => pesewasToDecimal(r.pendingRepayments), align: "right", hideable: true },
    {
      id: "status",
      header: "Repayment status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={STANDING[standingOf(r)]} />
          <StatusBadge status={LOAN_STATUS[r.loan.status]} />
        </span>
      ),
      sortValue: (r) => standingOf(r),
      exportValue: (r) => `${STANDING[standingOf(r)].label} (${LOAN_STATUS[r.loan.status].label})`,
    },
  ]

  return (
    <>
      <PageHeader
        title="Loan Repayments"
        description="Repayment schedules, approved repayments and arrears for disbursed loans. Pending or rejected repayments never reduce what is owed; approved repayments settle the oldest instalment first."
      />
      <StatGrid className="xl:grid-cols-5">
        <StatCard icon={CalendarClock} label="Loans being repaid" value={live.length} hint={`${all.length - live.length} fully repaid`} />
        <StatCard icon={Coins} accent="success" label="Repaid to date" value={formatGhs(all.reduce((n, r) => n + r.position.repaid, 0))} hint="Approved repayments only" />
        <StatCard icon={CircleCheck} accent="violet" label="Outstanding" value={formatGhs(live.reduce((n, r) => n + r.position.outstanding, 0))} hint={`${formatGhs(live.reduce((n, r) => n + r.position.outstandingPrincipal, 0))} principal`} />
        <StatCard icon={AlertTriangle} accent="warning" label="Arrears" value={formatGhs(live.reduce((n, r) => n + r.position.arrears, 0))} hint={`${live.filter((r) => r.position.arrears > 0).length} loans behind schedule`} />
        <StatCard icon={Hourglass} accent="info" label="Pending repayments" value={pendingRepayments.length} hint={`${formatGhs(pendingRepayments.reduce((n, t) => n + t.amount, 0))} awaiting verification`} />
      </StatGrid>

      <SectionCard title="Repayments awaiting verification" description="These do not reduce any obligation until an independent officer approves them." icon={Hourglass}>
        <SimpleList
          empty="No repayments are awaiting verification."
          items={pendingRepayments.map((t) => ({
            key: t.id,
            primary: <span className="font-mono text-xs text-primary">{t.id}</span>,
            secondary: `${t.loanId} · ${customerName(data, t.customerId)} · ${userName(data, t.initiatedBy)} · waiting ${formatDuration(now - t.createdAt)} · ${formatDateTime(t.createdAt)}`,
            trailing: (
              <span className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                <Link to={`/officer/verification?view=${t.id}`} className={buttonVariants({ size: "sm" })} aria-label={`Review repayment ${t.id}`}>
                  Review
                </Link>
              </span>
            ),
          }))}
        />
      </SectionCard>

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.loan.id}
        caption="Loan repayment positions"
        resetKey={`${query}|${standing}|${loanStatus}`}
        filtered={!!(query || standing || loanStatus)}
        onResetFilters={() => {
          setQuery("")
          setStanding("")
          setLoanStatus("")
        }}
        exportName="loan-repayments"
        onExported={(n) => void run((s) => s.recordExport("loan", "Exported loan repayment report CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No disbursed loans", description: "Loans appear here once a disbursement has been verified." }}
        initialSort={{ id: "arrears", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Loan ref or customer" />
            <SelectFilter label="Repayment status" value={standing} onChange={setStanding} options={(Object.keys(STANDING) as Standing[]).map((value) => ({ value, label: STANDING[value].label }))} allLabel="All" />
            <SelectFilter label="Loan status" value={loanStatus} onChange={setLoanStatus} options={DISBURSED_STATUSES.map((value: LoanStatus) => ({ value, label: LOAN_STATUS[value].label }))} allLabel="All statuses" />
          </>
        }
      />

      <SectionCard title="How repayments are applied (demo assumptions)" icon={CircleCheck}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-subtle-foreground">
          {LOAN_ASSUMPTIONS.map((a) => (
            <li key={a}>{a}</li>
          ))}
          <li>These are demonstration assumptions only and are not Nkrankwanta Community Bank lending policy.</li>
        </ul>
      </SectionCard>

      <LoanReviewSheet loanId={viewId} onClose={closeView} defaultTab="schedule" />
    </>
  )
}
