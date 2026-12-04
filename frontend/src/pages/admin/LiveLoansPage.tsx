import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, Banknote, Download, HandCoins, Hourglass, Plus, ReceiptText, Wallet } from "lucide-react"

import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { LiveLoanSheet, LoanFormDialog } from "@/components/dashboard/LiveLoanSheet"
import { LiveTransactionSheet } from "@/components/dashboard/LiveTransactionSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { QueueTabs } from "@/components/dashboard/QueueTabs"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useLiveList } from "@/hooks/use-live-list"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_STATUS, optionsOf } from "@/lib/banking-labels"
import { downloadCsv, toCsv } from "@/lib/csv"
import { formatDateTime, formatGhs } from "@/lib/format"
import { unwrap } from "@/lib/query-client"
import { fetchAllPages, liveCsvName } from "@/src/services/field-operations.service"
import { dueDay, formatRate, LIVE_LOAN_STATUS, loansService as api, type LoanPortfolio, type LoanRecord } from "@/src/services/loans.service"
import { queryKeys } from "@/src/services/query-keys"
import { transactionsService } from "@/src/services/transactions.service"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20
type Queue = "mine" | "unassigned" | "all"
const STATUS_OPTIONS = optionsOf(Object.fromEntries(Object.entries(LIVE_LOAN_STATUS).map(([k, v]) => [k, v.label])))

/** Server-side portfolio aggregates (approved postings only). */
function usePortfolio() {
  return useQuery({ queryKey: queryKeys.loans.summary, queryFn: () => unwrap(api.summary()) })
}

function PortfolioStats({ summary, repayments = false }: { summary: LoanPortfolio | undefined; repayments?: boolean }) {
  if (!summary) return null
  return (
    <StatGrid>
      {repayments ? (
        <>
          <StatCard icon={Hourglass} accent="info" label="Awaiting verification" value={summary.pendingRepayments} hint={`${formatGhs(summary.pendingRepaymentPesewas)} not yet applied`} />
          <StatCard icon={HandCoins} accent="success" label="Approved repayments" value={formatGhs(summary.approvedRepaymentPesewas)} hint={`${summary.approvedRepayments} repayments · ${formatGhs(summary.repaidInterestPesewas)} interest`} />
        </>
      ) : (
        <>
          <StatCard icon={HandCoins} label="Applications" value={summary.applications} hint={`${summary.pendingReview} pending review · ${summary.drafts} drafts`} />
          <StatCard icon={Banknote} accent="info" label="Awaiting disbursement" value={summary.approvedAwaitingRequest + summary.pendingDisbursement} hint={`${summary.pendingDisbursement} in verification`} />
        </>
      )}
      <StatCard icon={Wallet} accent="violet" label="Outstanding principal" value={formatGhs(summary.outstandingPrincipalPesewas)} hint={`${summary.active} active loans · ${formatGhs(summary.outstandingPesewas)} incl. interest`} />
      <StatCard icon={AlertTriangle} accent="warning" label="Arrears" value={formatGhs(summary.arrearsPesewas)} hint={`${summary.overdueLoans} loans · ${summary.overdueInstallments} overdue instalments`} />
    </StatGrid>
  )
}

