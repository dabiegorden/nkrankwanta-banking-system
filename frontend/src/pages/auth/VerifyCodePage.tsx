import { useEffect, useState, type FormEvent } from "react"
import { REGEXP_ONLY_DIGITS } from "input-otp"
import { CircleAlert, Clock, RotateCw, ShieldCheck } from "lucide-react"
import { Link, Navigate, useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { BackToSignInLink } from "@/components/auth/BackToSignInLink"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { authService, DEMO_AUTH_ENABLED } from "@/src/services/auth.service"
import { DEMO_VERIFICATION_CODE } from "@/src/services/demo-auth.service"
import type { AuthError, RecoveryStatus } from "@/src/types/auth.types"

const CODE_LENGTH = 6

function formatCountdown(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

/** Current time, refreshed every second for countdowns. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function VerifyCodePage() {
  const [status, setStatus] = useState<RecoveryStatus>(() => authService.getRecoveryStatus())

  if (status.stage === "verified") return <Navigate to="/reset-password" replace />
  if (status.stage !== "code_sent") return <Navigate to="/forgot-password" replace />

  return <VerifyCodeForm status={status} onStatusChange={setStatus} />
}

function VerifyCodeForm({
  status,
  onStatusChange,
}: {
  status: RecoveryStatus
  onStatusChange: (status: RecoveryStatus) => void
}) {
  const navigate = useNavigate()
  const now = useNow()
  const [code, setCode] = useState("")
  const [error, setError] = useState<AuthError | null>(null)
  const [pending, setPending] = useState<"verify" | "resend" | null>(null)
  const [announcement, setAnnouncement] = useState("")

  const expiresIn = Math.max(0, (status.codeExpiresAt ?? 0) - now)
  const resendIn = Math.max(0, (status.resendAvailableAt ?? 0) - now)
  const expired = expiresIn === 0 || error?.code === "code_expired"
  const busy = pending !== null

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || expired) return
    if (code.length !== CODE_LENGTH) {
      setError({ code: "validation_error", message: "Enter all six digits of the verification code." })
      return
    }

    setPending("verify")
    setError(null)
    const result = await authService.verifyResetCode({ code })
    setPending(null)
    if (result.ok) {
      navigate("/reset-password", { replace: true })
      return
    }
    setError(result.error)
    setCode("")
  }

  async function handleResend() {
    if (busy || resendIn > 0) return
    setPending("resend")
    const result = await authService.resendResetCode()
    setPending(null)
    if (result.ok) {
      onStatusChange(result.data)
      setCode("")
      setError(null)
      setAnnouncement("A new verification code has been issued.")
    } else {
      setError(result.error)
    }
  }

  return (
    <AuthLayout title="Verify Your Account" variant="recovery">
      <AuthHeading
        icon={ShieldCheck}
        title="Verify Your Account"
        description="Enter the six-digit verification code to continue resetting your password."
      />

      <p className="mt-4 text-center text-sm text-muted-foreground">
        If an account is registered to{" "}
        <span className="font-medium text-foreground">{status.maskedEmail}</span>, a code has been
        issued for it.
      </p>

      <form noValidate onSubmit={handleVerify} aria-busy={busy} className="mt-6 flex flex-col gap-5">
        {DEMO_AUTH_ENABLED && (
          <DemoNotice title="Demo verification code">
            <p>
              Enter{" "}
              <span className="font-heading font-bold tracking-[0.2em] text-foreground tabular-nums">
                {DEMO_VERIFICATION_CODE}
              </span>
              . It works only for the four demo addresses and will never be accepted by the
              production system.
            </p>
          </DemoNotice>
        )}

        {expired ? (
          <Alert className="border-warning/40 bg-warning/10 text-warning">
            <Clock aria-hidden="true" />
            <AlertTitle>Verification code expired</AlertTitle>
            <AlertDescription>Request a new code to continue.</AlertDescription>
          </Alert>
        ) : (
          error && (
            <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{error.message}</AlertDescription>
            </Alert>
          )
        )}

        <Field data-invalid={(!!error && !expired) || undefined} className="items-center">
          <FieldLabel htmlFor="verification-code" className="sr-only">
            Six-digit verification code
          </FieldLabel>
          <InputOTP
            id="verification-code"
            name="verification-code"
            maxLength={CODE_LENGTH}
            pattern={REGEXP_ONLY_DIGITS}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(value) => {
              setCode(value)
              if (error?.code !== "code_expired") setError(null)
            }}
            disabled={expired || busy}
            aria-invalid={(!!error && !expired) || undefined}
            aria-describedby="verification-code-timer"
            containerClassName="w-full justify-center"
          >
            <InputOTPGroup className="w-full justify-center gap-1.5 min-[360px]:gap-2 sm:gap-3">
              {Array.from({ length: CODE_LENGTH }, (_, index) => (
                <InputOTPSlot
                  key={index}
                  index={index}
                  aria-invalid={(!!error && !expired) || undefined}
                  className="h-12 max-w-13 min-w-0 flex-1 rounded-lg border bg-elevated/60 font-heading text-xl font-semibold first:rounded-lg last:rounded-lg sm:h-13 dark:bg-elevated/60"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <FieldDescription
            id="verification-code-timer"
            className={cn("text-center tabular-nums", expired && "text-warning")}
          >
            {expired
              ? "This code is no longer valid."
              : `Code expires in ${formatCountdown(expiresIn)}`}
          </FieldDescription>
        </Field>

        <Button type="submit" size="xl" disabled={busy || expired} className="w-full">
          {pending === "verify" ? (
            <>
              <Spinner aria-hidden="true" />
              Verifying…
            </>
          ) : (
            "Verify"
          )}
        </Button>
      </form>

      <div className="mt-5 flex flex-col items-center gap-2 text-sm text-muted-foreground">
        <p className="flex flex-wrap items-center justify-center gap-x-1">
          Didn&apos;t receive the code?
          <Button
            type="button"
            variant="link"
            onClick={handleResend}
            disabled={busy || resendIn > 0}
            className="h-auto px-1 py-1 text-sm font-semibold tabular-nums"
          >
            {pending === "resend" ? (
              <Spinner aria-hidden="true" />
            ) : (
              <RotateCw aria-hidden="true" />
            )}
            {resendIn > 0 ? `Resend in ${formatCountdown(resendIn)}` : "Resend Code"}
          </Button>
        </p>
        <Link
          to="/forgot-password"
          className="rounded-sm font-medium text-subtle-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Change email address
        </Link>
      </div>

      <p aria-live="polite" className="sr-only">
        {pending === "verify"
          ? "Verifying code, please wait."
          : pending === "resend"
            ? "Requesting a new code."
            : announcement}
      </p>

      <BackToSignInLink />
    </AuthLayout>
  )
}
