import { useMemo, useState } from "react"
import { AlertTriangle, Banknote, FileClock, HandCoins, Wallet } from "lucide-react"

import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { LoanReviewSheet } from "@/components/officer/LoanReviewSheet"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { LOAN_STATUS, optionsOf, REVIEW_STANDING } from "@/lib/banking-labels"
import { DISBURSED_STATUSES, monthlyInstalment, pesewasToDecimal, type LoanPosition } from "@/lib/banking-rules"
import { activeDisbursement, activeOfficerUsers, customerName, loanPosition, userName } from "@/lib/banking-selectors"
import { reviewStanding } from "@/lib/banking-workflow"
import { formatDate, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Loan } from "@/src/types/banking.types"

type View = "review" | "disbursement" | "portfolio" | "all"
type Row = { loan: Loan; position: LoanPosition }

const VIEW_FILTER: Record<View, (loan: Loan) => boolean> = {
  review: (l) => l.status === "pending_review",
  disbursement: (l) => l.status === "approved",
  portfolio: (l) => DISBURSED_STATUSES.includes(l.status),
  all: () => true,
}

export function LoanApplicationsPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [view, setView] = useState<View>("review")
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [reviewer, setReviewer] = useState("")

  const all = useMemo<Row[]>(() => data.loans.filter((l) => l.status !== "draft").map((loan) => ({ loan, position: loanPosition(data, loan, now) })), [data, now])
  const rows = all.filter(
    ({ loan }) =>
      VIEW_FILTER[view](loan) &&
      matchesQuery(query, loan.id, customerName(data, loan.customerId), loan.purpose) &&
      (!status || loan.status === status) &&
      (!reviewer || (reviewer === "unassigned" ? !loan.assignedReviewerId && !loan.decidedBy : (loan.decidedBy ?? loan.assignedReviewerId) === reviewer))
  )
  const live = all.filter((r) => DISBURSED_STATUSES.includes(r.loan.status) && r.loan.status !== "completed")
  const count = (v: View) => all.filter((r) => VIEW_FILTER[v](r.loan)).length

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
    { id: "purpose", header: "Purpose / type", cell: (r) => <span className="text-subtle-foreground">{r.loan.purpose}</span>, sortValue: (r) => r.loan.purpose.toLowerCase(), exportValue: (r) => r.loan.purpose, hideable: true },
    { id: "principal", header: "Principal", cell: (r) => <span className="font-semibold">{formatGhs(r.loan.principal)}</span>, sortValue: (r) => r.loan.principal, exportValue: (r) => pesewasToDecimal(r.loan.principal), align: "right" },
    { id: "rate", header: "Rate", cell: (r) => `${(r.loan.annualRateBps / 100).toFixed(1)}%`, sortValue: (r) => r.loan.annualRateBps, exportValue: (r) => (r.loan.annualRateBps / 100).toFixed(2), align: "right", hideable: true },
    { id: "term", header: "Term", cell: (r) => `${r.loan.termMonths} mo`, sortValue: (r) => r.loan.termMonths, align: "right", hideable: true },
    { id: "instalment", header: "Monthly repayment", cell: (r) => formatGhs(monthlyInstalment(r.loan)), sortValue: (r) => monthlyInstalment(r.loan), exportValue: (r) => pesewasToDecimal(monthlyInstalment(r.loan)), align: "right", hideable: true },
    { id: "applied", header: "Applied", cell: (r) => formatDate(r.loan.appliedAt), sortValue: (r) => r.loan.appliedAt, exportValue: (r) => formatDate(r.loan.appliedAt) },
    { id: "maker", header: "Submitted by", cell: (r) => <span className="text-subtle-foreground">{userName(data, r.loan.recordedBy)}</span>, sortValue: (r) => userName(data, r.loan.recordedBy).toLowerCase(), exportValue: (r) => userName(data, r.loan.recordedBy), hideable: true },
    {
      id: "reviewer",
      header: "Reviewer",
      cell: (r) => {
        const id = r.loan.decidedBy ?? r.loan.assignedReviewerId
        return id ? <span className="text-subtle-foreground">{id === userId ? "You" : userName(data, id)}</span> : <span className="text-info">Unassigned</span>
      },
      sortValue: (r) => userName(data, r.loan.decidedBy ?? r.loan.assignedReviewerId).toLowerCase(),
      exportValue: (r) => userName(data, r.loan.decidedBy ?? r.loan.assignedReviewerId),
      hideable: true,
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={LOAN_STATUS[r.loan.status]} />
          {r.loan.status === "pending_review" && reviewStanding(r.loan.recordedBy, r.loan.assignedReviewerId, userId) !== "unassigned" && (
            <StatusBadge status={REVIEW_STANDING[reviewStanding(r.loan.recordedBy, r.loan.assignedReviewerId, userId)]} />
          )}
          {r.loan.status === "approved" && activeDisbursement(data, r.loan.id) && <StatusBadge status={{ label: "Disbursement pending", tone: "info" }} />}
          {r.position.arrears > 0 && <StatusBadge status={{ label: "In arrears", tone: "warning" }} />}
        </span>
      ),
      sortValue: (r) => r.loan.status,
      exportValue: (r) => LOAN_STATUS[r.loan.status].label,
    },
  ]

  return (
    <>
      <PageHeader
        title="Loan Applications"
        description="Appraise applications, approve or reject them independently, return them for correction and request verified disbursements. Simplified flat-interest demonstration terms only."
      />
      <StatGrid className="xl:grid-cols-5">
        <StatCard icon={FileClock} label="Pending applications" value={count("review")} hint={`${all.filter((r) => r.loan.status === "pending_review" && r.loan.assignedReviewerId === userId).length} assigned to you`} />
        <StatCard icon={Banknote} accent="violet" label="Approved, awaiting disbursement" value={count("disbursement")} />
        <StatCard icon={HandCoins} accent="success" label="Active loans" value={live.length} />
        <StatCard icon={Wallet} accent="info" label="Outstanding principal" value={formatGhs(live.reduce((n, r) => n + r.position.outstandingPrincipal, 0))} />
        <StatCard icon={AlertTriangle} accent="warning" label="Overdue loans" value={live.filter((r) => r.position.arrears > 0).length} hint={`${formatGhs(live.reduce((n, r) => n + r.position.arrears, 0))} in arrears`} />
      </StatGrid>
      <QueueTabs
        label="Loan views"
        value={view}
        onChange={setView}
        views={[
          { value: "review", label: "Awaiting review", count: count("review") },
          { value: "disbursement", label: "Awaiting disbursement", count: count("disbursement") },
          { value: "portfolio", label: "Disbursed portfolio", count: count("portfolio") },
          { value: "all", label: "All applications", count: all.length },
        ]}
      >
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r.loan.id}
          caption={`Loan applications: ${view}`}
          resetKey={`${view}|${query}|${status}|${reviewer}`}
          filtered={!!(query || status || reviewer)}
          onResetFilters={() => {
            setQuery("")
            setStatus("")
            setReviewer("")
          }}
          exportName={`loans-${view}`}
          onExported={(n) => void run((s) => s.recordExport("loan", `Exported loan applications (${view}) CSV`, n), "Export recorded in audit log", { toastError: false })}
          empty={{ title: "No loans in this view", description: "Applications recorded by administrators appear here for independent review." }}
          initialSort={{ id: "applied", desc: view !== "review" }}
          toolbar={
            <>
              <SearchFilter value={query} onChange={setQuery} placeholder="Loan ref, customer or purpose" />
              {view === "all" && <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(LOAN_STATUS).filter((o) => o.value !== "draft")} allLabel="All statuses" />}
              <SelectFilter
                label="Reviewer"
                value={reviewer}
                onChange={setReviewer}
                options={[{ value: "unassigned", label: "Unassigned" }, ...activeOfficerUsers(data).map((u) => ({ value: u.id, label: u.id === userId ? `${u.displayName} (you)` : u.displayName }))]}
                allLabel="Anyone"
              />
            </>
          }
        />
      </QueueTabs>
      <LoanReviewSheet loanId={viewId} onClose={closeView} />
    </>
  )
}
