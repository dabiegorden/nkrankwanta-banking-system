import { useRef, useState, type FormEvent } from "react"
import { ArrowRight, CircleAlert, Copy, KeyRound, ShieldCheck, Smartphone } from "lucide-react"
import QRCode from "react-qr-code"
import { useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { BackupCodesPanel } from "@/components/auth/BackupCodesPanel"
import { CODE_LENGTH, CodeInput } from "@/components/auth/CodeInput"
import { PasswordInput } from "@/components/auth/PasswordInput"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { resolvePostLoginPath } from "@/lib/roles"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { accountSecurity } from "@/src/services/http-auth.service"
import { useAuthStore } from "@/src/stores/authStore"
import type { TwoFactorEnrollment } from "@/src/types/auth.types"

type Step = "password" | "scan" | "codes"

/** Base32 secret from the otpauth URI, for manual entry. */
function manualKey(uri: string): string {
  try {
    return (new URL(uri).searchParams.get("secret") ?? "").replace(/(.{4})/g, "$1 ").trim()
  } catch {
    return ""
  }
}

/**
 * Mandatory first-time authenticator enrollment (live). The otpauth URI is
 * rendered as a QR code locally; secrets, backup codes and the password stay
 * in component state only and are discarded when the page unmounts.
 */
export function TwoFactorSetupPage() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const refreshSession = useAuthStore((s) => s.refreshSession)
  const signOut = useAuthStore((s) => s.signOut)
  const [step, setStep] = useState<Step>("password")
  const [password, setPassword] = useState("")
  const [enrollment, setEnrollment] = useState<TwoFactorEnrollment | null>(null)
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [copied, setCopied] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  async function startEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (!password) {
      setError("Enter your password to continue.")
      return passwordRef.current?.focus()
    }
    setPending(true)
    setError(null)
    const result = await accountSecurity.startTwoFactorEnrollment(password)
    setPending(false)
    setPassword("")
    if (!result.ok) {
      setError(result.error.message)
      return passwordRef.current?.focus()
    }
    setEnrollment(result.data)
    setStep("scan")
  }

  async function confirmCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (code.length !== CODE_LENGTH) return setError("Enter the six-digit code from your authenticator app.")
    setPending(true)
    setError(null)
    const result = await accountSecurity.verifyTotp(code)
    setPending(false)
    setCode("")
    // Enrollment is complete only once the server has accepted the code.
    if (!result.ok) return setError(result.error.message)
    setStep("codes")
  }

  async function finish() {
    setPending(true)
    const result = await refreshSession()
    setPending(false)
    setEnrollment(null)
    const session = result.ok ? result.data : null
    if (session?.fullAccess) navigate(resolvePostLoginPath(session.user.role, null), { replace: true })
    else setError("Your session could not be confirmed. Sign in again to continue.")
  }

  async function cancel() {
    setEnrollment(null)
    await signOut()
    navigate("/login", { replace: true })
  }

  async function copyKey() {
    if (!enrollment) return
    try {
      await navigator.clipboard.writeText(manualKey(enrollment.totpURI).replace(/\s/g, ""))
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <AuthLayout title="Set Up Two-Factor Authentication" variant="signIn">
      <AuthHeading
        icon={ShieldCheck}
        title="Set Up Two-Factor Authentication"
        description={
          step === "codes"
            ? "Your authenticator is active. Save your backup codes before continuing."
            : "Two-factor authentication is mandatory for every portal account. You will need an authenticator app such as Google Authenticator, Microsoft Authenticator or Authy."
        }
      />
      {user && step !== "codes" && (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          Signed in as <span className="font-medium text-foreground">{user.username || user.email}</span>
        </p>
      )}

      {error && (
        <Alert variant="destructive" className="mt-6 border-destructive/40 bg-destructive/10">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {step === "password" && (
        <form noValidate onSubmit={startEnrollment} aria-busy={pending} className="mt-6 flex flex-col gap-5">
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="enroll-password">Confirm your password</FieldLabel>
            <PasswordInput
              ref={passwordRef}
              id="enroll-password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={!!error || undefined}
            />
          </Field>
          <Button type="submit" size="xl" disabled={pending} className="w-full">
            {pending ? <Spinner aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
            Continue
          </Button>
        </form>
      )}

      {step === "scan" && enrollment && (
        <form noValidate onSubmit={confirmCode} aria-busy={pending} className="mt-6 flex flex-col gap-5">
          <ol className="flex flex-col gap-1.5 text-sm text-subtle-foreground">
            <li className="flex gap-2">
              <Smartphone aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
              1. Scan this QR code with your authenticator app.
            </li>
            <li className="pl-6">2. Enter the six-digit code the app shows.</li>
          </ol>
          <div className="mx-auto rounded-xl bg-white p-3">
            <QRCode value={enrollment.totpURI} size={176} title="Authenticator setup QR code" />
          </div>
          <div className="rounded-lg border border-border bg-surface p-3 text-sm">
            <p className="text-xs text-muted-foreground">Can&apos;t scan? Enter this key manually (time-based):</p>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <code className="font-mono text-sm tracking-wider break-all text-foreground">{manualKey(enrollment.totpURI)}</code>
              <Button type="button" size="sm" variant="secondary" onClick={copyKey} aria-label="Copy setup key">
                <Copy aria-hidden="true" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <Field data-invalid={!!error || undefined} className="items-center">
            <FieldLabel htmlFor="enroll-code">Authenticator code</FieldLabel>
            <CodeInput id="enroll-code" value={code} onChange={setCode} disabled={pending} invalid={!!error} describedBy="enroll-code-hint" />
            <FieldDescription id="enroll-code-hint" className="text-center">
              Codes refresh every 30 seconds.
            </FieldDescription>
          </Field>
          <Button type="submit" size="xl" disabled={pending} className="w-full">
            {pending ? <Spinner aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
            Verify and Enable
          </Button>
        </form>
      )}

      {step === "codes" && enrollment && (
        <div className="mt-6 flex flex-col gap-5">
          <BackupCodesPanel codes={enrollment.backupCodes} />
          <Button type="button" size="xl" disabled={pending} onClick={finish} className="w-full">
            {pending ? <Spinner aria-hidden="true" /> : null}
            I have saved my codes — Continue
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </div>
      )}

      {step !== "codes" && (
        <div className="mt-5 flex justify-center">
          <Button type="button" variant="ghost" onClick={cancel} disabled={pending} className="text-subtle-foreground">
            Cancel and sign out
          </Button>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {pending ? "Please wait." : copied ? "Setup key copied." : ""}
      </p>
    </AuthLayout>
  )
}
