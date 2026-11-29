import { parseCedisToPesewas } from "@/lib/banking-rules"
import { fromDateTimeInputValue, toDateTimeInputValue } from "@/lib/format"
import type { CollectionInput, CollectionMethod, CollectorTransactionType } from "@/src/types/banking.types"

/** What the collector types into a collection form, before it becomes a typed service input. */
export type CollectionDraft = {
  type: CollectorTransactionType | ""
  accountId: string
  loanId: string
  amount: string
  collectedAt: string
  method: CollectionMethod
  notes: string
}

export function emptyDraft(now: number, type: CollectorTransactionType | "" = ""): CollectionDraft {
  return { type, accountId: "", loanId: "", amount: "", collectedAt: toDateTimeInputValue(now), method: "cash", notes: "" }
}

/**
 * Converts a draft to a service input. The amount is parsed from text into
 * whole pesewas with string arithmetic only; an unreadable amount is reported
 * here, before any shared rule runs.
 */
export function draftToInput(
  draft: CollectionDraft,
  base: { clientSubmissionId: string; customerId: string; assignmentId: string | null }
): { input: CollectionInput | null; amountError: string | null } {
  const text = draft.amount.trim()
  const amount = parseCedisToPesewas(text)
  const amountError = !text
    ? "Enter the amount collected."
    : amount === null
      ? /^-|^0*(\.0*)?$/.test(text.replace(/,/g, ""))
        ? "Enter an amount greater than GHS 0.00."
        : "Enter a valid cedi amount with up to two decimal places, e.g. 150 or 150.50."
      : null
  if (!draft.type) return { input: null, amountError }
  return {
    amountError,
    input: {
      clientSubmissionId: base.clientSubmissionId,
      customerId: base.customerId,
      assignmentId: base.assignmentId,
      type: draft.type,
      accountId: draft.accountId,
      loanId: draft.type === "loan_repayment" ? draft.loanId || null : null,
      amount: amount ?? 0,
      collectedAt: fromDateTimeInputValue(draft.collectedAt),
      method: draft.method,
      notes: draft.notes,
    },
  }
}
