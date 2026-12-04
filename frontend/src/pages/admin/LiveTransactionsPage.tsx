import { useState } from "react"
import { CheckCheck, Download, FileCheck2, Hourglass, ReceiptText, Undo2, UserRoundX } from "lucide-react"

import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { LiveReceipt, LiveTransactionSheet } from "@/components/dashboard/LiveTransactionSheet"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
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
import { fetchAllPages, liveCsvName } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { transactionsService as api, type TransactionRecord } from "@/src/services/transactions.service"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20
type View = "verification" | "approvals" | "history"
type Queue = "mine" | "unassigned" | "all"
const TYPES = { field_collection: "Field collection", deposit: "Deposit", reversal: "Reversal", loan_disbursement: "Loan disbursement", loan_repayment: "Loan repayment" }

const COPY: Record<View, { title: string; description: string; csv: string }> = {
  verification: {
    title: "Transaction Verification",
    description: "Pending collections and reversals awaiting independent review. Claim an unassigned review or open one assigned to you; you can never verify your own submission.",
    csv: "verification-queue",
  },
  approvals: {
    title: "Approvals",
    description: "Monitor pending and completed reviews, assign Bank Officer reviewers and request reversals. Administrators never approve or reject transactions.",
    csv: "approvals",
  },
  history: { title: "Transactions", description: "Every canonical transaction with its verification status. Only approved postings affect balances.", csv: "transactions" },
}

function TransactionsList({ view }: { view: View }) {
  const role = useAuthStore((s) => s.user?.role)
  const pendingView = view !== "history"
  const [queue, setQueue] = useState<Queue>(view === "verification" ? "mine" : "all")
  const [status, setStatus] = useState(pendingView ? "pending_verification" : "")
  const [type, setType] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [selected, open, close] = useViewParam()
  const [exporting, setExporting] = useState(false)

  const filters = { status: status || undefined, type: type || undefined, queue, from: from || undefined, to: to || undefined }
  const list = useLiveList(
    ({ page, search }) => queryKeys.transactions.list({ page, search, ...filters }),
    ({ page, search }) => api.list({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.transactions,
    `${status}|${type}|${queue}|${from}|${to}`
  )
  const { state, data } = list
  const counts = state.kind === "ready" ? state.counts : {}

  async function exportCsv() {
    setExporting(true)
    const all = await fetchAllPages((page) => api.list({ page, pageSize: 100, search: list.search.trim() || undefined, ...filters }), (d) => d.transactions)
    setExporting(false)
    if (!all.ok) return toast.add({ title: "Export failed", description: all.error.message, type: "error" })
    const rows = all.data.map((t: TransactionRecord) => [
      t.reference,
      t.typeLabel,
      t.customerReference,
      t.customerName,
      t.accountNumberMasked,
      t.direction,
      (t.amountPesewas / 100).toFixed(2),
      t.submittedAt,
      TRANSACTION_STATUS[t.status].label,
      t.assignedReviewerName ?? "",
      t.reviewedAt ?? "",
      t.receiptReference ?? "",
    ])
    downloadCsv(liveCsvName(COPY[view].csv), toCsv(["Reference", "Type", "Customer reference", "Customer", "Account", "Direction", "Amount (GHS)", "Received", "Status", "Reviewer", "Decided", "Receipt"], rows))
    toast.add({ title: `${rows.length} records exported`, type: "success" })
  }

  const table = (
    <>
      <LiveListStatus state={state} noun="transactions" icon={ReceiptText} emptyDescription={pendingView ? "Nothing is waiting in this queue." : "No transactions match these filters."} onRetry={list.reload} />
      {state.kind === "ready" && state.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="hidden sm:table-cell">Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="hidden md:table-cell">Type</TableHead>
                  <TableHead className="hidden lg:table-cell">Reviewer</TableHead>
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
                      <PersonCell name={t.customerName} detail={`${t.customerReference} · ${t.accountNumberMasked}`} accent="violet" />
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">{t.reference}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {t.direction === "debit" ? "−" : ""}
                      {formatGhs(t.amountPesewas)}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{t.typeLabel}</TableCell>
                    <TableCell className="hidden text-subtle-foreground lg:table-cell">{t.assignedReviewerName ?? "Unassigned"}</TableCell>
                    <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(t.submittedAt))}</TableCell>
                    <TableCell>
                      <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => open(t.id)} aria-label={`${pendingView && role === "bank_officer" ? "Review" : "View"} ${t.reference}`}>
                        {pendingView && role === "bank_officer" ? "Review" : "View"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="transactions" onPage={list.setPage} />
        </>
      )}
    </>
  )

  return (
    <>
      <PageHeader
        title={COPY[view].title}
        description={COPY[view].description}
        actions={
          <Button size="lg" variant="secondary" disabled={exporting || state.kind !== "ready" || state.total === 0} onClick={() => void exportCsv()}>
            <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        }
      />

      {state.kind === "ready" && (
        <StatGrid>
          <StatCard icon={Hourglass} accent="info" label="Pending verification" value={counts.pending_verification ?? 0} />
          {pendingView ? (
            <>
              <StatCard icon={UserRoundX} accent="warning" label="Unassigned reviews" value={data?.pendingQueue.unassigned ?? 0} />
              {role === "bank_officer" && <StatCard icon={CheckCheck} label="Assigned to me" value={data?.pendingQueue.mine ?? 0} />}
            </>
          ) : (
            <StatCard icon={FileCheck2} accent="success" label="Approved" value={counts.approved ?? 0} />
          )}
          <StatCard icon={Undo2} label="Reversed" value={counts.reversed ?? 0} hint={`${counts.rejected ?? 0} rejected`} />
        </StatGrid>
      )}

      <section aria-label="Transactions" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Transaction reference or customer" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
          <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(TYPES)} allLabel="All types" />
          <DateFilter label="Received from" value={from} onChange={setFrom} />
          <DateFilter label="Received to" value={to} onChange={setTo} />
        </div>
        {view === "verification" ? (
          <QueueTabs
            label="Review queue"
            value={queue}
            onChange={setQueue}
            views={[
              { value: "mine", label: "Assigned to me", count: data?.pendingQueue.mine },
              { value: "unassigned", label: "Unassigned", count: data?.pendingQueue.unassigned },
              { value: "all", label: "All" },
            ]}
          >
            {table}
          </QueueTabs>
        ) : (
          table
        )}
      </section>

      <LiveTransactionSheet transactionId={selected} onClose={close} onOpen={open} />
    </>
  )
}

