import { useState } from "react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { SelectField, TextField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { ACCOUNT_TYPE, optionsOf } from "@/lib/banking-labels"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AccountType, BankAccount } from "@/src/types/banking.types"

const NICKNAMES: Record<AccountType, string> = { savings: "Savings", current: "Business current", susu: "Daily susu" }

/**
 * Opens a new account (balance always starts at GHS 0.00) or renames an
 * existing one. Balances can only change through verified transactions.
 */
export function AccountFormDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  account?: BankAccount
  presetCustomerId?: string
  onSaved?: (account: BankAccount) => void
}) {
  return props.open ? <AccountForm {...props} /> : null
}

function AccountForm({
  onOpenChange,
  account,
  presetCustomerId,
  onSaved,
}: {
  onOpenChange: (open: boolean) => void
  account?: BankAccount
  presetCustomerId?: string
  onSaved?: (account: BankAccount) => void
}) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [customerId, setCustomerId] = useState(account?.customerId ?? presetCustomerId ?? "")
  const [type, setType] = useState<AccountType>(account?.type ?? "susu")
  const [nickname, setNickname] = useState(account?.nickname ?? NICKNAMES.susu)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  async function submit() {
    const result = account
      ? await run((s) => s.updateAccountNickname(account.id, nickname), "Account details updated", { toastError: false })
      : await run((s) => s.createAccount({ customerId, type, nickname }), { title: "Account opened", description: "Opening balance GHS 0.00. Funds arrive through verified transactions." }, { toastError: false })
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
      title={account ? `Edit ${account.accountNumber}` : "Open customer account"}
      description={account ? "Only non-financial details can be edited. Balances change only through verified transactions." : "New accounts start at GHS 0.00. Balances are never typed in."}
      submitLabel={account ? "Save changes" : "Open account"}
      pending={pending}
      error={formError}
      onSubmit={submit}
    >
      <SelectField
        label="Customer"
        required
        value={customerId}
        disabled={!!account || !!presetCustomerId}
        onChange={(e) => setCustomerId(e.target.value)}
        placeholder="Select a customer"
        options={data.customers.filter((c) => c.status !== "suspended" || c.id === customerId).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.id}` }))}
        error={errors.customerId}
      />
      <SelectField
        label="Account type"
        required
        value={type}
        disabled={!!account}
        onChange={(e) => {
          const next = e.target.value as AccountType
          if (nickname === NICKNAMES[type]) setNickname(NICKNAMES[next])
          setType(next)
        }}
        options={optionsOf(ACCOUNT_TYPE)}
        error={errors.type}
      />
      <TextField label="Account name" required value={nickname} onChange={(e) => setNickname(e.target.value)} error={errors.nickname} maxLength={40} />
    </FormDialog>
  )
}
