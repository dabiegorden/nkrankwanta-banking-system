import { useRef, useState, type FormEvent } from "react"
import { CircleAlert, LockKeyhole } from "lucide-react"
import { Navigate, useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { BackToSignInLink } from "@/components/auth/BackToSignInLink"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { PasswordInput } from "@/components/auth/PasswordInput"
import { PasswordRequirements } from "@/components/auth/PasswordRequirements"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { meetsPasswordPolicy } from "@/lib/password-policy"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { authService, DEMO_AUTH_ENABLED } from "@/src/services/auth.service"

type FieldErrors = { newPassword?: string; confirmPassword?: string }

export function ResetPasswordPage() {
  // Only reachable after the verification step has succeeded.
  const [allowed] = useState(() => authService.getRecoveryStatus().stage === "verified")
  if (!allowed) return <Navigate to="/forgot-password" replace />
  return <ResetPasswordForm />
}

function ResetPasswordForm() {
  const navigate = useNavigate()
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const newRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isLoading) return

    const errors: FieldErrors = {}
    if (!newPassword) errors.newPassword = "Enter a new password."
    else if (!meetsPasswordPolicy(newPassword))
      errors.newPassword = "Your new password does not meet all the requirements below."
    if (!confirmPassword) errors.confirmPassword = "Confirm your new password."
    else if (confirmPassword !== newPassword) errors.confirmPassword = "The passwords do not match."
    setFieldErrors(errors)
    setFormError(null)

    if (errors.newPassword) return newRef.current?.focus()
    if (errors.confirmPassword) return confirmRef.current?.focus()

    setIsLoading(true)
    const result = await authService.resetPassword({ newPassword, confirmPassword })
    setIsLoading(false)
    if (result.ok) {
      navigate("/reset-success", { replace: true })
    } else {
      setFormError(result.error.message)
    }
  }

  return (
    <AuthLayout title="Reset Password" variant="recovery">
      <AuthHeading
        icon={LockKeyhole}
        title="Create a New Password"
        description="Choose a new password for your management portal account."
      />

      <form noValidate onSubmit={handleSubmit} aria-busy={isLoading} className="mt-7">
        <FieldGroup className="gap-4">
          {formError && (
            <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <Field data-invalid={!!fieldErrors.newPassword || undefined}>
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            <PasswordInput
              ref={newRef}
              id="new-password"
              name="new-password"
              autoComplete="new-password"
              placeholder="Create a new password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              aria-invalid={!!fieldErrors.newPassword || undefined}
              aria-describedby={
                fieldErrors.newPassword
                  ? "new-password-error password-requirements"
                  : "password-requirements"
              }
            />
            <FieldError id="new-password-error">{fieldErrors.newPassword}</FieldError>
          </Field>

          <Field data-invalid={!!fieldErrors.confirmPassword || undefined}>
            <FieldLabel htmlFor="confirm-password">Confirm password</FieldLabel>
            <PasswordInput
              ref={confirmRef}
              id="confirm-password"
              name="confirm-password"
              autoComplete="new-password"
              placeholder="Re-enter the new password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              aria-invalid={!!fieldErrors.confirmPassword || undefined}
              aria-describedby={fieldErrors.confirmPassword ? "confirm-password-error" : undefined}
            />
            <FieldError id="confirm-password-error">{fieldErrors.confirmPassword}</FieldError>
          </Field>

          <PasswordRequirements
            id="password-requirements"
            password={newPassword}
            confirmPassword={confirmPassword}
          />

          {DEMO_AUTH_ENABLED && (
            <DemoNotice>
              <p>
                The new password is kept only in this browser tab&apos;s memory. Reloading the
                application restores the original demo password.
              </p>
            </DemoNotice>
          )}

          <Button type="submit" size="xl" disabled={isLoading} className="w-full">
            {isLoading ? (
              <>
                <Spinner aria-hidden="true" />
                Resetting password…
              </>
            ) : (
              "Reset Password"
            )}
          </Button>
        </FieldGroup>
      </form>

      <p aria-live="polite" className="sr-only">
        {isLoading ? "Resetting password, please wait." : ""}
      </p>

      <BackToSignInLink />
    </AuthLayout>
  )
}
