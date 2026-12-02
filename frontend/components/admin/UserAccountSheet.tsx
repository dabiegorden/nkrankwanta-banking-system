import { useCallback, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Ban, CircleAlert, LogOut, MailPlus, Pencil, ShieldCheck } from "lucide-react"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { DevicesPanel } from "@/components/dashboard/DevicesPanel"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, TextField } from "@/components/dashboard/FormFields"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { formatDateTime } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { ACCOUNT_STATUS_LABELS, ROLE_CONFIG } from "@/lib/roles"
import { describeEvent } from "@/components/admin/security-event-labels"
import { adminUsersService, describeDelivery, type PortalUser, type SecurityEvent } from "@/src/services/admin-users.service"
import type { ApiError } from "@/src/services/api-client"
import { queryKeys } from "@/src/services/query-keys"
import { securityService } from "@/src/services/security.service"
import type { AccountStatus } from "@/src/types/auth.types"

/** Transitions the server allows (archived is terminal). */
const TRANSITIONS: Record<AccountStatus, AccountStatus[]> = {
  active: ["inactive", "suspended", "archived"],
  inactive: ["active", "suspended", "archived"],
  suspended: ["active", "inactive", "archived"],
  archived: [],
}

const ACTION_LABELS: Record<AccountStatus, string> = {
  active: "Activate",
  inactive: "Mark inactive",
  suspended: "Suspend",
  archived: "Archive",
}

type Details = { user: PortalUser; activeSessions: number; recentEvents: SecurityEvent[] }

