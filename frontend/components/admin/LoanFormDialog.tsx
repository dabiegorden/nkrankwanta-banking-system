import { useState } from "react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { ACCOUNT_TYPE } from "@/lib/banking-labels"
import { loanTotalInterest, maskAccountNumber, monthlyInstalment, parseCedisToPesewas, pesewasToDecimal } from "@/lib/banking-rules"
import { formatGhs } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Loan } from "@/src/types/banking.types"

/** Records a loan application or edits a draft. Approval and disbursement happen in the officer workflow. */
export function LoanFormDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; loan?: Loan; onSaved?: (loan: Loan) => void }) {
  return props.open ? <LoanForm {...props} /> : null
}

function LoanForm({ onOpenChange, loan, onSaved }: { onOpenChange: (open: boolean) => void; loan?: Loan; onSaved?: (loan: Loan) => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [customerId, setCustomerId] = useState(loan?.customerId ?? "")
  const [accountId, setAccountId] = useState(loan?.accountId ?? "")
  const [purpose, setPurpose] = useState(loan?.purpose ?? "")
  const [principal, setPrincipal] = useState(loan ? pesewasToDecimal(loan.principal) : "")
  const [rate, setRate] = useState(loan ? pesewasToDecimal(loan.annualRateBps) : "24")
  const [term, setTerm] = useState(String(loan?.termMonths ?? 6))
  const [submitNow, setSubmitNow] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const customers = data.customers.filter((c) => c.status === "active")
  const accounts = data.accounts.filter((a) => a.customerId === customerId && a.status === "active")
  const principalP = parseCedisToPesewas(principal)
  const rateBps = parseCedisToPesewas(rate)
  const termN = Number(term)
  const preview =
    principalP && rateBps && Number.isInteger(termN) && termN >= 1 && termN <= 36
      ? { interest: loanTotalInterest({ principal: principalP, annualRateBps: rateBps, termMonths: termN }), instalment: monthlyInstalment({ principal: principalP, annualRateBps: rateBps, termMonths: termN }) }
      : null

  async function submit() {
    const local: Record<string, string> = {}
    if (principalP === null) local.principal = "Enter an amount like 5000 or 5000.00."
    if (rateBps === null) local.annualRateBps = "Enter a rate like 24 or 27.5."
    if (!Number.isInteger(termN)) local.termMonths = "Enter a whole number of months."
    if (Object.keys(local).length) {
      setErrors(local)
      setFormError("Check the highlighted fields.")
      return
    }
    const input = { customerId, accountId, purpose, principal: principalP!, annualRateBps: rateBps!, termMonths: termN, submit: submitNow }
    const message = submitNow ? "Loan application submitted for independent review" : "Draft loan application saved"
    const result = loan ? await run((s) => s.updateDraftLoan(loan.id, input), message, { toastError: false }) : await run((s) => s.createLoan(input), message, { toastError: false })
    if (result.ok) {
      // Close first so a follow-up navigation (opening the saved record) is the last one applied.
      onOpenChange(false)
      onSaved?.(result.data)
    } else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={loan ? `Edit draft ${loan.id}` : "Record loan application"}
      description="Simplified demo terms. No real lending decision is made and no funds move."
      submitLabel={submitNow ? "Submit for review" : "Save draft"}
      pending={pending}
      error={formError}
      onSubmit={submit}
      size="lg"
    >
      <FormGrid>
        <SelectField
          label="Customer"
          required
          value={customerId}
          onChange={(e) => {
            setCustomerId(e.target.value)
            setAccountId("")
          }}
          placeholder="Select an active customer"
          options={customers.map((c) => ({ value: c.id, label: `${c.fullName} · ${c.id}` }))}
          error={errors.customerId}
          description="Only active customers with a complete KYC checklist."
        />
        <SelectField
          label="Repayment account"
          required
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          placeholder={customerId ? (accounts.length ? "Select an account" : "No active accounts") : "Select a customer first"}
          options={accounts.map((a) => ({ value: a.id, label: `${ACCOUNT_TYPE[a.type]} ${maskAccountNumber(a.accountNumber)}` }))}
          error={errors.accountId}
        />
        <TextField label="Purpose" required value={purpose} onChange={(e) => setPurpose(e.target.value)} error={errors.purpose} className="sm:col-span-2" maxLength={80} />
        <TextField label="Principal (GHS)" required inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value)} error={errors.principal} placeholder="5000.00" description="GHS 100.00 – 100,000.00" />
        <TextField label="Flat annual rate (%)" required inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} error={errors.annualRateBps} description="Demo assumption, not a bank rate." />
        <TextField label="Term (months)" required type="number" min={1} max={36} value={term} onChange={(e) => setTerm(e.target.value)} error={errors.termMonths} />
        <div className="flex flex-col justify-center rounded-lg border border-border bg-surface px-3 py-2 text-sm" aria-live="polite">
          {preview ? (
            <>
              <span className="text-muted-foreground">Estimated flat interest</span>
              <span className="font-semibold tabular-nums">{formatGhs(preview.interest)}</span>
              <span className="mt-1 text-muted-foreground">Monthly instalment ≈ {formatGhs(preview.instalment)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Enter principal, rate and term to preview.</span>
          )}
        </div>
      </FormGrid>
      <CheckboxField
        label="Submit for independent review now"
        description="Unticked saves an editable draft. Submitted applications can no longer be edited and must be reviewed by a bank officer."
        checked={submitNow}
        onCheckedChange={setSubmitNow}
      />
    </FormDialog>
  )
}
