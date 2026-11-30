import { useEffect, useState, type FormEvent } from "react"
import { CircleAlert, KeyRound, LogOut, MonitorSmartphone, ShieldCheck, UserRound } from "lucide-react"
import { useNavigate } from "react-router"

import { PasswordInput } from "@/components/auth/PasswordInput"
import { PasswordRequirements } from "@/components/auth/PasswordRequirements"
import { DetailList } from "@/components/dashboard/DetailList"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { formatDateTime } from "@/lib/format"
import { meetsPasswordPolicy } from "@/lib/password-policy"
import { ACCOUNT_STATUS_LABELS, ROLE_CONFIG } from "@/lib/roles"
import { accountSecurity } from "@/src/services/http-auth.service"
import { useAuthStore } from "@/src/stores/authStore"
import type { ActiveSession } from "@/src/types/auth.types"

const yesNo = (value: boolean | undefined, yes: string, no: string) => (
  <StatusBadge status={value ? { label: yes, tone: "success" } : { label: no, tone: "warning" }} />
)

/** Coarse device description from a User-Agent string (display only). */
function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device"
  const browser = [/Edg\//, /OPR\//, /Chrome\//, /Firefox\//, /Safari\//].findIndex((re) => re.test(userAgent))
  const os = [/Windows/, /Android/, /iPhone|iPad/, /Mac OS X/, /Linux/].findIndex((re) => re.test(userAgent))
  const browserName = ["Edge", "Opera", "Chrome", "Firefox", "Safari"][browser] ?? "Browser"
  const osName = ["Windows", "Android", "iOS", "macOS", "Linux"][os]
  return osName ? `${browserName} on ${osName}` : browserName
}

/**
 * Live profile and security settings for every role. Identity fields are
 * managed by the Administrator; users can change their password and manage
 * their own sessions. Two-factor authentication cannot be disabled.
 */
export function AccountProfilePage() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const expiresAt = useAuthStore((s) => s.expiresAt)
  const sessionCreatedAt = useAuthStore((s) => s.sessionCreatedAt)
  const signOut = useAuthStore((s) => s.signOut)
  const [signingOut, setSigningOut] = useState(false)

  if (!user) return null

  async function handleSignOut() {
    setSigningOut(true)
    await signOut()
    navigate("/login", { replace: true })
  }

  return (
    <>
      <PageHeader title="My Profile" description="Your portal identity, security status and active sessions." />
      <div className="grid gap-6 xl:grid-cols-[24rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <SectionCard title="Identity" icon={UserRound} description="Changes to these details are made by the bank administrator.">
            <DetailList
              items={[
                { label: "Name", value: user.displayName },
                { label: "Username", value: user.username || "—" },
                { label: "Email", value: <span className="break-all">{user.email}</span>, wide: true },
                { label: "Role", value: ROLE_CONFIG[user.role].label },
                { label: "Status", value: <StatusBadge status={ACCOUNT_STATUS_LABELS[user.status]} /> },
                { label: "Phone", value: user.phoneNumber ?? "Not recorded" },
              ]}
            />
          </SectionCard>
          <SectionCard title="Security status" icon={ShieldCheck}>
            <DetailList
              items={[
                { label: "Email", value: yesNo(user.emailVerified, "Verified", "Not verified") },
                { label: "Two-factor", value: yesNo(user.twoFactorEnabled, "Enabled", "Not enabled") },
                { label: "Signed in", value: sessionCreatedAt ? formatDateTime(sessionCreatedAt) : "—" },
                { label: "Session expires", value: expiresAt ? formatDateTime(expiresAt) : "—" },
              ]}
            />
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Two-factor authentication is mandatory and cannot be turned off. If you lose your authenticator, use a backup
              code to sign in. Assisted authenticator recovery is not yet available; contact the bank administrator.
            </p>
            <Button variant="secondary" className="mt-4 w-full" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? <Spinner aria-hidden="true" /> : <LogOut aria-hidden="true" />}
              Sign out
            </Button>
          </SectionCard>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <ChangePasswordCard />
          <SessionsCard />
        </div>
      </div>
    </>
  )
}

type PasswordErrors = { current?: string; next?: string; confirm?: string }

