import { useEffect, useState } from "react"
import { useMutation } from "@tanstack/react-query"

import { CodeInput } from "@/components/auth/CodeInput"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { FieldDescription } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { onStepUpRequired } from "@/src/services/api-client"
import { securityService } from "@/src/services/security.service"

/**
 * Code-only step-up. Opens whenever the server asks to confirm a sensitive
 * action; the user enters the current authenticator code and stays signed
 * in. Mounted once in the dashboard layout.
 */
export function StepUpDialog() {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const confirm = useMutation({ mutationFn: (value: string) => unwrap(securityService.stepUp(value)) })
  const pending = confirm.isPending

  useEffect(() => {
    onStepUpRequired(() => {
      setCode("")
      setError(null)
      setOpen(true)
    })
    return () => onStepUpRequired(null)
  }, [])

  async function submit() {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from your authenticator app.")
      return
    }
    try {
      await confirm.mutateAsync(code)
    } catch (failure) {
      setError(apiErrorOf(failure).message)
      setCode("")
      return
    }
    setOpen(false)
    toast.add({ title: "Identity confirmed", description: "Submit your action again. You will not be asked for 30 minutes.", type: "success" })
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="Confirm with your authenticator"
      description="For your security, sensitive actions need your current authenticator code. You stay signed in."
      submitLabel="Confirm"
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      <CodeInput id="step-up-code" value={code} onChange={setCode} autoFocus disabled={pending} invalid={!!error} describedBy="step-up-hint" />
      <FieldDescription id="step-up-hint" className="text-center">
        Open your authenticator app and enter the 6-digit code for Nkrankwanta Community Bank.
      </FieldDescription>
    </FormDialog>
  )
}
