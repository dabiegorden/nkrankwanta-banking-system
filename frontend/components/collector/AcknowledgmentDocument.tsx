import { createPortal } from "react-dom"

import { BrandMark } from "@/components/BrandLogo"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import type { AcknowledgmentDetails, AcknowledgmentState } from "@/components/collector/acknowledgment"
import type { LabelTone } from "@/lib/banking-labels"
import { formatDateTime, formatGhs } from "@/lib/format"

const STATE: Record<AcknowledgmentState, LabelTone & { notice: string }> = {
  unsynchronized: {
    label: "Saved on this device (not sent)",
    tone: "warning",
    notice: "Saved on this device only. This record has not reached the bank and is not in the verification queue. It is not a receipt and confirms no payment.",
  },
  pending_verification: {
    label: "Pending verification",
    tone: "info",
    notice: "This collection has been submitted for independent verification. It has not yet been approved. This acknowledgment is not a receipt.",
  },
  approved: { label: "Approved", tone: "success", notice: "Independently approved. The official receipt is the record of payment; this acknowledgment is kept for history." },
  rejected: { label: "Rejected", tone: "danger", notice: "Rejected during independent verification. Nothing was posted to the customer's account." },
  reversed: { label: "Reversed", tone: "neutral", notice: "Approved and later reversed by a linked, separately approved reversal." },
}

/**
 * A submission acknowledgment: proof that a collection was recorded, never a
 * receipt. Approved receipts are issued only by independent verification.
 */
export function AcknowledgmentDocument({ details, institution, variant = "demo" }: { details: AcknowledgmentDetails; institution: string; variant?: "demo" | "live" }) {
  const state = STATE[details.state]
  const live = variant === "live"
  const banner = !live
    ? "Not a receipt — academic demonstration record"
    : details.state === "unsynchronized"
      ? "SAVED ON THIS DEVICE (NOT SENT) — NOT RECEIVED BY THE BANK"
      : details.state === "pending_verification"
        ? "PENDING INDEPENDENT VERIFICATION — NOT AN APPROVED FINANCIAL RECEIPT"
        : "Submission acknowledgment — not a financial receipt"
  const rows: [string, string][] = [
    ["Acknowledgment", details.reference],
    ["Transaction reference", details.transactionId ?? "Issued after synchronization"],
    ["Customer", details.customer],
    [details.loan ? "Loan · account" : "Account", details.loan ? `${details.loan} · ${details.account}` : details.account],
    ["Collection type", details.type],
    ["Method", details.method],
    ["Collected", formatDateTime(details.collectedAt)],
    ["Submitted", details.submittedAt ? formatDateTime(details.submittedAt) : "Not yet — queued on this device"],
    ["Collector", details.collector],
    ["Submission ID", details.submissionId],
  ]
  return (
    <article aria-label={`Acknowledgment ${details.reference}`} className="flex flex-col gap-4 rounded-xl border border-dashed border-border bg-surface p-5 print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <div>
            <p className="font-heading text-base font-bold">{institution}</p>
            <p className="text-xs text-muted-foreground">Collection submission acknowledgment</p>
          </div>
        </div>
        <StatusBadge status={state} />
      </header>
      <p className="rounded-md border border-dashed border-border px-3 py-2 text-center text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {banner}
      </p>
      <div className="text-center">
        <p className="text-xs text-muted-foreground">Amount recorded</p>
        <p className="font-heading text-3xl font-extrabold tabular-nums">{formatGhs(details.amount)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium break-all tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p role="note" className={details.state === "unsynchronized" ? "rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm" : "rounded-md border border-info/35 bg-info/10 px-3 py-2 text-sm"}>
        {state.notice}
      </p>
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
        {live
          ? "Academic prototype record. Only independently verified postings are credited to an account; balances are not shown on acknowledgments."
          : "Fictional data generated for an academic prototype. No real money, customer or bank record is represented."}
      </p>
    </article>
  )
}

/** Print-only copy. While it exists, printing shows only this acknowledgment. */
export function AcknowledgmentPrintCopy({ details, institution, variant }: { details: AcknowledgmentDetails; institution: string; variant?: "demo" | "live" }) {
  return createPortal(
    <div data-receipt-print="" className="mx-auto hidden max-w-md print:block">
      <AcknowledgmentDocument details={details} institution={institution} variant={variant} />
    </div>,
    document.body
  )
}