export const LiveVerificationPage = () => <TransactionsList view="verification" />
export const LiveApprovalsPage = () => <TransactionsList view="approvals" />
export const LiveTransactionsPage = () => <TransactionsList view="history" />

/** Final financial receipts within the reader's scope (Collectors: own collections). */
export function LiveReceiptsPage() {
  const role = useAuthStore((s) => s.user?.role)
  const [selected, open, close] = useViewParam()
  const list = useLiveList(
    ({ page, search }) => queryKeys.transactions.receipts({ page, search }),
    ({ page, search }) => api.receipts({ page, pageSize: PAGE_SIZE, search }),
    (d) => d.receipts,
    ""
  )
  const { state } = list
  return (
    <>
      <PageHeader
        title="Receipts"
        description={
          role === "collector"
            ? "Final receipts for your collections, issued only after independent approval. Submission acknowledgments stay available from each collection on Transaction Status; they are never receipts."
            : "Final receipts issued on independent approval. A reversed transaction keeps its original receipt, marked as reversed."
        }
      />
      <section aria-label="Receipts" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Receipt or transaction reference" />
        <LiveListStatus state={state} noun="receipts" icon={ReceiptText} emptyDescription="Receipts appear once collections are independently approved." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Receipt</TableHead>
                    <TableHead className="hidden sm:table-cell">Customer</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden md:table-cell">Approved</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">
                        {r.reference}
                        <span className="block text-muted-foreground">{r.transactionReference}</span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">{r.customerName}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatGhs(r.amountPesewas)}</TableCell>
                      <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(r.approvedAt))}</TableCell>
                      <TableCell>
                        <StatusBadge status={r.reversed ? { label: "Reversed", tone: "neutral" } : { label: "Approved", tone: "success" }} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => open(r.id)} aria-label={`Open receipt ${r.reference}`}>
                          Receipt
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="receipts" onPage={list.setPage} />
          </>
        )}
      </section>
      <DetailSheet open={Boolean(selected)} onClose={close} title="Financial receipt" description="Issued after independent approval. Academic prototype record.">
        {selected && <LiveReceipt receiptId={selected} />}
      </DetailSheet>
    </>
  )
}
