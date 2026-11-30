import { createPortal } from "react-dom"

import { BrandMark } from "@/components/BrandLogo"
import { statementDescription } from "@/components/customer/customer-portal"
import { MiniStat } from "@/components/dashboard/RecordList"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ACCOUNT_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import type { AccountStatement } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import type { BankAccount } from "@/src/types/banking.types"

export type StatementProps = {
  institution: string
  customerName: string
  account: BankAccount
  /** Inclusive first day and inclusive last day of the period. */
  periodStart: number
  periodEnd: number
  generatedAt: number
  statement: AccountStatement
}

/**
 * A personal account statement built from approved postings only. Always
 * labelled as an academic demonstration record.
 */
export function StatementDocument({ institution, customerName, account, periodStart, periodEnd, generatedAt, statement }: StatementProps) {
  return (
    <article aria-label={`Statement for ${maskAccountNumber(account.accountNumber)}`} className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-5 print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <div>
            <p className="font-heading text-base font-bold">{institution}</p>
            <p className="text-xs text-muted-foreground">Account statement</p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Generated {formatDateTime(generatedAt)}</p>
      </header>
      <p className="rounded-md border border-dashed border-border px-3 py-2 text-center text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Academic demonstration record — not an official bank statement
      </p>
      <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {[
          ["Customer", customerName],
          ["Account", `${maskAccountNumber(account.accountNumber)} · ${account.nickname}`],
          ["Account type", ACCOUNT_TYPE[account.type]],
          ["Statement period", `${formatDate(periodStart)} – ${formatDate(periodEnd)}`],
        ].map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-wrap justify-between gap-x-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @2xl:grid-cols-4">
          <MiniStat label="Opening balance" value={formatGhs(statement.opening)} />
          <MiniStat label="Approved credits" value={formatGhs(statement.credits)} />
          <MiniStat label="Approved debits" value={formatGhs(statement.debits)} />
          <MiniStat label="Closing balance" value={formatGhs(statement.closing)} />
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableCaption className="sr-only">Approved postings in the statement period</TableCaption>
          <TableHeader className="bg-surface">
            <TableRow className="hover:bg-transparent">
              <TableHead>Posted</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="tabular-nums">{formatDate(periodStart)}</TableCell>
              <TableCell colSpan={4} className="text-muted-foreground">
                Opening balance
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatGhs(statement.opening)}</TableCell>
            </TableRow>
            {statement.lines.map((line) => (
              <TableRow key={line.tx.id}>
                <TableCell className="tabular-nums">{formatDate(line.postedAt)}</TableCell>
                <TableCell className="font-mono text-xs">{line.tx.id}</TableCell>
                <TableCell>{statementDescription(line.tx)}</TableCell>
                <TableCell className="text-right tabular-nums">{line.credit ? formatGhs(line.credit) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{line.debit ? formatGhs(line.debit) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{formatGhs(line.balance)}</TableCell>
              </TableRow>
            ))}
            {statement.lines.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                  No approved postings in this period.
                </TableCell>
              </TableRow>
            )}
            <TableRow>
              <TableCell className="tabular-nums">{formatDate(periodEnd)}</TableCell>
              <TableCell colSpan={4} className="font-semibold">
                Closing balance
              </TableCell>
              <TableCell className="text-right font-bold tabular-nums">{formatGhs(statement.closing)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Postings are dated when independently approved. Pending and rejected entries are excluded{statement.pending.length ? ` (${statement.pending.length} pending in this period, not included)` : ""}. Reversed entries remain listed, with their approved reversal shown as a separate debit. Loan repayments settle the loan, not this account.
      </p>
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">Fictional data generated for an academic prototype. No real money, customer or bank record is represented.</p>
    </article>
  )
}

/** Print-only copy of a statement. While it exists, printing shows only this statement. */
export function StatementPrintCopy(props: StatementProps) {
  return createPortal(
    <div data-receipt-print="" className="mx-auto hidden max-w-3xl print:block">
      <StatementDocument {...props} />
    </div>,
    document.body
  )
}
