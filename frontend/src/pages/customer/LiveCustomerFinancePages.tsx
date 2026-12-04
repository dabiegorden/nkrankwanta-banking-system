import { useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { Download, FileText, HandCoins, Printer, ReceiptText, SearchCheck } from "lucide-react"

import { StatementView, StatementViewPrintCopy, type StatementViewProps } from "@/components/customer/StatementDocument"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { SelectField, TextField } from "@/components/dashboard/FormFields"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { LiveOwnLoanSheet } from "@/components/dashboard/LiveLoanSheet"
import { LiveReceipt } from "@/components/dashboard/LiveTransactionSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLiveList } from "@/hooks/use-live-list"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_STATUS, optionsOf } from "@/lib/banking-labels"
import { downloadCsv, toCsv } from "@/lib/csv"
import { formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { ACCOUNT_TYPE_LABELS, customerAccountsService } from "@/src/services/customer-accounts.service"
import { accraToday, INSTITUTION, liveCsvName } from "@/src/services/field-operations.service"
import { dueDay, formatRate, LIVE_LOAN_STATUS, loansService } from "@/src/services/loans.service"
import { queryKeys } from "@/src/services/query-keys"
import { transactionsService as api, type OwnTransaction, type Statement } from "@/src/services/transactions.service"

/**
 * Customer self-service over the ledger (Phase 9C). Every request is scoped
 * on the server to the signed-in customer's linked record; nothing here can
 * change a financial status.
 */

const PAGE_SIZE = 20
const when = (iso: string | null) => (iso ? formatDateTime(Date.parse(iso)) : "—")
const UNLINKED = "Your sign-in account is not yet linked to a customer record. Please contact the bank."

function OwnTransactionSheet({ tx, onClose }: { tx: OwnTransaction | null; onClose: () => void }) {
  return (
    <DetailSheet open={Boolean(tx)} onClose={onClose} title={tx ? `Transaction ${tx.reference}` : "Transaction"} badges={tx && <StatusBadge status={TRANSACTION_STATUS[tx.status]} />}>
      {tx && (
        <div className="flex flex-col gap-5">
          <DetailList
            items={[
              { label: tx.direction === "debit" ? "Amount (debit)" : "Amount", value: <span className="font-heading text-lg font-bold tabular-nums">{formatGhs(tx.amountPesewas)}</span> },
              { label: "Type", value: tx.typeLabel },
              { label: "Account", value: tx.accountNumberMasked },
              ...(tx.loanReference ? [{ label: "Loan", value: tx.loanReference }] : []),
              { label: "Collected", value: when(tx.collectedAt) },
              { label: "Received by the bank", value: when(tx.submittedAt) },
              { label: "Decision", value: when(tx.decidedAt) },
              ...(tx.reversesReference ? [{ label: "Reverses", value: tx.reversesReference }] : []),
              ...(tx.reversalReference ? [{ label: "Reversed by", value: `${tx.reversalReference}${tx.reversedAt ? ` · ${when(tx.reversedAt)}` : " (pending)"}` }] : []),
            ]}
          />
          {tx.status === "pending_verification" && <p role="note" className="rounded-md border border-info/35 bg-info/10 px-3 py-2 text-sm">Pending independent verification. Not yet credited; no receipt is issued until it is approved.</p>}
          {tx.status === "rejected" && <p role="note" className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm">This transaction could not be verified and was not credited. Contact the bank and quote the reference.</p>}
          {tx.receiptId && <LiveReceipt receiptId={tx.receiptId} own />}
        </div>
      )}
    </DetailSheet>
  )
}

export const LiveCustomerTransactionsPage = () => <OwnTransactionsList />
export const LiveCustomerRepaymentsPage = () => <OwnTransactionsList repayments />

function OwnTransactionsList({ repayments = false }: { repayments?: boolean }) {
  const type = repayments ? "loan_repayment" : undefined
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [selected, setSelected] = useState<OwnTransaction | null>(null)
  const list = useLiveList(
    ({ page, search }) => queryKeys.transactions.mine({ page, search, status, from, to, type }),
    ({ page, search }) => api.myTransactions({ page, pageSize: PAGE_SIZE, search, type, status: status || undefined, from: from || undefined, to: to || undefined }),
    (d) => d.transactions,
    `${status}|${from}|${to}`
  )
  const { state } = list
  return (
    <>
      {repayments ? (
        <PageHeader title="Loan Repayments" description="Repayments on your loans. Only approved repayments reduce what you owe; pending ones are awaiting independent verification and have no receipt yet." />
      ) : (
        <PageHeader title="My Transactions" description="Collections, loan disbursements, repayments and reversals on your accounts. Only approved transactions count; pending ones are awaiting independent verification." />
      )}
      <section aria-label={repayments ? "My loan repayments" : "My transactions"} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Transaction reference" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
          <DateFilter label="From" value={from} onChange={setFrom} />
          <DateFilter label="To" value={to} onChange={setTo} />
        </div>
        <LiveListStatus state={state} noun="transactions" icon={ReceiptText} emptyDescription={repayments ? "Repayments on your loans will appear here." : "Transactions on your accounts will appear here."} onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden sm:table-cell">Account</TableHead>
                    <TableHead className="hidden md:table-cell">Type</TableHead>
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
                      <TableCell className="font-mono text-xs">{t.reference}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {t.direction === "debit" ? "−" : ""}
                        {formatGhs(t.amountPesewas)}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">{t.accountNumberMasked}</TableCell>
                      <TableCell className="hidden md:table-cell">{t.typeLabel}</TableCell>
                      <TableCell className="hidden md:table-cell">{when(t.submittedAt)}</TableCell>
                      <TableCell>
                        <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(t)} aria-label={`View ${t.reference}`}>
                          {t.receiptAvailable ? "Receipt" : "View"}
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
      </section>
      <OwnTransactionSheet tx={selected} onClose={() => setSelected(null)} />
    </>
  )
}

/** Read-only lookup of one of the customer's own references. Unknown and other customers' references look the same. */
export function LiveVerifyTransactionPage() {
  const [input, setInput] = useState("")
  const [reference, setReference] = useState("")
  const [error, setError] = useState<string | undefined>()
  const query = useQuery({ queryKey: queryKeys.transactions.verify(reference), queryFn: () => unwrap(api.verify(reference)), enabled: Boolean(reference), retry: false })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = input.trim().toUpperCase()
    if (!/^TXN-\d{8}$/.test(next)) return setError("Enter a reference such as TXN-00000012.")
    setError(undefined)
    setReference(next)
  }

  const t = query.data?.transaction
  return (
    <>
      <PageHeader title="Verify Transaction" description="Check the status of a transaction reference on your accounts. Verification is read-only; it never approves or changes anything." />
      <SectionCard title="Transaction reference" icon={SearchCheck}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <TextField label="Reference" value={input} onChange={(e) => setInput(e.target.value)} error={error} placeholder="TXN-00000012" autoComplete="off" className="sm:max-w-xs" />
          <Button type="submit" size="lg" disabled={query.isFetching}>
            {query.isFetching ? "Checking…" : "Verify"}
          </Button>
        </form>
      </SectionCard>
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>Not found</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {t && (
        <SectionCard title={`Reference ${t.reference}`} action={<StatusBadge status={TRANSACTION_STATUS[t.status]} />}>
          <DetailList
            items={[
              { label: "Type", value: t.typeLabel },
              { label: "Amount", value: formatGhs(t.amountPesewas) },
              { label: "Account", value: t.accountNumberMasked },
              { label: "Collected", value: when(t.collectedAt) },
              { label: "Status", value: TRANSACTION_STATUS[t.status].label },
              { label: "Decision time", value: when(t.status === "reversed" ? t.reversedAt : t.decidedAt) },
              { label: "Receipt", value: t.receiptAvailable ? `Available (${t.receiptReference}) — see Receipts` : t.status === "pending_verification" ? "Issued after approval" : "Not issued" },
            ]}
          />
          <p className="mt-3 text-xs text-muted-foreground">Checked {when(query.data?.checkedAt ?? null)} (Africa/Accra). Academic prototype record.</p>
        </SectionCard>
      )}
    </>
  )
}

export function LiveCustomerReceiptsPage() {
  const [selected, open, close] = useViewParam()
  const list = useLiveList(
    ({ page, search }) => queryKeys.transactions.receipts({ own: true, page, search }),
    ({ page, search }) => api.myReceipts({ page, pageSize: PAGE_SIZE, search }),
    (d) => d.receipts,
    ""
  )
  const { state } = list
  return (
    <>
      <PageHeader title="My Receipts" description="Final receipts for your approved collections. A reversed transaction keeps its original receipt, clearly marked as reversed." />
      <section aria-label="My receipts" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Receipt or transaction reference" />
        <LiveListStatus state={state} noun="receipts" icon={ReceiptText} emptyDescription="Receipts appear once your collections are independently approved." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <ul className="grid gap-3 sm:grid-cols-2">
              {state.items.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-border bg-elevated p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm">{r.reference}</span>
                    <StatusBadge status={r.reversed ? { label: "Reversed", tone: "neutral" } : { label: "Approved", tone: "success" }} />
                  </div>
                  <span className="font-heading text-xl font-bold tabular-nums">{formatGhs(r.amountPesewas)}</span>
                  <span className="text-xs text-muted-foreground">
                    {r.transactionReference} · {r.accountNumberMasked} · approved {when(r.approvedAt)}
                  </span>
                  <Button size="sm" variant="secondary" className="self-start" onClick={() => open(r.id)}>
                    <Printer aria-hidden="true" /> View and print
                  </Button>
                </li>
              ))}
            </ul>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="receipts" onPage={list.setPage} />
          </>
        )}
      </section>
      <DetailSheet open={Boolean(selected)} onClose={close} title="Receipt" description="Academic prototype record.">
        {selected && <LiveReceipt receiptId={selected} own />}
      </DetailSheet>
    </>
  )
}

