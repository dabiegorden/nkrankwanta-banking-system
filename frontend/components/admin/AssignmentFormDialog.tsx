import { useState } from "react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { ASSIGNMENT_PRIORITY, ASSIGNMENT_PURPOSE, optionsOf } from "@/lib/banking-labels"
import { parseCedisToPesewas, pesewasToDecimal } from "@/lib/banking-rules"
import { activeCollectors, collectorName } from "@/lib/banking-selectors"
import { fromDateInputValue, toDateInputValue } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"
import type { AssignmentPriority, AssignmentPurpose, FieldAssignment } from "@/src/types/banking.types"

/** Creates or edits a field visit. Only active collectors and non-suspended customers are offered. */
export function AssignmentFormDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  assignment?: FieldAssignment
  presetCollectorId?: string
  presetCustomerId?: string
  onSaved?: (assignment: FieldAssignment) => void
}) {
  return props.open ? <AssignmentForm {...props} /> : null
}

function AssignmentForm({
  onOpenChange,
  assignment,
  presetCollectorId,
  presetCustomerId,
  onSaved,
}: {
  onOpenChange: (open: boolean) => void
  assignment?: FieldAssignment
  presetCollectorId?: string
  presetCustomerId?: string
  onSaved?: (assignment: FieldAssignment) => void
}) {
  const data = useBankingData()
  const now = useNow()
  const { pending, run } = useBankingAction()
  const presetCustomer = data.customers.find((c) => c.id === presetCustomerId)
  const [collectorId, setCollectorId] = useState(assignment?.collectorId ?? presetCollectorId ?? presetCustomer?.assignedCollectorId ?? "")
  const [customerId, setCustomerId] = useState(assignment?.customerId ?? presetCustomerId ?? "")
  const [purpose, setPurpose] = useState<AssignmentPurpose>(assignment?.purpose ?? "deposit_collection")
  const [amount, setAmount] = useState(assignment ? pesewasToDecimal(assignment.expectedAmount) : "")
  const [date, setDate] = useState(toDateInputValue(assignment?.scheduledFor ?? now))
  const [priority, setPriority] = useState<AssignmentPriority>(assignment?.priority ?? "normal")
  const [instructions, setInstructions] = useState(assignment?.instructions ?? "")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const collectors = activeCollectors(data)
  const eligibleCustomers = data.customers.filter((c) => c.status !== "suspended")
  const ownCustomers = eligibleCustomers.filter((c) => c.assignedCollectorId === collectorId)
  const otherCustomers = eligibleCustomers.filter((c) => c.assignedCollectorId !== collectorId)
  const customerOptions = [...ownCustomers, ...otherCustomers].map((c) => ({
    value: c.id,
    label: `${c.fullName} · ${c.id} · ${c.area}${c.assignedCollectorId === collectorId ? " (assigned customer)" : ""}`,
  }))

  async function submit() {
    const local: Record<string, string> = {}
    const needsAmount = purpose === "deposit_collection" || purpose === "loan_repayment"
    const expected = amount.trim() === "" ? 0 : parseCedisToPesewas(amount)
    if (expected === null) local.expectedAmount = "Enter an amount like 150 or 150.50."
    else if (needsAmount && expected === 0) local.expectedAmount = "Collections need an expected amount."
    const scheduledFor = fromDateInputValue(date)
    if (Number.isNaN(scheduledFor)) local.scheduledFor = "Choose a date."
    if (Object.keys(local).length) {
      setErrors(local)
      setFormError("Check the highlighted fields.")
      return
    }
    // Schedule for 09:00 on the chosen day.
    const input = { collectorId, customerId, purpose, expectedAmount: expected ?? 0, scheduledFor: scheduledFor + 9 * 3_600_000, priority, instructions }
    const result = assignment
      ? await run((s) => s.updateAssignment(assignment.id, input), `${assignment.id} updated`, { toastError: false })
      : await run((s) => s.createAssignment(input), { title: "Field visit assigned", description: `${collectorName(data, collectorId)} will see it in the Collector portal.` }, { toastError: false })
    if (result.ok) {
      // Close first so a follow-up navigation (opening the saved record) is the last one applied.
      onOpenChange(false)
      onSaved?.(result.data)
    } else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  const customer = data.customers.find((c) => c.id === customerId)
  const crossAssigned = customer && collectorId && customer.assignedCollectorId !== collectorId

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={assignment ? `Edit ${assignment.id}` : "Assign field visit"}
      description={assignment ? "Only visits that have not started can be edited. Use Reassign to change the collector." : "Schedule a visit for an active collector."}
      submitLabel={assignment ? "Save changes" : "Create assignment"}
      pending={pending}
      error={formError}
      onSubmit={submit}
      size="lg"
    >
      <FormGrid>
        <SelectField
          label="Collector"
          required
          value={collectorId}
          onChange={(e) => setCollectorId(e.target.value)}
          disabled={!!assignment}
          placeholder="Select an active collector"
          options={collectors.map((c) => ({ value: c.id, label: `${collectorName(data, c.id)} · ${c.area}` }))}
          error={errors.collectorId}
          description="Suspended collectors cannot receive assignments."
        />
        <SelectField
          label="Customer"
          required
          value={customerId}
          onChange={(e) => setCustomerId(e.target.value)}
          placeholder="Select a customer"
          options={customerOptions}
          error={errors.customerId}
          description={crossAssigned ? "Note: this customer is normally served by another collector." : customer ? `Area: ${customer.area}` : undefined}
        />
        <SelectField label="Visit purpose" required value={purpose} onChange={(e) => setPurpose(e.target.value as AssignmentPurpose)} options={optionsOf(ASSIGNMENT_PURPOSE)} error={errors.purpose} />
        <TextField
          label="Expected amount (GHS)"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.00"
          error={errors.expectedAmount}
          description="Planning figure only; it is not a transaction."
        />
        <TextField label="Scheduled date" required type="date" value={date} min={toDateInputValue(now)} onChange={(e) => setDate(e.target.value)} error={errors.scheduledFor} className="[&_input]:[color-scheme:dark]" />
        <SelectField label="Priority" required value={priority} onChange={(e) => setPriority(e.target.value as AssignmentPriority)} options={optionsOf(ASSIGNMENT_PRIORITY)} error={errors.priority} />
      </FormGrid>
      <TextareaField label="Instructions" value={instructions} maxLength={500} onChange={(e) => setInstructions(e.target.value)} error={errors.instructions} description="Visible to the collector. Do not include sensitive personal data." />
    </FormDialog>
  )
}
