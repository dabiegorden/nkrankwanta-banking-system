import { useState, type ReactNode } from "react"

import { TextareaField } from "@/components/dashboard/FormFields"
import { FormDialog } from "@/components/dashboard/FormDialog"

/**
 * Confirmation for consequential actions. When `reasonLabel` is given the
 * user must enter a reason of at least `minReason` characters, which is
 * passed to `onConfirm` and recorded in the audit trail by the service.
 * The dialog closes only when `onConfirm` reports success.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  reasonLabel,
  reasonDescription,
  minReason = 5,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  confirmLabel: string
  destructive?: boolean
  reasonLabel?: string
  reasonDescription?: string
  minReason?: number
  onConfirm: (reason: string) => Promise<boolean>
  children?: ReactNode
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | undefined>()
  const [pending, setPending] = useState(false)

  function close(next: boolean) {
    if (!next) {
      setReason("")
      setError(undefined)
    }
    onOpenChange(next)
  }

  async function submit() {
    if (reasonLabel && reason.trim().length < minReason) {
      setError(`Enter at least ${minReason} characters.`)
      return
    }
    setPending(true)
    const done = await onConfirm(reason.trim())
    setPending(false)
    if (done) close(false)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title={title}
      description={description}
      submitLabel={confirmLabel}
      pendingLabel="Working…"
      pending={pending}
      onSubmit={submit}
      submitVariant={destructive ? "destructive" : "default"}
    >
      {children}
      {reasonLabel && (
        <TextareaField
          label={reasonLabel}
          required
          value={reason}
          maxLength={500}
          onChange={(event) => {
            setReason(event.target.value)
            if (error) setError(undefined)
          }}
          error={error}
          description={reasonDescription ?? "Recorded in the audit trail."}
        />
      )}
    </FormDialog>
  )
}
