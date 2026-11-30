import { useMemo, useState } from "react"
import { AlertTriangle, CalendarClock, HandCoins, Landmark } from "lucide-react"

import { LoanDetailSheet } from "@/components/customer/LoanDetailSheet"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SelectFilter } from "@/components/dashboard/TableFilters"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { LOAN_STATUS } from "@/lib/banking-labels"
import { DISBURSED_STATUSES, pesewasToDecimal, type LoanPosition } from "@/lib/banking-rules"
import { loanPosition } from "@/lib/banking-selectors"
import { formatDate, formatGhs } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Loan } from "@/src/types/banking.types"

type Row = { loan: Loan; position: LoanPosition; progress: number }

export function MyLoansPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [status, setStatus] = useState("")
  // Already only this customer's submitted applications and loans.
  const all = useMemo<Row[]>(
    () =>
      data.loans.map((loan) => {
        const position = loanPosition(data, loan, now)
        const disbursed = DISBURSED_STATUSES.includes(loan.status)
        return { loan, position, progress: disbursed && position.totalPayable ? Math.round((position.repaid / position.totalPayable) * 100) : 0 }
      }),
    [data, now]
  )
  const rows = all.filter((r) => !status || r.loan.status === status)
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
    { id: "purpose", header: "Loan type", cell: (r) => r.loan.purpose, sortValue: (r) => r.loan.purpose.toLowerCase(), exportValue: (r) => r.loan.purpose },
    { id: "principal", header: "Principal", cell: (r) => formatGhs(r.loan.principal), sortValue: (r) => r.loan.principal, exportValue: (r) => pesewasToDecimal(r.loan.principal), align: "right" },
    { id: "rate", header: "Rate · term", cell: (r) => `${(r.loan.annualRateBps / 100).toFixed(2)}% · ${r.loan.termMonths} mo`, exportValue: (r) => `${(r.loan.annualRateBps / 100).toFixed(2)}% flat, ${r.loan.termMonths} months` },
    { id: "outstanding", header: "Outstanding principal", cell: (r) => <span className="font-semibold">{formatGhs(r.position.outstandingPrincipal)}</span>, sortValue: (r) => r.position.outstandingPrincipal, exportValue: (r) => pesewasToDecimal(r.position.outstandingPrincipal), align: "right" },
    { id: "interest", header: "Remaining interest", cell: (r) => formatGhs(r.position.remainingInterest), sortValue: (r) => r.position.remainingInterest, exportValue: (r) => pesewasToDecimal(r.position.remainingInterest), align: "right", hideable: true },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={LOAN_STATUS[r.loan.status]} />, sortValue: (r) => r.loan.status, exportValue: (r) => LOAN_STATUS[r.loan.status].label },
    { id: "next", header: "Next repayment", cell: (r) => (r.position.nextDue ? formatDate(r.position.nextDue.dueDate) : "—"), sortValue: (r) => r.position.nextDue?.dueDate ?? Number.MAX_SAFE_INTEGER, exportValue: (r) => (r.position.nextDue ? formatDate(r.position.nextDue.dueDate) : "") },
    {
      id: "progress",
      header: "Repaid",
      cell: (r) =>
        DISBURSED_STATUSES.includes(r.loan.status) ? (
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className="block h-full bg-primary" style={{ width: `${r.progress}%` }} />
            </span>
            <span className="tabular-nums">{r.progress}%</span>
          </span>
        ) : (
          "—"
        ),
      sortValue: (r) => r.progress,
      exportValue: (r) => (DISBURSED_STATUSES.includes(r.loan.status) ? `${r.progress}%` : ""),
    },
  ]

  return (
    <>
      <PageHeader title="My Loans" description="Your loan applications and loans. Figures use the demonstration flat-interest assumptions. Loans cannot be applied for, approved or changed from this portal." />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @5xl:grid-cols-4">
        <StatCard icon={HandCoins} label="Loans & applications" value={all.length} hint={`${live.length} being repaid`} />
        <StatCard icon={Landmark} accent="violet" label="Outstanding" value={formatGhs(live.reduce((n, r) => n + r.position.outstanding, 0))} hint={`${formatGhs(live.reduce((n, r) => n + r.position.outstandingPrincipal, 0))} principal`} />
        <StatCard icon={AlertTriangle} accent="warning" label="Arrears" value={formatGhs(live.reduce((n, r) => n + r.position.arrears, 0))} hint="Overdue instalment amounts" />
        <StatCard icon={CalendarClock} accent="info" label="Under review" value={all.filter((r) => r.loan.status === "pending_review").length} hint="Awaiting an independent decision" />
        </div>
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.loan.id}
        caption="Your loans"
        resetKey={status}
        filtered={!!status}
        onResetFilters={() => setStatus("")}
        exportName="my-loans"
        onExported={(n) => void run((s) => s.recordExport("loan", "Exported own loan summary CSV", n), "Export complete", { toastError: false })}
        empty={{ title: "No loans", description: "Loan applications recorded for you by the bank appear here." }}
        initialSort={{ id: "ref", desc: true }}
        toolbar={<SelectFilter label="Loan status" value={status} onChange={setStatus} options={[...new Set(all.map((r) => r.loan.status))].map((value) => ({ value, label: LOAN_STATUS[value].label }))} allLabel="All statuses" />}
      />
      <LoanDetailSheet loanId={viewId} onClose={closeView} />
    </>
  )
}