function ChangePasswordCard() {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<PasswordErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const found: PasswordErrors = {}
    if (!current) found.current = "Enter your current password."
    if (!meetsPasswordPolicy(next)) found.next = "The new password does not meet the requirements."
    else if (next === current) found.next = "Choose a password different from your current one."
    if (confirm !== next) found.confirm = "The passwords do not match."
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setPending(true)
    const result = await accountSecurity.changePassword(current, next)
    setPending(false)
    setCurrent("")
    if (!result.ok) return setFormError(result.error.message)
    setNext("")
    setConfirm("")
    toast.add({ title: "Password changed", description: "Your other sessions have been signed out.", type: "success" })
  }

  return (
    <SectionCard title="Change password" icon={KeyRound} description="Changing your password signs out every other session.">
      <form noValidate onSubmit={submit} aria-busy={pending}>
        <FieldGroup className="gap-4">
          {formError && (
            <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <Field data-invalid={!!errors.current || undefined}>
            <FieldLabel htmlFor="current-password">Current password</FieldLabel>
            <PasswordInput id="current-password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={!!errors.current || undefined} />
            <FieldError>{errors.current}</FieldError>
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field data-invalid={!!errors.next || undefined}>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <PasswordInput id="new-password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={!!errors.next || undefined} aria-describedby="change-password-requirements" />
              <FieldError>{errors.next}</FieldError>
            </Field>
            <Field data-invalid={!!errors.confirm || undefined}>
              <FieldLabel htmlFor="confirm-new-password">Confirm new password</FieldLabel>
              <PasswordInput id="confirm-new-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={!!errors.confirm || undefined} />
              <FieldError>{errors.confirm}</FieldError>
            </Field>
          </div>
          <PasswordRequirements id="change-password-requirements" password={next} confirmPassword={confirm} />
          <Button type="submit" disabled={pending} className="sm:w-fit">
            {pending ? <Spinner aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
            Change password
          </Button>
        </FieldGroup>
      </form>
    </SectionCard>
  )
}

function SessionsCard() {
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const load = () => setReloadKey((key) => key + 1)

  useEffect(() => {
    let active = true
    accountSecurity.listSessions().then((result) => {
      if (!active) return
      if (result.ok) {
        setSessions(result.data)
        setError(null)
      } else setError(result.error.message)
    })
    // Session handles are discarded with the component.
    return () => {
      active = false
    }
  }, [reloadKey])

  async function revoke(session: ActiveSession) {
    setPending(session.id)
    const result = await accountSecurity.revokeSession(session.token)
    setPending(null)
    toast.add(result.ok ? { title: "Session signed out", type: "success" } : { title: "Action not completed", description: result.error.message, type: "error" })
    load()
  }

  async function revokeOthers() {
    setPending("others")
    const result = await accountSecurity.revokeOtherSessions()
    setPending(null)
    toast.add(result.ok ? { title: "Other sessions signed out", type: "success" } : { title: "Action not completed", description: result.error.message, type: "error" })
    load()
  }

  const others = sessions?.filter((s) => !s.current).length ?? 0

  return (
    <SectionCard
      title="Active sessions"
      icon={MonitorSmartphone}
      description="Devices currently signed in to your account."
      action={
        <Button size="sm" variant="secondary" onClick={revokeOthers} disabled={!others || pending !== null}>
          {pending === "others" && <Spinner aria-hidden="true" />}
          Sign out other sessions
        </Button>
      }
    >
      {error && (
        <Alert variant="destructive" className="border-destructive/40 bg-destructive/10">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!sessions && !error && (
        <div className="flex flex-col gap-2" role="status">
          <span className="sr-only">Loading sessions…</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      )}
      {sessions && (
        <ul className="flex flex-col divide-y divide-border">
          {sessions.map((session) => (
            <li key={session.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {describeDevice(session.userAgent)}
                  {session.current && <StatusBadge status={{ label: "This device", tone: "primary" }} className="ml-2" />}
                </p>
                <p className="text-xs text-muted-foreground">
                  Signed in {formatDateTime(Date.parse(session.createdAt))} · expires {formatDateTime(Date.parse(session.expiresAt))}
                  {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                </p>
              </div>
              {!session.current && (
                <Button size="sm" variant="secondary" onClick={() => revoke(session)} disabled={pending !== null}>
                  {pending === session.id && <Spinner aria-hidden="true" />}
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}