/** Portal account details and administrative actions. Every action is authorized and audited server-side. */
export function UserAccountSheet({
  userId,
  currentUserId,
  onClose,
  onError,
}: {
  userId: string | null
  currentUserId: string
  onClose: () => void
  onError: (error: ApiError) => boolean
}) {
  const [statusTarget, setStatusTarget] = useState<AccountStatus | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [editing, setEditing] = useState(false)
  const query = useQuery({
    queryKey: queryKeys.users.detail(userId ?? ""),
    queryFn: () => unwrap(adminUsersService.get(userId ?? "")),
    enabled: userId !== null,
  })
  const details: Details | null = query.data ?? null
  const loadError = query.isError ? apiErrorOf(query.error).message : null
  // Every change refreshes all user lists, this record and its devices.
  const { run, isPending: busy } = useApiAction([queryKeys.users.all])

  function fail(error: ApiError) {
    if (!onError(error)) toast.add({ title: "Action not completed", description: error.message, type: "error" })
    return false
  }

  const user = details?.user
  const isSelf = user?.id === currentUserId
  const loadDevices = useCallback(() => securityService.userDevices(userId ?? ""), [userId])

  async function changeStatus(reason: string) {
    if (!user || !statusTarget) return false
    const result = await run(() => adminUsersService.setStatus(user.id, statusTarget, reason))
    if (!result.ok) return fail(result.error)
    const revoked = result.data.revokedSessions
    toast.add({
      title: `Account ${ACCOUNT_STATUS_LABELS[statusTarget].label.toLowerCase()}`,
      description: revoked ? `${revoked} active session${revoked === 1 ? "" : "s"} revoked.` : undefined,
      type: "success",
    })
    return true
  }

  async function revokeSessions() {
    if (!user) return false
    const result = await run(() => adminUsersService.revokeSessions(user.id))
    if (!result.ok) return fail(result.error)
    toast.add({ title: "Sessions revoked", description: `${result.data.revokedSessions} session(s) signed out.`, type: "success" })
    return true
  }

  async function resendOnboarding() {
    if (!user) return
    const result = await run(() => adminUsersService.resendOnboarding(user.id))
    if (!result.ok) return fail(result.error)
    const outcome = describeDelivery(result.data.onboardingEmail)
    toast.add({ title: outcome.ok ? "Onboarding email" : "Email not sent", description: outcome.message, type: outcome.ok ? "success" : "error" })
  }

  return (
    <DetailSheet
      open={userId !== null}
      onClose={onClose}
      title={user?.name ?? "Portal account"}
      description={user ? `${user.username ?? "—"} · ${user.email}` : undefined}
      badges={
        user && (
          <>
            <StatusBadge status={ACCOUNT_STATUS_LABELS[user.status]} />
            <StatusBadge status={{ label: ROLE_CONFIG[user.role].label, tone: "violet" }} />
          </>
        )
      }
      actions={
        user &&
        !isSelf && (
          <>
            {user.status !== "archived" && (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                Edit details
              </Button>
            )}
            {TRANSITIONS[user.status].map((status) => (
              <Button key={status} size="sm" variant={status === "active" ? "default" : "secondary"} onClick={() => setStatusTarget(status)}>
                {status === "active" ? <ShieldCheck aria-hidden="true" /> : <Ban aria-hidden="true" />}
                {ACTION_LABELS[status]}
              </Button>
            ))}
            <Button size="sm" variant="secondary" onClick={() => setConfirmRevoke(true)} disabled={!details?.activeSessions}>
              <LogOut aria-hidden="true" />
              Revoke sessions
            </Button>
            {!user.onboardingComplete && user.status === "active" && (
              <Button size="sm" variant="secondary" onClick={resendOnboarding} disabled={busy}>
                <MailPlus aria-hidden="true" />
                Resend onboarding
              </Button>
            )}
          </>
        )
      }
    >
      {loadError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
      {!details && !loadError && (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading account…</span>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      )}
      {user && details && (
        <div className="flex flex-col gap-6">
          {isSelf && (
            <p className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
              This is your own account. Manage your password and sessions from My Profile; your status cannot be changed here.
            </p>
          )}
          <DetailList
            items={[
              { label: "Email verified", value: user.emailVerified ? "Yes" : "No" },
              { label: "Authenticator", value: user.twoFactorEnabled ? "Enrolled" : "Not enrolled" },
              { label: "Onboarding", value: user.onboardingComplete ? "Complete" : "Pending" },
              { label: "Active sessions", value: details.activeSessions },
              { label: "Phone", value: user.phoneNumber ? `${user.phoneNumber}${user.phoneNumberVerified ? " (verified)" : " (unverified)"}` : "Not recorded" },
              { label: "Created", value: formatDateTime(Date.parse(user.createdAt)) },
              { label: "Last updated", value: formatDateTime(Date.parse(user.updatedAt)) },
              { label: "Banking record", value: "Not linked yet (later phase)" },
            ]}
          />
          {!isSelf && (
            <section>
              <h3 className="text-sm font-bold">Sign-in devices</h3>
              <DevicesPanel
                queryKey={queryKeys.users.devices(user.id)}
                load={loadDevices}
                setStatus={(device, action, reason) => securityService.setUserDevice(user.id, device.id, action, reason || undefined)}
                allowUnblock
              />
            </section>
          )}
          <section>
            <h3 className="text-sm font-bold">Recent security activity by this user</h3>
            {details.recentEvents.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No recorded activity yet.</p>
            ) : (
              <ul className="mt-2 flex flex-col divide-y divide-border text-sm">
                {details.recentEvents.map((event) => (
                  <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{describeEvent(event.event)}</span>
                    <span className="text-xs text-muted-foreground">
                      {event.outcome} · {formatDateTime(Date.parse(event.createdAt))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {user && statusTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setStatusTarget(null)}
          title={`${ACTION_LABELS[statusTarget]} ${user.name}?`}
          description={
            statusTarget === "archived"
              ? "Archiving is permanent: the account can never sign in again. Its history is kept."
              : statusTarget === "active"
                ? "The user will be able to sign in again with their password and authenticator."
                : "The user's sessions are revoked immediately and they cannot sign in until reactivated."
          }
          confirmLabel={ACTION_LABELS[statusTarget]}
          destructive={statusTarget !== "active"}
          reasonLabel="Reason (recorded in the security log)"
          minReason={3}
          onConfirm={changeStatus}
        />
      )}
      {user && (
        <ConfirmDialog
          open={confirmRevoke}
          onOpenChange={setConfirmRevoke}
          title={`Revoke all sessions for ${user.name}?`}
          description="Every device signed in to this account is signed out immediately. The account remains active."
          confirmLabel="Revoke sessions"
          destructive
          onConfirm={revokeSessions}
        />
      )}
      {user && editing && <EditUserDialog user={user} onClose={() => setEditing(false)} onError={onError} />}
    </DetailSheet>
  )
}

function EditUserDialog({
  user,
  onClose,
  onError,
}: {
  user: PortalUser
  onClose: () => void
  onError: (error: ApiError) => boolean
}) {
  const [name, setName] = useState(user.name)
  const [phone, setPhone] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const { run, isPending: pending } = useApiAction([queryKeys.users.all])

  async function submit() {
    const result = await run(() =>
      adminUsersService.update(user.id, {
        ...(name.trim() !== user.name ? { name: name.trim() } : {}),
        ...(phone.trim() ? { phoneNumber: phone.trim() } : {}),
      })
    )
    if (result.ok) {
      toast.add({ title: "Details updated", type: "success" })
      return onClose()
    }
    if (onError(result.error)) return onClose()
    setErrors(result.error.fields ?? {})
    setFormError(result.error.message)
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit account details"
      description="Email address, username and role cannot be changed here."
      submitLabel="Save changes"
      pending={pending}
      error={formError}
      onSubmit={submit}
    >
      <FormGrid>
        <TextField label="Full name" required value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <TextField
          label="New mobile number"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phoneNumber}
          description={`Current: ${user.phoneNumber ?? "none"}. Leave blank to keep it. A changed number becomes unverified.`}
        />
      </FormGrid>
    </FormDialog>
  )
}
