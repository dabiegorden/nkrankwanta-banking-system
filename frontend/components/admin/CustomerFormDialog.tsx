import { useState } from "react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { SERVICE_AREAS } from "@/lib/banking-labels"
import { activeCollectors, collectorName } from "@/lib/banking-selectors"
import { useBankingData } from "@/src/stores/bankingStore"
import type { Customer, CustomerInput, KycChecklist } from "@/src/types/banking.types"

const KYC_ITEMS: { key: keyof KycChecklist; label: string }[] = [
  { key: "idDocumentRecorded", label: "Identity document reference recorded" },
  { key: "addressConfirmed", label: "Residential address confirmed" },
  { key: "photoOnFile", label: "Customer photo on file" },
  { key: "nextOfKinRecorded", label: "Next of kin recorded" },
]

/** Registers or edits a customer. KYC is an illustrative checklist only. */
export function CustomerFormDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; customer?: Customer; onSaved?: (customer: Customer) => void }) {
  return props.open ? <CustomerForm {...props} /> : null
}

function CustomerForm({ onOpenChange, customer, onSaved }: { onOpenChange: (open: boolean) => void; customer?: Customer; onSaved?: (customer: Customer) => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [form, setForm] = useState<CustomerInput>({
    fullName: customer?.fullName ?? "",
    phone: customer?.phone ?? "",
    email: customer?.email ?? "",
    area: customer?.area ?? "",
    address: customer?.address ?? "",
    occupation: customer?.occupation ?? "",
    assignedCollectorId: customer?.assignedCollectorId ?? "",
    idDocumentReference: customer?.idDocumentReference ?? "",
    kyc: customer?.kyc ?? { idDocumentRecorded: false, addressConfirmed: false, photoOnFile: false, nextOfKinRecorded: false },
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const set = <K extends keyof CustomerInput>(key: K, value: CustomerInput[K]) => setForm((f) => ({ ...f, [key]: value }))
  const collectors = activeCollectors(data)
  // Collectors serving the chosen area are offered first.
  const sortedCollectors = [...collectors].sort((a, b) => Number(b.area === form.area) - Number(a.area === form.area))

  async function submit() {
    const result = customer
      ? await run((s) => s.updateCustomer(customer.id, form), `${form.fullName} updated`, { toastError: false })
      : await run((s) => s.createCustomer(form), { title: "Customer registered", description: "Open an account from the customer profile." }, { toastError: false })
    if (result.ok) {
      // Close first so a follow-up navigation (opening the saved record) is the last one applied.
      onOpenChange(false)
      onSaved?.(result.data)
    } else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  const complete = Object.values(form.kyc).every(Boolean)

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={customer ? `Edit ${customer.fullName}` : "Register customer"}
      description="Use fictional details only. Fields marked * are required."
      submitLabel={customer ? "Save changes" : "Register customer"}
      pending={pending}
      error={formError}
      onSubmit={submit}
      size="lg"
    >
      <FormGrid>
        <TextField label="Full name" required value={form.fullName} onChange={(e) => set("fullName", e.target.value)} error={errors.fullName} autoComplete="off" />
        <TextField label="Phone" required type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} error={errors.phone} placeholder="+233 24 000 0000" autoComplete="off" />
        <TextField label="Email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} error={errors.email} description="Optional. Use an example.com address." autoComplete="off" />
        <TextField label="Occupation" required value={form.occupation} onChange={(e) => set("occupation", e.target.value)} error={errors.occupation} />
        <SelectField label="Residential area" required value={form.area} onChange={(e) => set("area", e.target.value)} options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))} placeholder="Select an area" error={errors.area} />
        <SelectField
          label="Assigned collector"
          required
          value={form.assignedCollectorId}
          onChange={(e) => set("assignedCollectorId", e.target.value)}
          options={sortedCollectors.map((c) => ({ value: c.id, label: `${collectorName(data, c.id)} · ${c.area}` }))}
          placeholder="Select an active collector"
          error={errors.assignedCollectorId}
        />
        <TextField label="Address" required value={form.address} onChange={(e) => set("address", e.target.value)} error={errors.address} className="sm:col-span-2" />
      </FormGrid>
      <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-semibold">KYC checklist (illustrative)</legend>
        {KYC_ITEMS.map((item) => (
          <CheckboxField key={item.key} label={item.label} checked={form.kyc[item.key]} onCheckedChange={(checked) => set("kyc", { ...form.kyc, [item.key]: checked })} />
        ))}
        {form.kyc.idDocumentRecorded && (
          <TextField
            label="Document reference (fictional)"
            required
            value={form.idDocumentReference}
            onChange={(e) => set("idDocumentReference", e.target.value)}
            error={errors.idDocumentReference}
            placeholder="DEMO-ID-000000"
            description="A reference label only. No identity document is stored or verified."
          />
        )}
        <p className="text-xs text-muted-foreground">
          {complete ? "All items recorded: the customer will be Active." : "Incomplete checklist: the customer will be marked KYC pending and cannot take loans."}
        </p>
      </fieldset>
      <DemoNotice title="No real identity verification">This checklist only records that steps were noted. It does not verify identity against any national system.</DemoNotice>
    </FormDialog>
  )
}
