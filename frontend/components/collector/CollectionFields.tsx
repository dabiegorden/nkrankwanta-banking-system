import type { CollectionDraft } from "@/components/collector/collection-draft"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { ACCOUNT_TYPE, COLLECTION_METHOD, LOAN_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { DISBURSED_STATUSES, maskAccountNumber, monthlyInstalment } from "@/lib/banking-rules"
import { getIndex } from "@/lib/banking-selectors"
import { COLLECTION_METHODS } from "@/lib/banking-workflow"
import { formatGhs, toDateTimeInputValue } from "@/lib/format"
import type { BankingDataset, CollectorTransactionType } from "@/src/types/banking.types"

/**
 * The money details of a field collection: type, loan, account, amount,
 * time, method and notes. Shared by New Collection and corrected
 * resubmissions so both apply the same inputs and hints.
 */
export function CollectionFields({
  data,
  customerId,
  draft,
  onChange,
  errors,
  allowedTypes,
  lockType = false,
  lockLoan = false,
  now,
}: {
  data: BankingDataset
  customerId: string
  draft: CollectionDraft
  onChange: (patch: Partial<CollectionDraft>) => void
  errors: Record<string, string>
  allowedTypes: readonly CollectorTransactionType[]
  lockType?: boolean
  lockLoan?: boolean
  now: number
}) {
  const index = getIndex(data)
  const accounts = index.accountsByCustomer.get(customerId) ?? []
  const loans = (index.loansByCustomer.get(customerId) ?? []).filter((l) => DISBURSED_STATUSES.includes(l.status) && l.status !== "completed")
  const loan = draft.loanId ? index.loansById.get(draft.loanId) : undefined
  const repayment = draft.type === "loan_repayment"

  return (
    <div className="flex flex-col gap-4">
      <FormGrid>
        <SelectField
          label="Collection type"
          required
          value={draft.type}
          disabled={lockType}
          onChange={(e) => onChange({ type: e.target.value as CollectorTransactionType, loanId: "", ...(e.target.value === "loan_repayment" ? { accountId: "" } : {}) })}
          placeholder="Select a type"
          options={allowedTypes.map((t) => ({ value: t, label: t === "deposit" ? "Deposit collection" : t === "loan_repayment" ? "Loan repayment collection" : TRANSACTION_TYPE[t] }))}
          error={errors.type}
          description={allowedTypes.length < 3 ? "Limited to what this visit is for." : "Withdrawals, adjustments and disbursements cannot be recorded in the field."}
        />
        {repayment && (
          <SelectField
            label="Loan being repaid"
            required
            value={draft.loanId}
            disabled={lockLoan}
            onChange={(e) => {
              const next = index.loansById.get(e.target.value)
              onChange({ loanId: e.target.value, accountId: next?.accountId ?? "" })
            }}
            placeholder={loans.length ? "Select a loan" : "No disbursed loans"}
            options={loans.map((l) => ({ value: l.id, label: `${l.id} · ${LOAN_STATUS[l.status].label} · ${l.purpose}` }))}
            error={errors.loanId}
            description={loan ? `Demo monthly instalment ${formatGhs(monthlyInstalment(loan))}. The amount still owed is checked when you submit.` : undefined}
          />
        )}
        <SelectField
          label={repayment ? "Repayment account" : "Account"}
          required
          value={draft.accountId}
          disabled={repayment}
          onChange={(e) => onChange({ accountId: e.target.value })}
          placeholder={repayment ? "Set by the selected loan" : "Select an account"}
          options={accounts.map((a) => ({ value: a.id, label: `${maskAccountNumber(a.accountNumber)} · ${ACCOUNT_TYPE[a.type]}${a.status !== "active" ? ` · ${a.status}` : ""}`, disabled: a.status !== "active" }))}
          error={errors.accountId}
          description={repayment ? "Repayments settle the loan; they do not change the account balance." : "Only active accounts accept field collections."}
        />
        <TextField
          label="Amount (GHS)"
          required
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          placeholder="0.00"
          value={draft.amount}
          onChange={(e) => onChange({ amount: e.target.value })}
          error={errors.amount}
          description="Cedis with up to two decimal places. Stored exactly in pesewas."
        />
        <TextField
          label="Collected at"
          required
          type="datetime-local"
          max={toDateTimeInputValue(now)}
          value={draft.collectedAt}
          onChange={(e) => onChange({ collectedAt: e.target.value })}
          error={errors.collectedAt}
          className="[&_input]:[color-scheme:dark]"
        />
        <SelectField
          label="Collection method"
          required
          value={draft.method}
          onChange={(e) => onChange({ method: e.target.value as CollectionDraft["method"] })}
          options={COLLECTION_METHODS.map((m) => ({ value: m, label: COLLECTION_METHOD[m] }))}
          error={errors.method}
          description="Recorded for reference. No payment is processed."
        />
      </FormGrid>
      <TextareaField label="Notes (optional)" value={draft.notes} maxLength={500} onChange={(e) => onChange({ notes: e.target.value })} error={errors.notes} description="Fictional demonstration notes only. Do not enter real personal information." />
    </div>
  )
}
