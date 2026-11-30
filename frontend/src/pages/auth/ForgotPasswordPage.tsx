import { useRef, useState, type FormEvent } from "react"
import { CircleAlert, KeyRound } from "lucide-react"
import { useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { BackToSignInLink } from "@/components/auth/BackToSignInLink"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { isValidEmail } from "@/lib/validation"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { authService, DEMO_AUTH_ENABLED } from "@/src/services/auth.service"

export function ForgotPasswordPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isLoading) return

    const trimmed = email.trim()
    const message = !trimmed
      ? "Enter your registered email address."
      : !isValidEmail(trimmed)
        ? "Enter a valid email address, for example name@example.com."
        : null
    setError(message)
    setFormError(null)
    if (message) return emailRef.current?.focus()

    setIsLoading(true)
    const result = await authService.requestPasswordReset({ email: trimmed })
    setIsLoading(false)
    if (result.ok) {
      navigate("/verify-code")
    } else {
      setFormError(result.error.message)
    }
  }

  return (
    <AuthLayout title="Forgot Password" variant="recovery">
      <AuthHeading
        icon={KeyRound}
        title="Forgot Your Password?"
        description="Enter your registered email address to begin the password recovery process."
      />

      <form noValidate onSubmit={handleSubmit} aria-busy={isLoading} className="mt-7">
        <FieldGroup className="gap-4">
          {formError && (
            <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="recovery-email">Email address</FieldLabel>
            <Input
              ref={emailRef}
              id="recovery-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="name@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={!!error || undefined}
              aria-describedby={error ? "recovery-email-error" : "recovery-email-hint"}
              className="h-11 bg-elevated/60 px-3.5 text-[0.95rem] dark:bg-elevated/60"
            />
            <FieldError id="recovery-email-error">{error}</FieldError>
          </Field>

          {DEMO_AUTH_ENABLED ? (
            <DemoNotice>
              <p id="recovery-email-hint">
                No email or SMS is sent. Use one of the demo addresses, such as{" "}
                <span className="font-medium text-foreground">officer@example.com</span>; the
                next screen shows the demo verification code.
              </p>
            </DemoNotice>
          ) : (
            <p id="recovery-email-hint" className="text-sm leading-relaxed text-muted-foreground">
              If the address belongs to an active portal account, a six-digit code valid for 10
              minutes will be emailed to it. New users set their first password here too.
            </p>
          )}

          <Button type="submit" size="xl" disabled={isLoading} className="w-full">
            {isLoading ? (
              <>
                <Spinner aria-hidden="true" />
                Sending code…
              </>
            ) : (
              "Send Verification Code"
            )}
          </Button>
        </FieldGroup>
      </form>

      <p aria-live="polite" className="sr-only">
        {isLoading ? "Sending verification code, please wait." : ""}
      </p>

      <BackToSignInLink />
    </AuthLayout>
  )
}
