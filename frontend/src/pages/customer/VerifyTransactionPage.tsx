import { useId, useState, type FormEvent } from "react"
import { CircleCheck, CircleX, Clock3, ExternalLink, History, Printer, ReceiptText, SearchX, ShieldCheck, Undo2 } from "lucide-react"
import { Link } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { maskedAccount, STATUS_MEANING, transactionDate } from "@/components/customer/customer-portal"
import { DetailList } from "@/components/dashboard/DetailList"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ReceiptPrintCopy } from "@/components/dashboard/ReceiptDocument"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { getIndex } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"
import type { TransactionStatus } from "@/src/types/banking.types"

const REFERENCE_PATTERN = /^DEMO-TXN-\d{6}$/

const STATUS_ICON: Record<TransactionStatus, typeof CircleCheck> = {
  pending_verification: Clock3,
  approved: CircleCheck,
  rejected: CircleX,
  reversed: Undo2,
}

type Outcome = { kind: "found"; id: string } | { kind: "not_found"; reference: string } | null

/**
 * Lets a customer confirm the recorded status of one of their own transaction
 * references. It only reads the customer's own records (the only ones loaded),
 * never changes any status, and answers every unknown reference with the same
 * message so it cannot reveal whether another customer's transaction exists.
 */
export function VerifyTransactionPage() {
  const data = useBankingData()
  const inputId = useId()
  const errorId = useId()
  const [reference, setReference] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome>(null)
  const index = getIndex(data)
  const recent = data.transactions.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)

  function verify(value: string) {
    const normalized = value.trim().toUpperCase()
    setReference(normalized)
    if (!normalized) {
      setError("Enter a transaction reference.")
      setOutcome(null)
      return
    }
    if (!REFERENCE_PATTERN.test(normalized)) {
      setError("Enter the full reference as printed, for example DEMO-TXN-000123.")
      setOutcome(null)
      return
    }
    setError(null)
    setOutcome(index.txById.has(normalized) ? { kind: "found", id: normalized } : { kind: "not_found", reference: normalized })
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    verify(reference)
  }

  return (
    <>
      <PageHeader title="Verify Transaction" description="Check the recorded status and authenticity of one of your own transaction references, for example from a collector's acknowledgment slip or a receipt." />
      <DemoNotice title="Checking is not approving">
        Verifying a reference only shows what is recorded. It never approves, rejects or changes a transaction; only an independent bank officer can approve one.
      </DemoNotice>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard title="Enter a reference" icon={ShieldCheck}>
            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <label htmlFor={inputId} className="text-sm font-medium">
                  Transaction reference
                </label>
                <Input
                  id={inputId}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="DEMO-TXN-000123"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="h-10 font-mono uppercase"
                />
                {error && (
                  <p id={errorId} role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
              </div>
              <Button type="submit" size="lg" className="sm:mt-7">
                <ShieldCheck aria-hidden="true" /> Verify Transaction
              </Button>
            </form>
          </SectionCard>

          <div aria-live="polite">
            {outcome?.kind === "found" && <VerificationResult id={outcome.id} />}
            {outcome?.kind === "not_found" && (
              <Alert>
                <SearchX aria-hidden="true" />
                <AlertTitle>No matching transaction in your records</AlertTitle>
                <AlertDescription>
                  We could not find {outcome.reference} among your own transactions. Check the reference and try again. For your privacy, references that do not belong to you cannot be looked up. If you believe this is an error, contact the bank.
                </AlertDescription>
              </Alert>
            )}
          </div>
        </div>

        <SectionCard title="Your recent references" icon={History} description="Select one to verify it">
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">You have no transactions yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {recent.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => verify(t.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-left outline-none hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="min-w-0">
                      <span className="block font-mono text-xs font-medium text-primary">{t.id}</span>
                      <span className="block text-xs text-muted-foreground">
                        {TRANSACTION_TYPE[t.type]} · <span className="whitespace-nowrap tabular-nums">{formatGhs(t.amount)}</span>
                      </span>
                    </span>
                    <StatusBadge status={t.status === "pending_verification" ? { label: "Pending", tone: "info" } : TRANSACTION_STATUS[t.status]} className="h-5 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  )
}

function VerificationResult({ id }: { id: string }) {
  const data = useBankingData()
  const index = getIndex(data)
  const tx = index.txById.get(id)
  if (!tx) return null
  const receipt = index.receiptByTx.get(tx.id)
  const Icon = STATUS_ICON[tx.status]
  const tone = TRANSACTION_STATUS[tx.status].tone

  return (
    <section aria-labelledby="verification-result" className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-full ring-1",
            tone === "success" ? "bg-success/12 text-success ring-success/25" : tone === "danger" ? "bg-destructive/12 text-destructive ring-destructive/25" : tone === "info" ? "bg-info/12 text-info ring-info/25" : "bg-elevated text-muted-foreground ring-border"
          )}
        >
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="verification-result" className="text-base font-bold">
            Reference found in your records
          </h2>
          <p className="font-mono text-sm text-primary">{tx.id}</p>
        </div>
        <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
      </div>
      <p className="rounded-lg border border-border bg-surface px-3 py-2 text-sm">{STATUS_MEANING[tx.status]}</p>
      <DetailList
        items={[
          { label: "Transaction type", value: TRANSACTION_TYPE[tx.type] },
          { label: "Amount", value: <span className="font-semibold">{`${tx.direction === "debit" ? "−" : ""}${formatGhs(tx.amount)}`}</span> },
          { label: tx.collectedAt ? "Collection date" : "Transaction date", value: formatDateTime(transactionDate(tx)) },
          { label: "Account", value: maskedAccount(data, tx.accountId) },
          { label: "Current status", value: TRANSACTION_STATUS[tx.status].label },
          { label: tx.status === "rejected" ? "Review date" : "Approval date", value: tx.reviewedAt ? formatDateTime(tx.reviewedAt) : "Not yet reviewed" },
          { label: "Receipt", value: receipt ? `${receipt.id}${tx.status === "reversed" ? " (kept; transaction later reversed)" : ""}` : tx.status === "pending_verification" ? "Issued only after approval" : "Not available for this entry" },
          ...(tx.reversedBy ? [{ label: "Reversed by", value: tx.reversedBy }] : []),
          ...(tx.correctionOf ? [{ label: "Corrects", value: tx.correctionOf }] : []),
        ]}
      />
      <div className="flex flex-wrap gap-2">
        {receipt && (
          <>
            <Link to={`/customer/receipts?view=${receipt.id}`} className={buttonVariants({ variant: "secondary" })}>
              <ReceiptText aria-hidden="true" /> View receipt
            </Link>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print receipt
            </Button>
            <ReceiptPrintCopy data={data} receipt={receipt} />
          </>
        )}
        <Link to={`/customer/transactions?view=${tx.id}`} className={buttonVariants({ variant: "ghost" })}>
          <ExternalLink aria-hidden="true" /> Full details
        </Link>
      </div>
    </section>
  )
}
