import { useRef, useState, type FormEvent } from "react"
import { ArrowRight, ChevronDown, CircleAlert, Info } from "lucide-react"
import { Link, useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { DemoAccountSelector } from "@/components/auth/DemoAccountSelector"
import { PasswordInput } from "@/components/auth/PasswordInput"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { ROLE_CONFIG } from "@/lib/roles"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { DEMO_AUTH_ENABLED } from "@/src/services/auth.service"
import type { DemoAccount } from "@/src/services/demo-auth.service"
import { useAuthStore, type AuthNotice } from "@/src/stores/authStore"
import type { UserRole } from "@/src/types/auth.types"

type FieldErrors = { identifier?: string; password?: string }

const NOTICES: Record<AuthNotice, { title: string; body: string; warn: boolean }> = {
  sign_out_unconfirmed: {
    title: "Sign-out could not be confirmed",
    body: "You were signed out on this device, but the server could not be reached to end the session. Sign in and sign out again, or ask an administrator to revoke your sessions.",
    warn: true,
  },
  email_verified: { title: "Email address verified", body: "Sign in again to continue with authenticator setup.", warn: false },
  challenge_cancelled: { title: "Verification cancelled", body: "Sign in again when you are ready.", warn: false },
}

export function LoginPage() {
  const signIn = useAuthStore((state) => state.signIn)
  const isLoading = useAuthStore((state) => state.isLoading)
  const notice = useAuthStore((state) => state.notice)
  const setNotice = useAuthStore((state) => state.setNotice)
  const navigate = useNavigate()

  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [remember, setRemember] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [demoRole, setDemoRole] = useState<UserRole | null>(null)
  const [announcement, setAnnouncement] = useState("")

  const identifierRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const submitRef = useRef<HTMLButtonElement>(null)

  function handleDemoSelect(account: DemoAccount) {
    setIdentifier(account.email)
    setPassword(account.password)
    setDemoRole(account.role)
    setFieldErrors({})
    setFormError(null)
    setAnnouncement(`${ROLE_CONFIG[account.role].label} demo credentials filled in.`)
    submitRef.current?.focus()
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isLoading) return

    const trimmedIdentifier = identifier.trim()
    const errors: FieldErrors = {}
    if (!trimmedIdentifier) errors.identifier = "Enter your username or email address."
    if (!password) errors.password = "Enter your password."
    setFieldErrors(errors)
    setFormError(null)
    setNotice(null)

    if (errors.identifier) return identifierRef.current?.focus()
    if (errors.password) return passwordRef.current?.focus()

    const result = await signIn(
      { identifier: trimmedIdentifier, password },
      { remember }
    )
    // A full session is redirected by PublicOnlyRoute; enrollment-only
    // sessions continue to authenticator setup. Other steps are explicit.
    if (!result.ok) {
      setFormError(result.error.message)
      setPassword("")
      setDemoRole(null)
      passwordRef.current?.focus()
      return
    }
    setPassword("")
    if (result.data.next === "two_factor_challenge") navigate("/two-factor", { replace: true })
    else if (result.data.next === "verify_email") navigate("/verify-email", { replace: true })
  }

  return (
    <AuthLayout title="Sign In" variant="signIn">
      <AuthHeading
        title="Sign In to Your Account"
        description="Enter your credentials to access your management portal."
      />

      <form noValidate onSubmit={handleSubmit} aria-busy={isLoading} className="mt-7">
        <FieldGroup className="gap-4">
          {notice && !formError && (
            <Alert
              role={NOTICES[notice].warn ? "alert" : "status"}
              className={NOTICES[notice].warn ? "border-warning/40 bg-warning/10 text-warning" : "border-success/40 bg-success/10"}
            >
              <Info aria-hidden="true" />
              <AlertTitle>{NOTICES[notice].title}</AlertTitle>
              <AlertDescription>{NOTICES[notice].body}</AlertDescription>
            </Alert>
          )}

          {formError && (
            <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>Sign-in failed</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <Field data-invalid={!!fieldErrors.identifier || undefined}>
            <FieldLabel htmlFor="identifier">Username or email</FieldLabel>
            <Input
              ref={identifierRef}
              id="identifier"
              name="identifier"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={DEMO_AUTH_ENABLED ? "e.g. officer@example.com" : "Your username or email address"}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              aria-invalid={!!fieldErrors.identifier || undefined}
              aria-describedby={fieldErrors.identifier ? "identifier-error" : undefined}
              className="h-11 bg-elevated/60 px-3.5 text-[0.95rem] dark:bg-elevated/60"
            />
            <FieldError id="identifier-error">{fieldErrors.identifier}</FieldError>
          </Field>

          <Field data-invalid={!!fieldErrors.password || undefined}>
            <div className="flex items-center justify-between gap-3">
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Link
                to="/forgot-password"
                className="rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Forgot password?
              </Link>
            </div>
            <PasswordInput
              ref={passwordRef}
              id="password"
              name="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={!!fieldErrors.password || undefined}
              aria-describedby={fieldErrors.password ? "password-error" : undefined}
            />
            <FieldError id="password-error">{fieldErrors.password}</FieldError>
          </Field>

          <Field orientation="horizontal" className="gap-2.5">
            <Checkbox
              id="remember"
              name="remember"
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <FieldLabel htmlFor="remember" className="font-normal text-subtle-foreground">
              {DEMO_AUTH_ENABLED ? "Remember demo session on this device" : "Keep me signed in on this device (up to 7 days)"}
            </FieldLabel>
          </Field>

          <Button ref={submitRef} type="submit" size="xl" disabled={isLoading} className="mt-1 w-full">
            {isLoading ? (
              <>
                <Spinner aria-hidden="true" />
                Signing in…
              </>
            ) : (
              <>
                Sign In
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </>
            )}
          </Button>
        </FieldGroup>
      </form>

      <p aria-live="polite" className="sr-only">
        {isLoading ? "Signing in, please wait." : announcement}
      </p>

      {DEMO_AUTH_ENABLED && (
        <Collapsible className="mt-6 border-t border-border pt-6">
          <CollapsibleTrigger
            render={
              <Button
                variant="secondary"
                size="xl"
                className="group w-full justify-between font-semibold"
              />
            }
          >
            Try demo accounts
            <ChevronDown
              aria-hidden="true"
              className="transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            <DemoAccountSelector
              selectedRole={demoRole}
              disabled={isLoading}
              onSelect={handleDemoSelect}
            />
          </CollapsibleContent>
        </Collapsible>
      )}
    </AuthLayout>
  )
}