const monthStart = () => `${accraToday().slice(0, 8)}01`
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

function statementProps(s: Statement): StatementViewProps {
  return {
    institution: INSTITUTION,
    customerName: s.customerName,
    accountLabel: `${s.account.accountNumberMasked}${s.account.nickname ? ` · ${s.account.nickname}` : ""}`,
    accountType: ACCOUNT_TYPE_LABELS[s.account.type as keyof typeof ACCOUNT_TYPE_LABELS] ?? s.account.type,
    periodStart: dayMs(s.from),
    periodEnd: dayMs(s.to),
    generatedAt: Date.parse(s.generatedAt),
    opening: s.openingBalancePesewas,
    credits: s.creditsPesewas,
    debits: s.debitsPesewas,
    closing: s.closingBalancePesewas,
    lines: s.lines.map((l) => ({ key: l.id, postedAt: Date.parse(l.postedAt), reference: l.reference, description: l.description, credit: l.creditPesewas, debit: l.debitPesewas, balance: l.balancePesewas })),
    note: `Postings are dated by their ledger posting time (Africa/Accra). Pending and rejected transactions are excluded; a reversal appears as a separate debit and the original credit stays listed.${s.truncated ? ` Showing the first ${s.lines.length} of ${s.entryCount} entries; totals cover the whole period.` : ""}`,
    footer: s.notice,
  }
}

