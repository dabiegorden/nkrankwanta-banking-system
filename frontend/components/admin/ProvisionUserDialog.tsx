import { useState } from "react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { ROLE_CONFIG } from "@/lib/roles"
import { useApiAction } from "@/hooks/use-api-action"
import { queryKeys } from "@/src/services/query-keys"
import { adminUsersService, type EmailDelivery, type PortalUser, type ProvisionableRole } from "@/src/services/admin-users.service"
import type { ApiError } from "@/src/services/api-client"

const ROLES: ProvisionableRole[] = ["bank_officer", "collector", "customer"]
const EMPTY = { name: "", email: "", username: "", phoneNumber: "" }

/**
 * Provisions a portal account. No password is set or shown: the user
 * receives an onboarding email and sets their own password through the
 * verified recovery flow, then enrolls an authenticator.
 */
export function ProvisionUserDialog({
  open,
  onOpenChange,
  defaultRole,
  onCreated,
  onError,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultRole?: ProvisionableRole
  onCreated: (user: PortalUser, delivery: EmailDelivery) => void
  /** Session-level errors (e.g. re-authentication) handled by the caller. */
  onError: (error: ApiError) => boolean
}) {
  const [values, setValues] = useState(EMPTY)
  const [role, setRole] = useState<ProvisionableRole>(defaultRole ?? "bank_officer")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  // New accounts refresh the user lists and the portal-link candidates.
  const { run, isPending: pending } = useApiAction([queryKeys.users.all, queryKeys.customers.portalCandidates])

  const set = (key: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [key]: event.target.value }))

  function close(next: boolean) {
    if (!next) {
      setValues(EMPTY)
      setErrors({})
      setFormError(null)
      setRole(defaultRole ?? "bank_officer")
    }
    onOpenChange(next)
  }

  async function submit() {
    const found: Record<string, string> = {}
    if (values.name.trim().length < 2) found.name = "Enter the user's full name."
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) found.email = "Enter a valid email address."
    if (!/^[a-zA-Z0-9_.]{3,30}$/.test(values.username.trim())) found.username = "Use 3–30 letters, numbers, underscores or dots."
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    const result = await run(() =>
      adminUsersService.provision({
        name: values.name.trim(),
        email: values.email.trim(),
        username: values.username.trim(),
        role,
        ...(values.phoneNumber.trim() ? { phoneNumber: values.phoneNumber.trim() } : {}),
      })
    )
    if (result.ok) {
      onCreated(result.data.user, result.data.onboardingEmail)
      close(false)
      return
    }
    if (onError(result.error)) return close(false)
    setErrors(result.error.fields ?? {})
    setFormError(result.error.message)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title="Provision portal account"
      description="Creates a sign-in identity only. Banking records (customer profile, accounts, assignments) are linked in a later phase."
      submitLabel="Create account"
      pendingLabel="Creating…"
      pending={pending}
      error={formError}
      onSubmit={submit}
    >
      <FormGrid>
        <TextField label="Full name" required value={values.name} onChange={set("name")} error={errors.name} autoComplete="off" />
        <SelectField
          label="Role"
          required
          value={role}
          onChange={(event) => setRole(event.target.value as ProvisionableRole)}
          options={ROLES.map((value) => ({ value, label: ROLE_CONFIG[value].label }))}
          error={errors.role}
          description="Additional Administrators can only be created through the server bootstrap procedure."
        />
        <TextField label="Email address" type="email" required value={values.email} onChange={set("email")} error={errors.email} autoComplete="off" />
        <TextField label="Username" required value={values.username} onChange={set("username")} error={errors.username} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <TextField
          label="Mobile number (optional)"
          type="tel"
          value={values.phoneNumber}
          onChange={set("phoneNumber")}
          error={errors.phoneNumber}
          description="Ghanaian mobile number. It stays unverified until phone verification is introduced."
        />
      </FormGrid>
    </FormDialog>
  )
}
