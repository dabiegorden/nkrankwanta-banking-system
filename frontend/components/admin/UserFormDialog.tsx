import { useState } from "react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { SERVICE_AREAS } from "@/lib/banking-labels"
import { ROLE_CONFIG } from "@/lib/roles"
import { useBankingData } from "@/src/stores/bankingStore"
import type { CreateUserInput, StaffUser } from "@/src/types/banking.types"

type StaffRole = CreateUserInput["role"]

const BRANCHES = ["Nkrankwanta Main Branch (Demo)", "Market Agency (Demo)"]
const DEFAULT_DEPARTMENT: Record<StaffRole, string> = {
  administrator: "Administration",
  bank_officer: "Banking Operations",
  collector: "Field Operations",
}

type FormState = {
  displayName: string
  username: string
  email: string
  phone: string
  role: StaffRole
  department: string
  area: string
  branch: string
}

/**
 * Creates or edits a staff directory record. Creating a record never creates
 * a sign-in account; sign-in provisioning belongs to the backend phase.
 */
export function UserFormDialog({
  open,
  onOpenChange,
  user,
  presetRole,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Present when editing. */
  user?: StaffUser
  /** Fixes the role, e.g. on the Collectors page. */
  presetRole?: StaffRole
  onSaved?: (user: StaffUser) => void
}) {
  return open ? <UserForm onOpenChange={onOpenChange} user={user} presetRole={presetRole} onSaved={onSaved} /> : null
}

function UserForm({
  onOpenChange,
  user,
  presetRole,
  onSaved,
}: {
  onOpenChange: (open: boolean) => void
  user?: StaffUser
  presetRole?: StaffRole
  onSaved?: (user: StaffUser) => void
}) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const editing = !!user
  const collector = user ? data.collectors.find((c) => c.userId === user.id) : undefined
  const officer = user ? data.officers.find((o) => o.userId === user.id) : undefined
  const initialRole: StaffRole = (user?.role !== "customer" ? user?.role : undefined) ?? presetRole ?? "bank_officer"

  const [form, setForm] = useState<FormState>({
    displayName: user?.displayName ?? "",
    username: user?.username ?? "",
    email: user?.email ?? "",
    phone: user?.phone ?? "",
    role: initialRole,
    department: user?.department ?? DEFAULT_DEPARTMENT[initialRole],
    area: collector?.area ?? "",
    branch: officer?.branch ?? BRANCHES[0],
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  async function submit() {
    const payload = {
      displayName: form.displayName,
      email: form.email,
      phone: form.phone,
      department: form.department,
      area: form.role === "collector" ? form.area : undefined,
      branch: form.role === "bank_officer" ? form.branch : undefined,
    }
    const result = user
      ? await run((s) => s.updateUser(user.id, payload), `${form.displayName} updated`, { toastError: false })
      : await run(
          (s) => s.createUser({ ...payload, username: form.username, role: form.role }),
          { title: `${ROLE_CONFIG[form.role].label} record created`, description: "Directory record only — no sign-in account was created." },
          { toastError: false }
        )
    if (result.ok) {
      // Close first so a follow-up navigation (opening the saved record) is the last one applied.
      onOpenChange(false)
      onSaved?.(result.data)
    } else {
      setErrors(result.error.fields ?? {})
      setFormError(result.error.message)
    }
  }

  const roleLabel = presetRole ? ROLE_CONFIG[presetRole].label.toLowerCase() : "user"

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${user.displayName}` : `Add ${roleLabel}`}
      description={editing ? "Update directory details. Username and role cannot be changed here." : "Fields marked * are required."}
      submitLabel={editing ? "Save changes" : `Create ${roleLabel}`}
      pending={pending}
      error={formError}
      onSubmit={submit}
      size="lg"
    >
      {!editing && (
        <DemoNotice title="Directory record only">
          This creates a fictional staff record. It does not create a sign-in account; sign-in provisioning is handled by the backend in a later phase.
        </DemoNotice>
      )}
      <FormGrid>
        <TextField label="Full name" required value={form.displayName} onChange={(e) => set("displayName", e.target.value)} error={errors.displayName} autoComplete="off" />
        <TextField
          label="Username"
          required={!editing}
          value={form.username}
          onChange={(e) => set("username", e.target.value.toLowerCase())}
          error={errors.username}
          disabled={editing}
          description={editing ? "Usernames are permanent identifiers." : "Lowercase letters, numbers, dots, dashes or underscores."}
          autoComplete="off"
        />
        <TextField label="Email" required type="email" value={form.email} onChange={(e) => set("email", e.target.value)} error={errors.email} description="Use a reserved example.com address." autoComplete="off" />
        <TextField label="Phone" required type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} error={errors.phone} placeholder="+233 20 000 0000" autoComplete="off" />
        <SelectField
          label="Role"
          required
          value={form.role}
          disabled={editing || !!presetRole}
          onChange={(e) => {
            const role = e.target.value as StaffRole
            setForm((f) => ({ ...f, role, department: DEFAULT_DEPARTMENT[role] }))
          }}
          options={(["administrator", "bank_officer", "collector"] as const).map((r) => ({ value: r, label: ROLE_CONFIG[r].label }))}
          error={errors.role}
          description={editing ? "Role changes require backend provisioning." : undefined}
        />
        <TextField label="Department" required value={form.department} onChange={(e) => set("department", e.target.value)} error={errors.department} />
        {form.role === "collector" && (
          <SelectField
            label="Service area"
            required
            value={form.area}
            onChange={(e) => set("area", e.target.value)}
            options={SERVICE_AREAS.map((a) => ({ value: a, label: a }))}
            placeholder="Select an area"
            error={errors.area}
          />
        )}
        {form.role === "bank_officer" && (
          <SelectField label="Branch" required value={form.branch} onChange={(e) => set("branch", e.target.value)} options={BRANCHES.map((b) => ({ value: b, label: b }))} error={errors.branch} />
        )}
      </FormGrid>
    </FormDialog>
  )
}
