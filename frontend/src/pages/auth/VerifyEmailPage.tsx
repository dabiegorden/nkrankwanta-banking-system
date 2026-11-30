import { useState, type FormEvent } from "react"
import { CircleAlert, MailCheck, RotateCw } from "lucide-react"
import { useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { CODE_LENGTH, CodeInput } from "@/components/auth/CodeInput"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { formatCountdown, useSecondClock } from "@/hooks/use-second-clock"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { accountSecurity } from "@/src/services/http-auth.service"
import { useAuthStore } from "@/src/stores/authStore"
import type { AuthError } from "@/src/types/auth.types"

const RESEND_COOLDOWN_MS = 60 * 1000

/**
 * First-time email verification (live). The server emailed a code when the
 * correct password was entered. Verifying does not sign the user in: they
 * sign in again and continue to authenticator enrollment.
 */
export function VerifyEmailPage() {
  const navigate = useNavigate()
  const email = useAuthStore((s) => s.pendingEmail)
  const clearSession = useAuthStore((s) => s.clearSession)
  const setNotice = useAuthStore((s) => s.setNotice)
  const now = useSecondClock()
  const [code, setCode] = useState("")
  const [error, setError] = useState<AuthError | null>(null)
  const [pending, setPending] = useState<"verify" | "resend" | null>(null)
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_COOLDOWN_MS)
  const [announcement, setAnnouncement] = useState("")
  const resendIn = Math.max(0, resendAt - now)

  function leave(notice: "email_verified" | null) {
    clearSession()
    setNotice(notice)
    navigate("/login", { replace: true })
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !email) return
    if (code.length !== CODE_LENGTH) {
      setError({ code: "validation_error", message: "Enter all six digits of the verification code." })
      return
    }
    setPending("verify")
    setError(null)
    const result = await accountSecurity.verifyEmail(email, code)
    setPending(null)
    if (result.ok) return leave("email_verified")
    setError(result.error)
    setCode("")
  }

  async function handleResend() {
    if (pending || resendIn > 0 || !email) return
    setPending("resend")
    const result = await accountSecurity.sendEmailVerificationCode(email)
    setPending(null)
    if (!result.ok) return setError(result.error)
    setResendAt(Date.now() + RESEND_COOLDOWN_MS)
    setCode("")
    setError(null)
    setAnnouncement("A new code has been requested. Check your inbox.")
  }

  return (
    <AuthLayout title="Verify Your Email" variant="signIn">
      <AuthHeading
        icon={MailCheck}
        title="Verify Your Email Address"
        description="Enter the six-digit code we emailed to you. It expires after 10 minutes and allows five attempts."
      />
      <p className="mt-4 text-center text-sm break-words text-muted-foreground">
        Code requested for <span className="font-medium text-foreground">{email}</span>
      </p>

      <form noValidate onSubmit={handleVerify} aria-busy={pending !== null} className="mt-6 flex flex-col gap-5">
        {error && (
          <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}
        <Field data-invalid={!!error || undefined} className="items-center">
          <FieldLabel htmlFor="email-code" className="sr-only">
            Six-digit email verification code
          </FieldLabel>
          <CodeInput
            id="email-code"
            value={code}
            autoFocus
            onChange={(value) => {
              setCode(value)
              setError(null)
            }}
            disabled={pending !== null}
            invalid={!!error}
            describedBy="email-code-hint"
          />
          <FieldDescription id="email-code-hint" className="text-center">
            Didn&apos;t get it? Check your spam folder before requesting another code.
          </FieldDescription>
        </Field>
        <Button type="submit" size="xl" disabled={pending !== null} className="w-full">
          {pending === "verify" ? (
            <>
              <Spinner aria-hidden="true" />
              Verifying…
            </>
          ) : (
            "Verify Email"
          )}
        </Button>
      </form>

      <div className="mt-5 flex flex-col items-center gap-2 text-sm">
        <Button
          type="button"
          variant="link"
          onClick={handleResend}
          disabled={pending !== null || resendIn > 0}
          className="h-auto px-1 py-1 text-sm font-semibold tabular-nums"
        >
          {pending === "resend" ? <Spinner aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
          {resendIn > 0 ? `Resend in ${formatCountdown(resendIn)}` : "Resend Code"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => leave(null)} className="text-subtle-foreground">
          Cancel and return to Sign In
        </Button>
      </div>

      <p aria-live="polite" className="sr-only">
        {pending === "verify" ? "Verifying code, please wait." : pending === "resend" ? "Requesting a new code." : announcement}
      </p>
    </AuthLayout>
  )
}
