import { useMemo, useState } from "react"
import { AlertTriangle, CalendarClock, CircleCheck, Coins, Download, HandCoins, Hourglass, Landmark, Printer, ReceiptText } from "lucide-react"
import { useSearchParams } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { transactionDate } from "@/components/customer/customer-portal"
import { TransactionDetailSheet } from "@/components/customer/TransactionDetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RepaymentScheduleTable } from "@/components/dashboard/RepaymentScheduleTable"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { LOAN_STATUS, TRANSACTION_STATUS, TRANSACTION_TYPE, type LabelTone } from "@/lib/banking-labels"
import { buildRepaymentSchedule, DAY_MS, DISBURSED_STATUSES, LOAN_ASSUMPTIONS, pesewasToDecimal } from "@/lib/banking-rules"
import { getIndex, loanPosition } from "@/lib/banking-selectors"
import { csvFileName, downloadCsv, toCsv } from "@/lib/csv"
import { formatDate, formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"

const STANDING = {
  overdue: { label: "In arrears", tone: "warning" },
  on_track: { label: "On track", tone: "success" },
  repaid: { label: "Fully repaid", tone: "neutral" },
} satisfies Record<string, LabelTone>

export function CustomerRepaymentsPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [params, setParams] = useSearchParams()
  const [viewId, openView, closeView] = useViewParam()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const index = getIndex(data)
  // Disbursed loans only: those are the ones with a repayment schedule.
  const loans = useMemo(() => data.loans.filter((l) => DISBURSED_STATUSES.includes(l.status)).sort((a, b) => b.appliedAt - a.appliedAt), [data.loans])
  const requested = params.get("loan")
  const loan = loans.find((l) => l.id === requested) ?? loans[0]

  function selectLoan(id: string) {
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set("loan", id)
      next.delete("view")
      return next
    })
  }

  if (!loan) {
    return (
      <>
        <PageHeader title="Loan Repayments" description="Track instalments and approved repayments for your disbursed loans." />
        <Empty className="rounded-xl border border-dashed border-border py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HandCoins aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No loans being repaid</EmptyTitle>
            <EmptyDescription>Repayment schedules appear here once one of your loans has been disbursed.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    )
  }

  const position = loanPosition(data, loan, now)
  const schedule = buildRepaymentSchedule(loan, position.repaid, now)
  const overdue = schedule.filter((i) => i.status === "overdue")
  const standing = position.outstanding === 0 ? STANDING.repaid : position.arrears > 0 ? STANDING.overdue : STANDING.on_track
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const history = (index.txByCustomer.get(loan.customerId) ?? [])
    .filter((t) => t.loanId === loan.id && t.type !== "loan_disbursement")
    .filter((t) => (Number.isNaN(fromTs) || transactionDate(t) >= fromTs) && (Number.isNaN(toTs) || transactionDate(t) < toTs + DAY_MS))
    .sort((a, b) => transactionDate(b) - transactionDate(a))
  const pending = history.filter((t) => t.status === "pending_verification")

  function exportSchedule() {
    const csv = toCsv(
      ["Loan", "Instalment", "Due date", "Principal (GHS)", "Interest (GHS)", "Instalment (GHS)", "Paid (GHS)", "Status"],
      schedule.map((i) => [loan.id, i.number, formatDate(i.dueDate), pesewasToDecimal(i.principal), pesewasToDecimal(i.interest), pesewasToDecimal(i.total), pesewasToDecimal(i.paid), i.status])
    )
    downloadCsv(csvFileName(`repayment-schedule-${loan.id.toLowerCase()}`), csv)
    void run((s) => s.recordExport("loan", `Exported own repayment schedule CSV for ${loan.id}`, schedule.length), "Schedule exported", { toastError: false })
  }

  return (
    <>
      <PageHeader
        title="Loan Repayments"
        description="Your instalment schedule and approved repayment history. Only approved repayments reduce what you owe; pending or rejected repayments never do."
        actions={
          <>
            <Button variant="secondary" onClick={exportSchedule}>
              <Download aria-hidden="true" /> Export schedule
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <SelectFilter
          label="Loan"
          value={loan.id}
          onChange={(id) => id && selectLoan(id)}
          options={loans.map((l) => ({ value: l.id, label: `${l.id} · ${l.purpose}` }))}
          allLabel="Select a loan"
        />
        <span className="flex flex-wrap gap-2 pb-2">
          <StatusBadge status={LOAN_STATUS[loan.status]} />
          <StatusBadge status={standing} />
        </span>
      </div>

      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
          <StatCard icon={CalendarClock} label="Upcoming instalment" value={position.nextDue ? formatGhs(position.nextDue.total - position.nextDue.paid) : "None"} hint={position.nextDue ? `Instalment ${position.nextDue.number} of ${loan.termMonths}` : "Nothing left to pay"} />
          <StatCard icon={CalendarClock} accent="violet" label="Next due date" value={position.nextDue ? formatDate(position.nextDue.dueDate) : "—"} hint={position.nextDue && position.nextDue.dueDate < now ? "Past due" : "Monthly instalments"} />
          <StatCard icon={Coins} accent="success" label="Total repaid" value={formatGhs(position.repaid)} hint={`of ${formatGhs(position.totalPayable)} payable`} />
          <StatCard icon={Landmark} accent="info" label="Outstanding principal" value={formatGhs(position.outstandingPrincipal)} />
          <StatCard icon={CircleCheck} accent="primary" label="Remaining interest" value={formatGhs(position.remainingInterest)} hint="Flat interest, demo assumption" />
          <StatCard icon={AlertTriangle} accent="warning" label="Overdue instalments" value={overdue.length} hint={position.arrears ? `${formatGhs(position.arrears)} in arrears` : "No arrears"} />
        </div>
      </div>

      {pending.length > 0 && (
        <SectionCard title="Repayments awaiting verification" icon={Hourglass} description="Recorded but not yet approved; they do not reduce your balance owed.">
          <p className="text-sm">
            {pending.length} repayment(s) totalling <span className="font-semibold tabular-nums">{formatGhs(pending.reduce((n, t) => n + t.amount, 0))}</span> are awaiting independent review.
          </p>
        </SectionCard>
      )}

      <SectionCard title={`Repayment schedule · ${loan.id}`} icon={CalendarClock} description={`Disbursed ${loan.disbursedAt ? formatDate(loan.disbursedAt) : "—"} · ${loan.termMonths} monthly instalments`}>
        <RepaymentScheduleTable schedule={schedule} caption={`Repayment schedule for ${loan.id}`} />
      </SectionCard>

      <SectionCard title="Repayment history" icon={ReceiptText} description="Approved, pending and rejected repayments for this loan">
        <div className="mb-3 flex flex-wrap items-end gap-3 print:hidden">
          <DateFilter label="From" value={from} onChange={setFrom} />
          <DateFilter label="To" value={to} onChange={setTo} />
          {(from || to) && (
            <Button
              variant="ghost"
              onClick={() => {
                setFrom("")
                setTo("")
              }}
            >
              Clear dates
            </Button>
          )}
        </div>
        <SimpleList
          empty={from || to ? "No repayments in this date range." : "No repayments recorded for this loan yet."}
          items={history.map((t) => {
            const receipt = index.receiptByTx.get(t.id)
            return {
              key: t.id,
              primary: (
                <button type="button" onClick={() => openView(t.id)} className="self-start rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  {t.id}
                </button>
              ),
              secondary: (
                <>
                  {TRANSACTION_TYPE[t.type]} · {formatDateTime(transactionDate(t))}
                  {receipt && (
                    <>
                      {" · "}
                      <RecordLink to="/customer/receipts" id={receipt.id} mono>
                        {receipt.id}
                      </RecordLink>
                    </>
                  )}
                </>
              ),
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">
                    {t.direction === "debit" ? "−" : ""}
                    {formatGhs(t.amount)}
                  </span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }
          })}
        />
      </SectionCard>

      <DemoNotice title="How repayments are applied (demo assumptions)">
        {LOAN_ASSUMPTIONS.slice(0, 5).join(" ")} These are not Nkrankwanta Community Bank lending terms.
      </DemoNotice>

      <TransactionDetailSheet txId={viewId} onClose={closeView} />
    </>
  )
}
