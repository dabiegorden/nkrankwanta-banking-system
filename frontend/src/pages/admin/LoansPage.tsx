import { useMemo, useState } from "react"
import { AlertTriangle, Eye, FilePlus2, HandCoins, Info, Pencil, Wallet } from "lucide-react"

import { LoanFormDialog } from "@/components/admin/LoanFormDialog"
import { DataTable, type DataTableColumn } from "@/components/dashboard/DataTable"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RowActions } from "@/components/dashboard/RowActions"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { useViewParam } from "@/hooks/use-view-param"
import { LOAN_STATUS, optionsOf, TRANSACTION_STATUS } from "@/lib/banking-labels"
import { buildRepaymentSchedule, canEditLoan, DISBURSED_STATUSES, LOAN_ASSUMPTIONS, maskAccountNumber, pesewasToDecimal, type LoanPosition } from "@/lib/banking-rules"
import { customerName, getIndex, loanPosition, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Loan } from "@/src/types/banking.types"

type Row = { loan: Loan; position: LoanPosition }

const INSTALMENT_STATUS = {
  paid: { label: "Paid", tone: "success" },
  partial: { label: "Part paid", tone: "info" },
  due: { label: "Due soon", tone: "primary" },
  overdue: { label: "Overdue", tone: "warning" },
  upcoming: { label: "Upcoming", tone: "neutral" },
} as const

