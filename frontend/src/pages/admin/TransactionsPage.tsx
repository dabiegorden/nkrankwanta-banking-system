import { useId, useMemo, useState } from "react"
import { ArrowLeftRight, BadgeCheck, Clock3, Eye, Lock, Undo2, UserCheck, XCircle } from "lucide-react"

import { AssignReviewerDialog, type ReviewTarget } from "@/components/admin/AssignReviewerDialog"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useViewParam } from "@/hooks/use-view-param"
import { COLLECTION_METHOD, optionsOf, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { correctionFor } from "@/lib/banking-workflow"
import { canRequestReversal, DAY_MS, maskAccountNumber, parseCedisToPesewas, pesewasToDecimal } from "@/lib/banking-rules"
import { collectorName, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs, fromDateInputValue } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Transaction } from "@/src/types/banking.types"

export function TransactionsPage() {
  const data = useBankingData()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const [collector, setCollector] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [minAmount, setMinAmount] = useState("")
  const [maxAmount, setMaxAmount] = useState("")
  const [reversing, setReversing] = useState<Transaction | null>(null)
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null)

  const { accountsById } = getIndex(data)
  const fromTs = fromDateInputValue(from)
  const toTs = fromDateInputValue(to)
  const min = minAmount ? parseCedisToPesewas(minAmount) : null
  const max = maxAmount ? parseCedisToPesewas(maxAmount) : null
  const rows = useMemo(
    () =>
      data.transactions.filter(
        (t) =>
          matchesQuery(query, t.id, customerName(data, t.customerId), t.customerId) &&
          (!type || t.type === type) &&
          (!status || t.status === status) &&
          (!collector || t.collectorId === collector) &&
          (Number.isNaN(fromTs) || t.createdAt >= fromTs) &&
          (Number.isNaN(toTs) || t.createdAt < toTs + DAY_MS) &&
          (min === null || t.amount >= min) &&
          (max === null || t.amount <= max)
      ),
    [data, query, type, status, collector, fromTs, toTs, min, max]
  )

  function reviewTargetFor(t: Transaction): ReviewTarget {
    return { itemType: "transaction", id: t.id, makerId: t.initiatedBy, reviewerId: t.assignedReviewerId }
  }

  const columns: DataTableColumn<Transaction>[] = [
    {
      id: "ref",
      header: "Reference",
      cell: (t) => (
        <button type="button" onClick={() => openView(t.id)} className="rounded font-mono text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {t.id}
        </button>
      ),
      sortValue: (t) => t.id,
    },
    { id: "customer", header: "Customer", cell: (t) => <RecordLink to="/admin/customers" id={t.customerId}>{customerName(data, t.customerId)}</RecordLink>, sortValue: (t) => customerName(data, t.customerId).toLowerCase(), exportValue: (t) => customerName(data, t.customerId) },
    {
      id: "account",
      header: "Account",
      cell: (t) => <span className="font-mono text-xs text-subtle-foreground">{t.loanId ? t.loanId : maskAccountNumber(accountsById.get(t.accountId)?.accountNumber ?? "")}</span>,
      sortValue: (t) => t.accountId,
      exportValue: (t) => (t.loanId ? t.loanId : maskAccountNumber(accountsById.get(t.accountId)?.accountNumber ?? "")),
      hideable: true,
    },
    { id: "type", header: "Type", cell: (t) => TRANSACTION_TYPE[t.type], sortValue: (t) => t.type, exportValue: (t) => TRANSACTION_TYPE[t.type] },
    {
      id: "amount",
      header: "Amount",
      cell: (t) => (
        <span className="font-semibold">
          {t.direction === "debit" ? "−" : ""}
          {formatGhs(t.amount)}
        </span>
      ),
      sortValue: (t) => t.amount,
      exportValue: (t) => pesewasToDecimal(t.direction === "debit" ? -t.amount : t.amount),
      align: "right",
    },
    { id: "initiator", header: "Initiated by", cell: (t) => <span className="text-subtle-foreground">{userName(data, t.initiatedBy)}</span>, sortValue: (t) => userName(data, t.initiatedBy).toLowerCase(), exportValue: (t) => userName(data, t.initiatedBy), hideable: true },
    { id: "collector", header: "Collector", cell: (t) => <span className="text-subtle-foreground">{collectorName(data, t.collectorId)}</span>, sortValue: (t) => collectorName(data, t.collectorId).toLowerCase(), exportValue: (t) => collectorName(data, t.collectorId), hideable: true, defaultHidden: true },
    { id: "status", header: "Status", cell: (t) => <StatusBadge status={TRANSACTION_STATUS[t.status]} />, sortValue: (t) => t.status, exportValue: (t) => TRANSACTION_STATUS[t.status].label },
    { id: "time", header: "Date & time", cell: (t) => <span className="text-subtle-foreground tabular-nums">{formatDateTime(t.createdAt)}</span>, sortValue: (t) => t.createdAt, exportValue: (t) => formatDateTime(t.createdAt) },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (t) => (
        <RowActions
          label={t.id}
          actions={[
            { label: "View details", icon: Eye, onSelect: () => openView(t.id) },
            { label: "Assign reviewer", icon: UserCheck, onSelect: () => setReviewTarget(reviewTargetFor(t)), disabled: t.status !== "pending_verification" },
            { label: "Request reversal", icon: Undo2, onSelect: () => setReversing(t), disabled: !canRequestReversal(t, data.transactions), separated: true },
          ]}
        />
      ),
    },
  ]

  const viewing = viewId ? getIndex(data).txById.get(viewId) : undefined
  const filtered = !!(query || type || status || collector || from || to || minAmount || maxAmount)
  const sum = (s: Transaction["status"]) => data.transactions.filter((t) => t.status === s).length

  return (
    <>
      <PageHeader
        title="Transaction Management"
        description="All field and branch entries. Approved records are immutable: corrections are made only through linked reversals that an independent officer must approve."
      />
      <StatGrid>
        <StatCard icon={ArrowLeftRight} label="Transactions" value={data.transactions.length} hint={`${rows.length} match current filters`} />
        <StatCard icon={Clock3} accent="info" label="Pending verification" value={sum("pending_verification")} />
        <StatCard icon={BadgeCheck} accent="success" label="Approved" value={sum("approved")} hint={`${sum("reversed")} later reversed`} />
        <StatCard icon={XCircle} accent="warning" label="Rejected" value={sum("rejected")} hint="Never affect balances" />
      </StatGrid>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(t) => t.id}
        caption="Transactions"
        resetKey={`${query}|${type}|${status}|${collector}|${from}|${to}|${minAmount}|${maxAmount}`}
        filtered={filtered}
        onResetFilters={() => {
          setQuery("")
          setType("")
          setStatus("")
          setCollector("")
          setFrom("")
          setTo("")
          setMinAmount("")
          setMaxAmount("")
        }}
        exportName="transactions"
        onExported={(n) => void run((s) => s.recordExport("transaction", "Exported transactions CSV", n), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No transactions", description: "Transactions appear when collectors or officers record them." }}
        initialSort={{ id: "time", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Reference or customer" />
            <SelectFilter label="Type" value={type} onChange={setType} options={optionsOf(TRANSACTION_TYPE)} allLabel="All types" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
            <SelectFilter label="Collector" value={collector} onChange={setCollector} options={data.collectors.map((c) => ({ value: c.id, label: collectorName(data, c.id) }))} allLabel="All collectors" />
            <DateFilter label="From" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
            <AmountFilter label="Min GHS" value={minAmount} onChange={setMinAmount} invalid={!!minAmount && min === null} />
            <AmountFilter label="Max GHS" value={maxAmount} onChange={setMaxAmount} invalid={!!maxAmount && max === null} />
          </>
        }
      />

      <AssignReviewerDialog target={reviewTarget} onClose={() => setReviewTarget(null)} />
      <ConfirmDialog
        open={reversing !== null}
        onOpenChange={(open) => !open && setReversing(null)}
        title={`Request reversal of ${reversing?.id ?? ""}?`}
        description={
          reversing
            ? `A separate ${reversing.direction === "credit" ? "debit" : "credit"} of ${formatGhs(reversing.amount)} will be created as pending verification. The original stays unchanged, and balances only change after an independent officer approves the reversal.`
            : ""
        }
        confirmLabel="Request reversal"
        destructive
        reasonLabel="Reason for reversal"
        minReason={10}
        onConfirm={async (reason) => {
          if (!reversing) return false
          const result = await run((s) => s.requestReversal(reversing.id, reason), "Reversal requested — awaiting independent verification")
          if (result.ok) openView(result.data.id)
          return result.ok
        }}
      />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        title={viewing ? `Transaction ${viewing.id}` : "Transaction"}
        description={viewing ? `${TRANSACTION_TYPE[viewing.type]} · ${customerName(data, viewing.customerId)}` : undefined}
        badges={viewing && <StatusBadge status={TRANSACTION_STATUS[viewing.status]} />}
        actions={
          viewing && (
            <>
              {viewing.status === "pending_verification" && (
                <Button variant="secondary" onClick={() => setReviewTarget(reviewTargetFor(viewing))}>
                  <UserCheck aria-hidden="true" /> {viewing.assignedReviewerId ? "Reassign reviewer" : "Assign reviewer"}
                </Button>
              )}
              {canRequestReversal(viewing, data.transactions) && (
                <Button variant="destructive" onClick={() => setReversing(viewing)}>
                  <Undo2 aria-hidden="true" /> Request reversal
                </Button>
              )}
            </>
          )
        }
      >
        {viewing ? <TransactionDetails data={data} tx={viewing} /> : <RecordNotFound label="Transaction" />}
      </DetailSheet>
    </>
  )
}

function AmountFilter({ label, value, onChange, invalid }: { label: string; value: string; onChange: (v: string) => void; invalid: boolean }) {
  const id = useId()
  return (
    <div className="flex w-28 flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} placeholder="0.00" className="h-9" />
    </div>
  )
}

function TransactionDetails({ data, tx }: { data: BankingDataset; tx: Transaction }) {
  const index = getIndex(data)
  const account = index.accountsById.get(tx.accountId)
  const receipt = index.receiptByTx.get(tx.id)
  const approvals = (index.approvalsByItem.get(tx.id) ?? []).slice().sort((a, b) => b.at - a.at)
  const pendingReversal = data.transactions.find((t) => t.reversalOf === tx.id && t.status === "pending_verification")
  const correction = correctionFor(data, tx.id)
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-xs text-muted-foreground">{tx.direction === "credit" ? "Credit" : "Debit"}</p>
        <p className="font-heading text-3xl font-extrabold tabular-nums">
          {tx.direction === "debit" ? "−" : ""}
          {formatGhs(tx.amount)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {tx.status === "pending_verification"
            ? "Pending — not included in any balance until independently approved."
            : tx.status === "rejected"
              ? "Rejected — never affected any balance."
              : tx.status === "reversed"
                ? "Approved, then compensated by a linked reversal. The original record is preserved."
                : "Approved posting."}
        </p>
      </div>
      <DetailList
        items={[
          { label: "Customer", value: <RecordLink to="/admin/customers" id={tx.customerId}>{customerName(data, tx.customerId)}</RecordLink> },
          { label: tx.loanId ? "Loan" : "Account", value: tx.loanId ? <RecordLink to="/admin/loans" id={tx.loanId} mono>{tx.loanId}</RecordLink> : <RecordLink to="/admin/accounts" id={tx.accountId}>{maskAccountNumber(account?.accountNumber ?? "")}</RecordLink> },
          { label: "Channel", value: tx.channel === "field" ? "Field collection" : tx.channel === "branch" ? "Branch counter" : "System / administrative" },
          { label: "Collector", value: tx.collectorId ? <RecordLink to="/admin/collectors" id={tx.collectorId}>{collectorName(data, tx.collectorId)}</RecordLink> : "—" },
          { label: "Initiated by (maker)", value: `${userName(data, tx.initiatedBy)} · ${formatDateTime(tx.createdAt)}` },
          { label: "Reviewed by (checker)", value: tx.reviewedBy ? `${userName(data, tx.reviewedBy)} · ${formatDateTime(tx.reviewedAt!)}` : tx.assignedReviewerId ? `Assigned to ${userName(data, tx.assignedReviewerId)}` : "Not yet assigned" },
          ...(tx.reviewReason ? [{ label: "Review reason", value: tx.reviewReason, wide: true }] : []),
          ...(tx.assignmentId ? [{ label: "Field assignment", value: <RecordLink to="/admin/assignments" id={tx.assignmentId} mono>{tx.assignmentId}</RecordLink> }] : []),
          ...(tx.batchId ? [{ label: "Reconciliation batch", value: <RecordLink to="/admin/reconciliation" id={tx.batchId} mono>{tx.batchId}</RecordLink> }] : []),
          ...(tx.reversalOf ? [{ label: "Reverses", value: <RecordLink to="/admin/transactions" id={tx.reversalOf} mono>{tx.reversalOf}</RecordLink> }] : []),
          ...(tx.reversedBy ? [{ label: "Reversed by", value: <RecordLink to="/admin/transactions" id={tx.reversedBy} mono>{tx.reversedBy}</RecordLink> }] : []),
          ...(tx.collectedAt ? [{ label: "Collected in the field", value: `${formatDateTime(tx.collectedAt)}${tx.collectionMethod ? ` · ${COLLECTION_METHOD[tx.collectionMethod]}` : ""}` }] : []),
          ...(tx.correctionOf ? [{ label: "Corrects rejected", value: <RecordLink to="/admin/transactions" id={tx.correctionOf} mono>{tx.correctionOf}</RecordLink> }] : []),
          ...(correction ? [{ label: "Corrected by", value: <RecordLink to="/admin/transactions" id={correction.id} mono>{correction.id}</RecordLink> }] : []),
          ...(pendingReversal ? [{ label: "Pending reversal", value: <RecordLink to="/admin/transactions" id={pendingReversal.id} mono>{pendingReversal.id}</RecordLink> }] : []),
          { label: "Receipt", value: receipt ? `${receipt.id} · issued ${formatDateTime(receipt.issuedAt)}${tx.status === "reversed" ? " · voided by reversal" : ""}` : "No receipt (issued only for approved collections, deposits and repayments)", wide: true },
          { label: "Notes", value: tx.notes || "—", wide: true },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Approval history</h3>
        <SimpleList
          empty="No review actions yet."
          items={approvals.map((a) => ({
            key: a.id,
            primary: <span className="text-sm font-medium capitalize">{a.action.replace("_", " ")}</span>,
            secondary: `${userName(data, a.actorId)} · ${formatDateTime(a.at)}${a.reason ? ` · ${a.reason}` : ""}`,
          }))}
        />
      </section>
      <DemoNotice title="Immutable record">
        <span className="inline-flex items-center gap-1.5">
          <Lock aria-hidden="true" className="size-3.5" /> Transactions cannot be edited or deleted here. Approval decisions are made in the Bank Officer portal (Phase 4).
        </span>
      </DemoNotice>
    </div>
  )
}