/** Ledger statement for one of the customer's accounts: preview, CSV and print. */
export function LiveStatementsPage() {
  const accounts = useQuery({ queryKey: queryKeys.self.accounts, queryFn: () => unwrap(customerAccountsService.myAccounts()) })
  const [accountId, setAccountId] = useState("")
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(accraToday)
  const [request, setRequest] = useState<{ accountId: string; from: string; to: string } | null>(null)
  const [error, setError] = useState<string | undefined>()
  const statement = useQuery({
    queryKey: queryKeys.transactions.statement(request?.accountId ?? "", request?.from ?? "", request?.to ?? ""),
    queryFn: () => unwrap(api.myStatement(request!.accountId, request!.from, request!.to)),
    enabled: Boolean(request),
    retry: false,
  })
  const chosen = accountId || accounts.data?.accounts[0]?.id || ""

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!chosen) return setError("Choose an account.")
    if (!from || !to || from > to) return setError("Choose a start date on or before the end date.")
    setError(undefined)
    setRequest({ accountId: chosen, from, to })
  }

  function exportCsv(s: Statement) {
    const rows = [
      [s.from, "", "Opening balance", "", "", (s.openingBalancePesewas / 100).toFixed(2)],
      ...s.lines.map((l) => [l.postedAt, l.reference, l.description, l.creditPesewas ? (l.creditPesewas / 100).toFixed(2) : "", l.debitPesewas ? (l.debitPesewas / 100).toFixed(2) : "", (l.balancePesewas / 100).toFixed(2)]),
      [s.to, "", "Closing balance", "", "", (s.closingBalancePesewas / 100).toFixed(2)],
    ]
    downloadCsv(liveCsvName(`statement-${s.account.accountNumberMasked.slice(-4)}`), toCsv(["Posted", "Reference", "Description", "Credit (GHS)", "Debit (GHS)", "Balance (GHS)"], rows))
  }

  const s = statement.data?.statement
  return (
    <>
      <PageHeader title="Account Statements" description="Statements built from approved ledger postings only, for any period of up to one year." />
      <SectionCard title="Statement period" icon={FileText}>
        {accounts.isError && <p className="text-sm text-destructive">{/not yet linked/i.test(apiErrorOf(accounts.error).message) ? UNLINKED : apiErrorOf(accounts.error).message}</p>}
        <form onSubmit={generate} noValidate className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SelectField
            label="Account"
            value={chosen}
            onChange={(e) => setAccountId(e.target.value)}
            options={(accounts.data?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.nickname || ACCOUNT_TYPE_LABELS[a.type]} · •••${a.accountNumber.slice(-4)}` }))}
            className="sm:min-w-64"
          />
          <DateFilter label="From" value={from} onChange={setFrom} />
          <DateFilter label="To" value={to} onChange={setTo} />
          <Button type="submit" size="lg" disabled={statement.isFetching || !chosen}>
            {statement.isFetching ? "Generating…" : "Generate"}
          </Button>
        </form>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </SectionCard>
      {statement.isError && (
        <Alert variant="destructive">
          <AlertTitle>The statement could not be generated</AlertTitle>
          <AlertDescription>{apiErrorOf(statement.error).message}</AlertDescription>
        </Alert>
      )}
      {statement.isFetching && !s && <Skeleton role="status" aria-label="Generating statement" className="h-72 w-full" />}
      {s && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="secondary" onClick={() => exportCsv(s)}>
              <Download aria-hidden="true" /> Export CSV
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print
            </Button>
          </div>
          <StatementView {...statementProps(s)} />
          <StatementViewPrintCopy {...statementProps(s)} />
        </div>
      )}
    </>
  )
}

/** The customer's own loans: status, schedule position and approved repayments only. */
export function LiveMyLoansPage() {
  const [status, setStatus] = useState("")
  const [selected, open, close] = useViewParam()
  const list = useLiveList(
    ({ page, search }) => queryKeys.loans.mine({ page, search, status }),
    ({ page, search }) => loansService.myLoans({ page, pageSize: PAGE_SIZE, search, status: status || undefined }),
    (d) => d.loans,
    status
  )
  const { state } = list
  return (
    <>
      <PageHeader title="My Loans" description="Your loan applications and loans. Amounts owed count approved repayments only. Academic prototype records; no live lending." />
      <section aria-label="My loans" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Loan reference or purpose" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(Object.fromEntries(Object.entries(LIVE_LOAN_STATUS).map(([k, v]) => [k, v.label])))} allLabel="All statuses" />
        </div>
        <LiveListStatus state={state} noun="loans" icon={HandCoins} emptyDescription="Loans recorded for you by the bank will appear here." onRetry={list.reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Loan</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Outstanding</TableHead>
                    <TableHead className="hidden md:table-cell">Next due</TableHead>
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
                        <span className="font-mono text-xs">{l.reference}</span>
                        <span className="block text-xs text-muted-foreground">
                          {l.purpose} · {formatRate(l.annualRateBps)} · {l.termMonths} mo
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatGhs(l.approvedPrincipalPesewas ?? l.requestedPrincipalPesewas)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{l.status === "active" || l.status === "completed" ? formatGhs(l.outstandingPesewas) : "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">{dueDay(l.nextDueDate)}</TableCell>
                      <TableCell>
                        <StatusBadge status={LIVE_LOAN_STATUS[l.displayStatus]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => open(l.id)} aria-label={`View ${l.reference}`}>
                          View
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
      </section>
      <LiveOwnLoanSheet loanId={selected} onClose={close} />
    </>
  )
}