export function LoansPage() {
  const data = useBankingData()
  const now = useNow()
  const { run } = useBankingAction()
  const [viewId, openView, closeView] = useViewParam()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Loan | null>(null)

  const all = useMemo<Row[]>(() => data.loans.map((loan) => ({ loan, position: loanPosition(data, loan, now) })), [data, now])
  const rows = all.filter((r) => matchesQuery(query, r.loan.id, customerName(data, r.loan.customerId), r.loan.purpose) && (!status || r.loan.status === status))
  const live = all.filter((r) => DISBURSED_STATUSES.includes(r.loan.status) && r.loan.status !== "completed")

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
    {
      id: "customer",
      header: "Customer",
      cell: (r) => <RecordLink to="/admin/customers" id={r.loan.customerId}>{customerName(data, r.loan.customerId)}</RecordLink>,
      sortValue: (r) => customerName(data, r.loan.customerId).toLowerCase(),
      exportValue: (r) => customerName(data, r.loan.customerId),
    },
    { id: "purpose", header: "Purpose", cell: (r) => <span className="text-subtle-foreground">{r.loan.purpose}</span>, sortValue: (r) => r.loan.purpose.toLowerCase(), exportValue: (r) => r.loan.purpose, hideable: true, defaultHidden: true },
    { id: "principal", header: "Principal", cell: (r) => formatGhs(r.loan.principal), sortValue: (r) => r.loan.principal, exportValue: (r) => pesewasToDecimal(r.loan.principal), align: "right" },
    { id: "outstanding", header: "Outstanding principal", cell: (r) => <span className="font-semibold">{formatGhs(r.position.outstandingPrincipal)}</span>, sortValue: (r) => r.position.outstandingPrincipal, exportValue: (r) => pesewasToDecimal(r.position.outstandingPrincipal), align: "right" },
    { id: "arrears", header: "Arrears", cell: (r) => (r.position.arrears ? <span className="text-warning">{formatGhs(r.position.arrears)}</span> : "—"), sortValue: (r) => r.position.arrears, exportValue: (r) => pesewasToDecimal(r.position.arrears), align: "right", hideable: true },
    { id: "rate", header: "Rate", cell: (r) => `${(r.loan.annualRateBps / 100).toFixed(1)}%`, sortValue: (r) => r.loan.annualRateBps, exportValue: (r) => (r.loan.annualRateBps / 100).toFixed(2), align: "right", hideable: true },
    { id: "term", header: "Term", cell: (r) => `${r.loan.termMonths} mo`, sortValue: (r) => r.loan.termMonths, align: "right", hideable: true },
    { id: "applied", header: "Applied", cell: (r) => formatDate(r.loan.appliedAt), sortValue: (r) => r.loan.appliedAt, exportValue: (r) => formatDate(r.loan.appliedAt), hideable: true },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={LOAN_STATUS[r.loan.status]} />, sortValue: (r) => r.loan.status, exportValue: (r) => LOAN_STATUS[r.loan.status].label },
    {
      id: "actions",
      header: "Actions",
      className: "w-12",
      cell: (r) => (
        <RowActions
          label={r.loan.id}
          actions={[
            { label: "View details", icon: Eye, onSelect: () => openView(r.loan.id) },
            { label: canEditLoan(r.loan) ? "Edit draft" : "Edit (drafts only)", icon: Pencil, onSelect: () => setEditing(r.loan), disabled: !canEditLoan(r.loan) },
          ]}
        />
      ),
    },
  ]

  const viewing = all.find((r) => r.loan.id === viewId)

  return (
    <>
      <PageHeader
        title="Loan Management"
        description="Loan applications, repayment schedules and repayment history. Independent approval and disbursement are part of the Bank Officer workflow (Phase 4)."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <FilePlus2 aria-hidden="true" /> Record application
          </Button>
        }
      />
      <StatGrid>
        <StatCard icon={HandCoins} label="Loans" value={all.length} hint={`${all.filter((r) => r.loan.status === "pending_review").length} pending review · ${all.filter((r) => r.loan.status === "draft").length} drafts`} />
        <StatCard icon={Wallet} accent="violet" label="Outstanding principal" value={formatGhs(live.reduce((n, r) => n + r.position.outstandingPrincipal, 0))} hint={`${live.length} disbursed loans`} />
        <StatCard icon={AlertTriangle} accent="warning" label="Arrears" value={formatGhs(live.reduce((n, r) => n + r.position.arrears, 0))} hint={`${live.filter((r) => r.position.arrears > 0).length} loans behind schedule`} />
        <StatCard icon={HandCoins} accent="success" label="Repaid to date" value={formatGhs(all.reduce((n, r) => n + r.position.repaid, 0))} />
      </StatGrid>

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.loan.id}
        caption="Loans"
        resetKey={`${query}|${status}`}
        filtered={!!(query || status)}
        onResetFilters={() => {
          setQuery("")
          setStatus("")
        }}
        exportName="loans"
        onExported={(count) => void run((s) => s.recordExport("loan", "Exported loans CSV", count), "Export recorded in audit log", { toastError: false })}
        empty={{ title: "No loans", description: "Record the first loan application." }}
        initialSort={{ id: "applied", desc: true }}
        toolbar={
          <>
            <SearchFilter value={query} onChange={setQuery} placeholder="Loan ref, customer or purpose" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(LOAN_STATUS)} allLabel="All statuses" />
          </>
        }
      />

      <SectionCard title="Simplified demo calculation assumptions" icon={Info}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-subtle-foreground">
          {LOAN_ASSUMPTIONS.map((a) => (
            <li key={a}>{a}</li>
          ))}
          <li>These are demonstration assumptions only and are not Nkrankwanta Community Bank lending policy.</li>
        </ul>
      </SectionCard>

      <LoanFormDialog open={creating} onOpenChange={(open) => !open && setCreating(false)} onSaved={(l) => openView(l.id)} />
      <LoanFormDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} loan={editing ?? undefined} />

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? `Loan ${viewing.loan.id}` : "Loan"}
        description={viewing ? `${customerName(data, viewing.loan.customerId)} · ${viewing.loan.purpose}` : undefined}
        badges={viewing && <StatusBadge status={LOAN_STATUS[viewing.loan.status]} />}
        actions={
          viewing &&
          canEditLoan(viewing.loan) && (
            <Button variant="secondary" onClick={() => setEditing(viewing.loan)}>
              <Pencil aria-hidden="true" /> Edit draft
            </Button>
          )
        }
      >
        {viewing ? <LoanDetails data={data} row={viewing} now={now} /> : <RecordNotFound label="Loan" />}
      </DetailSheet>
    </>
  )
}

