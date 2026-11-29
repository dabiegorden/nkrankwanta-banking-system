import { useState } from "react"
import { Info } from "lucide-react"

import { DetailList, type DetailItem } from "@/components/dashboard/DetailList"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, SelectField, TextareaField } from "@/components/dashboard/FormFields"
import { ESCALATION_CATEGORY, optionsOf } from "@/lib/banking-labels"
import type { EscalationCategory } from "@/src/types/banking.types"

type BaseProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
}

/**
 * Approval confirmation: restates exactly what is being approved and its
 * effect. The note is optional and recorded with the decision.
 */
export function ApproveDialog({
  open,
  onOpenChange,
  title,
  description,
  summary,
  effect,
  confirmLabel,
  pendingLabel = "Approving…",
  noteLabel = "Reviewer note (optional)",
  onConfirm,
}: BaseProps & { summary: DetailItem[]; effect?: string; confirmLabel: string; pendingLabel?: string; noteLabel?: string; onConfirm: (note: string) => Promise<{ ok: boolean; message?: string }> }) {
  const [note, setNote] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function close(next: boolean) {
    if (!next) {
      setNote("")
      setError(null)
    }
    onOpenChange(next)
  }

  async function submit() {
    setPending(true)
    const result = await onConfirm(note.trim())
    setPending(false)
    if (result.ok) close(false)
    else setError(result.message ?? "The approval was not completed.")
  }

  return (
    <FormDialog open={open} onOpenChange={close} title={title} description={description} submitLabel={confirmLabel} pendingLabel={pendingLabel} pending={pending} error={error} onSubmit={submit}>
      <DetailList items={summary} />
      {effect && (
        <p className="flex gap-2 rounded-lg border border-info/30 bg-info/8 px-3 py-2.5 text-sm text-subtle-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
          {effect}
        </p>
      )}
      <TextareaField label={noteLabel} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} description="Recorded with the decision and in the audit trail." />
    </FormDialog>
  )
}

/** Rejection with a required reason; optionally asks the maker for a corrected, linked resubmission. */
export function RejectDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Reject",
  pendingLabel = "Rejecting…",
  destructive = true,
  reasonLabel = "Reason",
  correctionLabel,
  onConfirm,
}: BaseProps & { confirmLabel?: string; pendingLabel?: string; destructive?: boolean; reasonLabel?: string; correctionLabel?: string; onConfirm: (reason: string, requestCorrection: boolean) => Promise<{ ok: boolean; message?: string; field?: string }> }) {
  const [reason, setReason] = useState("")
  const [correction, setCorrection] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | undefined>()

  function close(next: boolean) {
    if (!next) {
      setReason("")
      setCorrection(false)
      setError(null)
      setFieldError(undefined)
    }
    onOpenChange(next)
  }

  async function submit() {
    if (reason.trim().length < 10) {
      setFieldError("Enter a meaningful reason of at least 10 characters.")
      return
    }
    setPending(true)
    const result = await onConfirm(reason.trim(), correction)
    setPending(false)
    if (result.ok) close(false)
    else if (result.field) setFieldError(result.field)
    else setError(result.message ?? "The rejection was not completed.")
  }

  return (
    <FormDialog open={open} onOpenChange={close} title={title} description={description} submitLabel={confirmLabel} pendingLabel={pendingLabel} pending={pending} error={error} onSubmit={submit} submitVariant={destructive ? "destructive" : "default"}>
      <TextareaField
        label={reasonLabel}
        required
        value={reason}
        maxLength={500}
        onChange={(e) => {
          setReason(e.target.value)
          if (fieldError) setFieldError(undefined)
        }}
        error={fieldError}
        description="Shown to the maker and kept in the audit trail. At least 10 characters."
      />
      {correctionLabel && <CheckboxField label={correctionLabel} description="The rejected record stays unchanged; a corrected entry must be submitted as a new, linked record." checked={correction} onCheckedChange={setCorrection} />}
    </FormDialog>
  )
}

/** Escalation to an exception case, with the category chosen by the reviewer. */
export function EscalateDialog({ open, onOpenChange, title, description, onConfirm }: BaseProps & { onConfirm: (category: EscalationCategory, reason: string) => Promise<{ ok: boolean; message?: string }> }) {
  const [category, setCategory] = useState<EscalationCategory | "">("")
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<{ category?: string; reason?: string }>({})
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  function close(next: boolean) {
    if (!next) {
      setCategory("")
      setReason("")
      setErrors({})
      setError(null)
    }
    onOpenChange(next)
  }

  async function submit() {
    const next = { category: category ? undefined : "Select a category.", reason: reason.trim().length >= 10 ? undefined : "Enter at least 10 characters." }
    setErrors(next)
    if (next.category || next.reason || !category) return
    setPending(true)
    const result = await onConfirm(category, reason.trim())
    setPending(false)
    if (result.ok) close(false)
    else setError(result.message ?? "The escalation was not completed.")
  }

  return (
    <FormDialog open={open} onOpenChange={close} title={title} description={description} submitLabel="Escalate" pendingLabel="Escalating…" pending={pending} error={error} onSubmit={submit}>
      <SelectField label="Exception category" required value={category} onChange={(e) => setCategory(e.target.value as EscalationCategory)} placeholder="Select a category" options={optionsOf(ESCALATION_CATEGORY)} error={errors.category} />
      <TextareaField label="What needs attention" required value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} error={errors.reason} description="Opens or escalates an exception case and notifies administrators and officers." />
    </FormDialog>
  )
}
