import { useState, type FormEvent } from "react"
import { CircleAlert, KeyRound, ShieldCheck } from "lucide-react"
import { useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { CODE_LENGTH, CodeInput } from "@/components/auth/CodeInput"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { resolvePostLoginPath } from "@/lib/roles"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { accountSecurity } from "@/src/services/http-auth.service"
import { useAuthStore } from "@/src/stores/authStore"
import type { AuthError } from "@/src/types/auth.types"

/**
 * Sign-in second factor (live). No session exists until the server accepts an
 * authenticator code or a single-use backup code; trusted devices are never
 * remembered.
 */
export function TwoFactorChallengePage() {
  const navigate = useNavigate()
  const refreshSession = useAuthStore((s) => s.refreshSession)
  const clearSession = useAuthStore((s) => s.clearSession)
  const setNotice = useAuthStore((s) => s.setNotice)
  const [method, setMethod] = useState<"totp" | "backup">("totp")
  const [code, setCode] = useState("")
  const [backupCode, setBackupCode] = useState("")
  const [error, setError] = useState<AuthError | null>(null)
  const [pending, setPending] = useState(false)
  const expired = error?.code === "challenge_expired" || error?.code === "too_many_attempts"

  function backToSignIn(cancelled: boolean) {
    clearSession()
    setNotice(cancelled ? "challenge_cancelled" : null)
    navigate("/login", { replace: true })
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || expired) return
    const value = method === "totp" ? code : backupCode.trim()
    if (method === "totp" ? value.length !== CODE_LENGTH : value.length < 8) {
      return setError({ code: "validation_error", message: method === "totp" ? "Enter the six-digit code from your authenticator app." : "Enter one of your backup codes." })
    }
    setPending(true)
    setError(null)
    const result = method === "totp" ? await accountSecurity.verifyTotp(value) : await accountSecurity.verifyBackupCode(value)
    setCode("")
    setBackupCode("")
    if (!result.ok) {
      setPending(false)
      return setError(result.error)
    }
    const session = await refreshSession()
    setPending(false)
    if (session.ok && session.data?.fullAccess) navigate(resolvePostLoginPath(session.data.user.role, null), { replace: true })
    else if (!session.ok) setError(session.error)
  }

  function switchMethod() {
    setMethod(method === "totp" ? "backup" : "totp")
    setError(null)
    setCode("")
    setBackupCode("")
  }

  return (
    <AuthLayout title="Two-Factor Verification" variant="signIn">
      <AuthHeading
        icon={method === "totp" ? ShieldCheck : KeyRound}
        title="Two-Factor Verification"
        description={
          method === "totp"
            ? "Enter the six-digit code from your authenticator app to finish signing in."
            : "Enter one of your backup codes. Each code works only once."
        }
      />

      <form noValidate onSubmit={verify} aria-busy={pending} className="mt-6 flex flex-col gap-5">
        {error && (
          <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}

        {method === "totp" ? (
          <Field data-invalid={!!error || undefined} className="items-center">
            <FieldLabel htmlFor="totp-code" className="sr-only">
              Six-digit authenticator code
            </FieldLabel>
            <CodeInput id="totp-code" value={code} onChange={setCode} autoFocus disabled={pending || expired} invalid={!!error} describedBy="totp-hint" />
            <FieldDescription id="totp-hint" className="text-center">
              Codes refresh every 30 seconds. This step expires 10 minutes after your password was accepted.
            </FieldDescription>
          </Field>
        ) : (
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="backup-code">Backup code</FieldLabel>
            <Input
              id="backup-code"
              value={backupCode}
              onChange={(event) => setBackupCode(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={pending || expired}
              aria-invalid={!!error || undefined}
              className="h-11 bg-elevated/60 font-mono tracking-wider dark:bg-elevated/60"
            />
          </Field>
        )}

        {expired ? (
          <Button type="button" size="xl" onClick={() => backToSignIn(false)} className="w-full">
            Sign In Again
          </Button>
        ) : (
          <Button type="submit" size="xl" disabled={pending} className="w-full">
            {pending ? (
              <>
                <Spinner aria-hidden="true" />
                Verifying…
              </>
            ) : (
              "Verify"
            )}
          </Button>
        )}
      </form>

      <div className="mt-5 flex flex-col items-center gap-2 text-sm">
        {!expired && (
          <Button type="button" variant="link" onClick={switchMethod} disabled={pending} className="h-auto px-1 py-1 font-semibold">
            {method === "totp" ? "Use a backup code instead" : "Use authenticator app instead"}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={() => backToSignIn(true)} disabled={pending} className="text-subtle-foreground">
          Return to Sign In
        </Button>
      </div>
      <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
        Lost your authenticator and backup codes? Contact the bank administrator. Two-factor authentication cannot be
        switched off.
      </p>
      <p aria-live="polite" className="sr-only">
        {pending ? "Verifying, please wait." : ""}
      </p>
    </AuthLayout>
  )
}
