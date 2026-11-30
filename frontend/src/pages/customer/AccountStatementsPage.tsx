import { useState, type FormEvent } from "react"
import { Download, FileText, Printer, RotateCcw } from "lucide-react"
import { useSearchParams } from "react-router"

import { statementDescription, transactionDate } from "@/components/customer/customer-portal"
import { StatementDocument, StatementPrintCopy, type StatementProps } from "@/components/customer/StatementDocument"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { DateFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { ACCOUNT_TYPE } from "@/lib/banking-labels"
import { DAY_MS, maskAccountNumber, pesewasToDecimal } from "@/lib/banking-rules"
import { accountStatement, getIndex } from "@/lib/banking-selectors"
import { csvFileName, downloadCsv, toCsv } from "@/lib/csv"
import { formatDate, formatDateTime, fromDateInputValue, toDateInputValue } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

type Filters = { accountId: string; start: string; end: string }

const DEFAULT_DAYS = 90

/**
 * Personal account statements over any period, computed with the shared
 * ledger rules: postings before the period roll into the opening balance,
 * only approved postings count, and reversals appear as separate debits.
 */
export function AccountStatementsPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const { run } = useBankingAction()
  const [params] = useSearchParams()
  const index = getIndex(data)
  const requested = params.get("account")
  const defaults = (): Filters => ({
    accountId: requested && index.accountsById.has(requested) ? requested : (data.accounts[0]?.id ?? ""),
    start: toDateInputValue(now - DEFAULT_DAYS * DAY_MS),
    end: toDateInputValue(now),
  })
  const [filters, setFilters] = useState<Filters>(defaults)
  // Arriving from an account's "Generate statement" action shows that account's statement straight away.
  const [generated, setGenerated] = useState<{ filters: Filters; at: number } | null>(() => (requested && index.accountsById.has(requested) ? { filters: defaults(), at: now } : null))
  const [error, setError] = useState<string | null>(null)
  const customerName = data.users.find((u) => u.id === userId)?.displayName ?? data.customers[0]?.fullName ?? "Customer"

  function generate(event: FormEvent) {
    event.preventDefault()
    const start = fromDateInputValue(filters.start)
    const end = fromDateInputValue(filters.end)
    if (!index.accountsById.has(filters.accountId)) return setError("Select one of your accounts.")
    if (Number.isNaN(start) || Number.isNaN(end)) return setError("Choose both a start date and an end date.")
    if (start > end) return setError("The start date must be on or before the end date.")
    setError(null)
    setGenerated({ filters, at: Date.now() })
  }

  function reset() {
    setFilters(defaults())
    setGenerated(null)
    setError(null)
  }

  // Built only from the customer's own scoped records; the selected account must be one of theirs.
  const account = generated ? index.accountsById.get(generated.filters.accountId) : undefined
  const doc: StatementProps | null =
    generated && account
      ? (() => {
          const periodStart = fromDateInputValue(generated.filters.start)
          const periodEnd = fromDateInputValue(generated.filters.end)
          return {
            institution: data.settings.institutionDisplayName,
            customerName,
            account,
            periodStart,
            periodEnd,
            generatedAt: generated.at,
            statement: accountStatement(data, account.id, periodStart, periodEnd + DAY_MS),
          }
        })()
      : null

  function exportCsv() {
    if (!doc) return
    const { statement } = doc
    const masked = maskAccountNumber(doc.account.accountNumber)
    const csv = toCsv(
      ["Posted", "Transaction date", "Reference", "Description", "Credit (GHS)", "Debit (GHS)", "Balance (GHS)"],
      [
        [formatDate(doc.periodStart), "", "", `Opening balance · ${masked} · ${doc.customerName}`, "", "", pesewasToDecimal(statement.opening)],
        ...statement.lines.map((l) => [formatDateTime(l.postedAt), formatDateTime(transactionDate(l.tx)), l.tx.id, statementDescription(l.tx), l.credit ? pesewasToDecimal(l.credit) : "", l.debit ? pesewasToDecimal(l.debit) : "", pesewasToDecimal(l.balance)]),
        [formatDate(doc.periodEnd), "", "", "Closing balance", pesewasToDecimal(statement.credits), pesewasToDecimal(statement.debits), pesewasToDecimal(statement.closing)],
        ["", "", "", "Academic demonstration record - not an official bank statement", "", "", ""],
      ]
    )
    downloadCsv(csvFileName(`statement-${masked.replace(/[^0-9a-z]+/gi, "").toLowerCase()}`), csv)
    void run((s) => s.recordExport("account", `Exported own account statement CSV for ${masked}`, statement.lines.length), "Statement exported", { toastError: false })
  }

  return (
    <>
      <PageHeader title="Account Statements" description="Generate a statement for one of your accounts over any period. Only independently approved postings are included." />

      {data.accounts.length === 0 ? (
        <Empty className="rounded-xl border border-dashed border-border py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No accounts</EmptyTitle>
            <EmptyDescription>Statements are available once an account is linked to your profile.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <SectionCard title="Statement options" icon={FileText}>
            <form onSubmit={generate} noValidate className="flex flex-col gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <SelectFilter
                  label="Account"
                  value={filters.accountId}
                  onChange={(accountId) => setFilters((f) => ({ ...f, accountId }))}
                  options={data.accounts.map((a) => ({ value: a.id, label: `${maskAccountNumber(a.accountNumber)} · ${ACCOUNT_TYPE[a.type]}` }))}
                  allLabel="Select an account"
                />
                <DateFilter label="Start date" value={filters.start} onChange={(start) => setFilters((f) => ({ ...f, start }))} />
                <DateFilter label="End date" value={filters.end} onChange={(end) => setFilters((f) => ({ ...f, end }))} />
                <Button type="submit">
                  <FileText aria-hidden="true" /> Generate statement
                </Button>
                <Button type="button" variant="ghost" onClick={reset}>
                  <RotateCcw aria-hidden="true" /> Reset
                </Button>
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </form>
          </SectionCard>

          {doc ? (
            <section aria-label="Statement preview" className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={exportCsv}>
                  <Download aria-hidden="true" /> Export CSV
                </Button>
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer aria-hidden="true" /> Print statement
                </Button>
              </div>
              <StatementDocument {...doc} />
              <StatementPrintCopy {...doc} />
            </section>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">Choose an account and period, then select Generate statement to preview it.</p>
          )}
        </>
      )}
    </>
  )
}