function LoanDetails({ data, row, now }: { data: BankingDataset; row: Row; now: number }) {
  const { loan, position } = row
  const schedule = buildRepaymentSchedule(loan, position.repaid, now)
  const repayments = data.transactions.filter((t) => t.loanId === loan.id).sort((a, b) => b.createdAt - a.createdAt)
  const approvals = (getIndex(data).approvalsByItem.get(loan.id) ?? []).slice().sort((a, b) => b.at - a.at)
  const account = getIndex(data).accountsById.get(loan.accountId)
  const disbursed = DISBURSED_STATUSES.includes(loan.status)

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Total payable" value={formatGhs(position.totalPayable)} />
        <MiniStat label="Repaid (approved)" value={formatGhs(position.repaid)} />
        <MiniStat label="Outstanding" value={formatGhs(position.outstanding)} />
        <MiniStat label="Arrears" value={formatGhs(position.arrears)} />
      </div>
      <DetailList
        items={[
          { label: "Principal", value: formatGhs(loan.principal) },
          { label: "Flat annual rate / term", value: `${(loan.annualRateBps / 100).toFixed(2)}% · ${loan.termMonths} months` },
          { label: "Repayment account", value: account ? <RecordLink to="/admin/accounts" id={account.id}>{maskAccountNumber(account.accountNumber)}</RecordLink> : "—" },
          { label: "Recorded by", value: `${userName(data, loan.recordedBy)} · ${formatDateTime(loan.appliedAt)}` },
          { label: "Decision", value: loan.decidedAt ? `${userName(data, loan.decidedBy)} · ${formatDateTime(loan.decidedAt)}` : "Awaiting independent review" },
          { label: "Disbursed", value: loan.disbursedAt ? formatDate(loan.disbursedAt) : "Not disbursed" },
          { label: "Next instalment", value: position.nextDue ? `${formatGhs(position.nextDue.total - position.nextDue.paid)} due ${formatDate(position.nextDue.dueDate)}` : disbursed ? "None outstanding" : "—", wide: true },
          ...(loan.decisionReason ? [{ label: "Decision note", value: loan.decisionReason, wide: true }] : []),
        ]}
      />
      <Tabs defaultValue="schedule">
        <ScrollableTabsList>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="repayments">Repayments ({repayments.length})</TabsTrigger>
          <TabsTrigger value="approvals">Approval history ({approvals.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="schedule" className="mt-3">
          {schedule.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">A repayment schedule is generated when the loan is disbursed.</p>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableCaption className="sr-only">Repayment schedule for {loan.id}</TableCaption>
                <TableHeader className="bg-surface">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>#</TableHead>
                    <TableHead>Due date</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">Interest</TableHead>
                    <TableHead className="text-right">Instalment</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schedule.map((i) => (
                    <TableRow key={i.number}>
                      <TableCell className="tabular-nums">{i.number}</TableCell>
                      <TableCell className="tabular-nums">{formatDate(i.dueDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatGhs(i.principal)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatGhs(i.interest)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatGhs(i.total)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatGhs(i.paid)}</TableCell>
                      <TableCell>
                        <StatusBadge status={INSTALMENT_STATUS[i.status]} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
        <TabsContent value="repayments" className="mt-3">
          <SimpleList
            empty="No repayments recorded."
            items={repayments.map((t) => ({
              key: t.id,
              primary: <RecordLink to="/admin/transactions" id={t.id} mono>{t.id}</RecordLink>,
              secondary: `${t.type === "reversal" ? "Reversal" : "Repayment"} · ${formatDateTime(t.createdAt)}`,
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }))}
          />
        </TabsContent>
        <TabsContent value="approvals" className="mt-3">
          <SimpleList
            empty="No review decisions yet. Independent approval belongs to the Bank Officer workflow (Phase 4)."
            items={approvals.map((a) => ({
              key: a.id,
              primary: <span className="text-sm font-medium capitalize">{a.action.replace("_", " ")}</span>,
              secondary: `${userName(data, a.actorId)} · ${formatDateTime(a.at)}${a.reason ? ` · ${a.reason}` : ""}`,
            }))}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