/** Loan applications and portfolio for Administrators (record, submit, assign) and Bank Officers (appraise, decide). */
export function LiveLoansPage() {
  const role = useAuthStore((s) => s.user?.role)
  const officer = role === "bank_officer"
  const [queue, setQueue] = useState<Queue>(officer ? "mine" : "all")
  const [status, setStatus] = useState(officer ? "pending_review" : "")
  const [creating, setCreating] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [selected, open, close] = useViewParam()
  const portfolio = usePortfolio()

  const filters = { status: status || undefined, queue }
  const list = useLiveList(
    ({ page, search }) => queryKeys.loans.list({ page, search, ...filters }),
    ({ page, search }) => api.list({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.loans,
    `${status}|${queue}`
  )
  const { state } = list

  async function exportCsv() {
    setExporting(true)
    const all = await fetchAllPages((page) => api.list({ page, pageSize: 100, search: list.search.trim() || undefined, ...filters }), (d) => d.loans)
    setExporting(false)
    if (!all.ok) return toast.add({ title: "Export failed", description: all.error.message, type: "error" })
    const rows = all.data.map((l: LoanRecord) => [
      l.reference,
      l.customerReference,
      l.customerName,
      l.accountNumberMasked,
      ((l.approvedPrincipalPesewas ?? l.requestedPrincipalPesewas) / 100).toFixed(2),
      formatRate(l.annualRateBps),
      l.termMonths,
      LIVE_LOAN_STATUS[l.displayStatus].label,
      (l.outstandingPesewas / 100).toFixed(2),
      (l.arrearsPesewas / 100).toFixed(2),
      l.nextDueDate ?? "",
      l.assignedReviewerName ?? "",
    ])
    downloadCsv(liveCsvName("loans"), toCsv(["Reference", "Customer reference", "Customer", "Account", "Principal (GHS)", "Annual rate", "Term (months)", "Status", "Outstanding (GHS)", "Arrears (GHS)", "Next due", "Reviewer"], rows))
    toast.add({ title: `${rows.length} records exported`, type: "success" })
  }

  const table = (
    <>
      <LiveListStatus state={state} noun="loans" icon={HandCoins} emptyDescription={officer && queue !== "all" ? "No applications in this queue." : "No loans match these filters."} onRetry={list.reload} />
      {state.kind === "ready" && state.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="hidden sm:table-cell">Loan</TableHead>
                  <TableHead className="text-right">Principal</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Outstanding</TableHead>
                  <TableHead className="hidden lg:table-cell">Next due</TableHead>
                  <TableHead className="hidden lg:table-cell">Reviewer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.items.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>
                      <PersonCell name={l.customerName} detail={`${l.customerReference} · ${l.accountNumberMasked}`} accent="violet" />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className="font-mono text-xs">{l.reference}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatRate(l.annualRateBps)} · {l.termMonths} mo
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatGhs(l.approvedPrincipalPesewas ?? l.requestedPrincipalPesewas)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{l.status === "active" || l.status === "completed" ? formatGhs(l.outstandingPesewas) : "—"}</TableCell>
                    <TableCell className="hidden lg:table-cell">{dueDay(l.nextDueDate)}</TableCell>
                    <TableCell className="hidden text-subtle-foreground lg:table-cell">{l.assignedReviewerName ?? (l.status === "pending_review" ? "Unassigned" : "—")}</TableCell>
                    <TableCell>
                      <StatusBadge status={LIVE_LOAN_STATUS[l.displayStatus]} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => open(l.id)} aria-label={`${officer && l.status === "pending_review" ? "Review" : "View"} ${l.reference}`}>
                        {officer && l.status === "pending_review" ? "Review" : "View"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="loans" onPage={list.setPage} />
        </>
      )}
    </>
  )

  return (
    <>
      <PageHeader
        title={officer ? "Loan Applications" : "Loans"}
        description={
          officer
            ? "Appraise applications assigned to you or claim unassigned ones. You can never decide an application you recorded; approval moves no money."
            : "Record and submit applications, assign Bank Officer reviewers and request disbursement of approved loans. Administrators never approve loans."
        }
        actions={
          <>
            <Button size="lg" variant="secondary" disabled={exporting || state.kind !== "ready" || state.total === 0} onClick={() => void exportCsv()}>
              <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
            </Button>
            {role === "administrator" && (
              <Button size="lg" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" /> New application
              </Button>
            )}
          </>
        }
      />
      <PortfolioStats summary={portfolio.data?.summary} />

      <section aria-label="Loans" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Loan reference, purpose or customer" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} allLabel="All statuses" />
        </div>
        {officer ? (
          <QueueTabs
            label="Review queue"
            value={queue}
            onChange={setQueue}
            views={[
              { value: "mine", label: "Assigned to me" },
              { value: "unassigned", label: "Unassigned" },
              { value: "all", label: "All" },
            ]}
          >
            {table}
          </QueueTabs>
        ) : (
          table
        )}
      </section>

      <LiveLoanSheet loanId={selected} onClose={close} />
      {creating && <LoanFormDialog open onOpenChange={setCreating} />}
    </>
  )
}

/** Loan repayments as canonical transactions, with portfolio figures (Bank Officers). */
export function LiveLoanRepaymentsPage() {
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [selected, open, close] = useViewParam()
  const portfolio = usePortfolio()
  const filters = { type: "loan_repayment", status: status || undefined, from: from || undefined, to: to || undefined, queue: "all" }
  const list = useLiveList(
    ({ page, search }) => queryKeys.transactions.list({ page, search, ...filters }),
    ({ page, search }) => transactionsService.list({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.transactions,
    `${status}|${from}|${to}`
  )
  const { state } = list

  return (
    <>
      <PageHeader
        title="Loan Repayments"
        description="Repayments collected in the field. Each is verified independently; only approved repayments are allocated to instalments (oldest first) and reduce what is owed."
      />
      <PortfolioStats summary={portfolio.data?.summary} repayments />
      <section aria-label="Loan repayments" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Transaction reference or customer" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
          <DateFilter label="Received from" value={from} onChange={setFrom} />
          <DateFilter label="Received to" value={to} onChange={setTo} />
        </div>
        <LiveListStatus state={state} noun="repayments" icon={ReceiptText} emptyDescription="No loan repayments match these filters." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="hidden sm:table-cell">Reference</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden md:table-cell">Loan</TableHead>
                    <TableHead className="hidden lg:table-cell">Collector</TableHead>
                    <TableHead className="hidden md:table-cell">Received</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell>
                        <PersonCell name={t.customerName} detail={t.customerReference} accent="violet" />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs sm:table-cell">{t.reference}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatGhs(t.amountPesewas)}</TableCell>
                      <TableCell className="hidden font-mono text-xs md:table-cell">{t.loanReference ?? "—"}</TableCell>
                      <TableCell className="hidden text-subtle-foreground lg:table-cell">{t.collectorName ?? "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(t.submittedAt))}</TableCell>
                      <TableCell>
                        <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => open(t.id)} aria-label={`View ${t.reference}`}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="repayments" onPage={list.setPage} />
          </>
        )}
      </section>
      <LiveTransactionSheet transactionId={selected} onClose={close} onOpen={open} />
    </>
  )
}
