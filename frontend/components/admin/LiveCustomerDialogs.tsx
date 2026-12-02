import { useState, type FormEvent } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { CheckboxField, FormGrid, SelectField, TextareaField, TextField } from "@/components/dashboard/FormFields"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { adminUsersService, describeDelivery } from "@/src/services/admin-users.service"
import type { ApiError, ApiResult } from "@/src/services/api-client"
import {
  ACCOUNT_TYPE_LABELS,
  customerAccountsService as api,
  ID_TYPE_LABELS,
  type CustomerInput,
  type CustomerRecord,
  type IdType,
  type KycRecord,
  type LiveAccountType,
  type PortalUserSummary,
} from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"

/**
 * Live customer mutation dialogs. Every value is validated again on the
 * server; field errors from the API are shown next to their inputs.
 * `onError` handles the step-up (re-authentication) refusal.
 */
type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void; onError: (error: ApiError) => boolean }

const options = <K extends string>(labels: Record<K, string>) => Object.entries<string>(labels).map(([value, label]) => ({ value, label }))

/**
 * Shared submit state as a TanStack mutation: pending flag, form error and
 * per-field errors. Callers invalidate the affected queries in `onDone`.
 */
function useSubmit(onError: DialogProps["onError"]) {
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const mutation = useMutation({ mutationFn: (request: () => Promise<ApiResult<unknown>>) => unwrap(request()) })
  async function submit<T>(request: () => Promise<ApiResult<T>>, onDone: (data: T) => void) {
    setError(null)
    setFields({})
    try {
      onDone((await mutation.mutateAsync(request)) as T)
    } catch (failure) {
      const apiError = apiErrorOf(failure)
      if (onError(apiError)) return
      setError(apiError.message)
      setFields(apiError.fields ?? {})
    }
  }
  const pending = mutation.isPending
  const reset = () => {
    setError(null)
    setFields({})
  }
  return { pending, error, fields, submit, reset }
}

/** Runs `reset` when the dialog opens (state adjusted during render, not in an effect). */
function useOpenReset(open: boolean, reset: () => void) {
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) reset()
  }
}

const prevent = (fn: () => void) => (event?: FormEvent) => {
  event?.preventDefault()
  fn()
}

/* ---------------------------------------------------------------- record -- */

const EMPTY: CustomerInput = { fullName: "", phone: "", email: "", address: "", area: "", occupation: "", dateOfBirth: "", gender: null, category: "individual" }

export function CustomerRecordDialog({ open, onOpenChange, onError, customer, onSaved }: DialogProps & { customer?: CustomerRecord; onSaved: (c: CustomerRecord, message: string) => void }) {
  const [form, setForm] = useState<CustomerInput>(EMPTY)
  const [requestKey, setRequestKey] = useState("")
  const { pending, error, fields, submit, reset } = useSubmit(onError)

  useOpenReset(open, () => {
    reset()
    // A new idempotency key per opened form: double submissions return the first result.
    setRequestKey(crypto.randomUUID())
    setForm(
      customer
        ? {
            fullName: customer.fullName,
            phone: customer.phone,
            email: customer.email ?? "",
            address: customer.address,
            area: customer.area,
            occupation: customer.occupation ?? "",
            dateOfBirth: customer.dateOfBirth ?? "",
            gender: customer.gender ?? null,
            category: customer.category ?? "individual",
          }
        : EMPTY
    )
  })

  const set = <K extends keyof CustomerInput>(key: K, value: CustomerInput[K]) => setForm((f) => ({ ...f, [key]: value }))
  const body = { ...form, dateOfBirth: form.dateOfBirth || null, email: form.email || null, occupation: form.occupation || null }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={customer ? `Edit ${customer.fullName}` : "Register customer"}
      description={customer ? `Reference ${customer.reference}` : "Creates a bank customer record. KYC is recorded and independently reviewed separately; no portal access is created."}
      submitLabel={customer ? "Save changes" : "Register customer"}
      pending={pending}
      error={error}
      onSubmit={prevent(() =>
        customer
          ? submit(() => api.updateCustomer(customer.id, body), (d) => onSaved(d.customer, "Customer details updated"))
          : submit(() => api.createCustomer({ ...body, requestKey }), (d) => onSaved(d.customer, d.duplicate ? "This registration was already saved." : `Registered ${d.customer.reference}`))
      )}
    >
      <FormGrid>
        <TextField label="Full name" required value={form.fullName} onChange={(e) => set("fullName", e.target.value)} error={fields.fullName} autoComplete="off" />
        <TextField label="Mobile number" required value={form.phone} onChange={(e) => set("phone", e.target.value)} error={fields.phone} inputMode="tel" description="Ghanaian mobile number, e.g. 024 123 4567" />
        <TextField label="Email address" type="email" value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} error={fields.email} />
        <TextField label="Community / area" required value={form.area} onChange={(e) => set("area", e.target.value)} error={fields.area} />
        <TextField label="Residential address" required className="sm:col-span-2" value={form.address} onChange={(e) => set("address", e.target.value)} error={fields.address} />
        <TextField label="Occupation" value={form.occupation ?? ""} onChange={(e) => set("occupation", e.target.value)} error={fields.occupation} />
        <TextField label="Date of birth" type="date" value={form.dateOfBirth ?? ""} onChange={(e) => set("dateOfBirth", e.target.value)} error={fields.dateOfBirth} />
        <SelectField label="Gender" value={form.gender ?? ""} placeholder="Not recorded" onChange={(e) => set("gender", (e.target.value || null) as CustomerInput["gender"])} options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }]} error={fields.gender} />
        <SelectField label="Category" required value={form.category} onChange={(e) => set("category", e.target.value as CustomerInput["category"])} options={[{ value: "individual", label: "Individual" }, { value: "group", label: "Group" }, { value: "business", label: "Business" }]} error={fields.category} />
      </FormGrid>
    </FormDialog>
  )
}

/* ------------------------------------------------------------------- KYC -- */

const CHECKLIST: Array<[keyof KycRecord["checklist"], string]> = [
  ["idDocumentRecorded", "Identity document sighted and recorded"],
  ["addressConfirmed", "Residential address confirmed"],
  ["photoOnFile", "Customer photograph on file"],
  ["nextOfKinRecorded", "Next of kin recorded"],
]

export function KycRecordDialog({ open, onOpenChange, onError, customer, kyc, onSaved }: DialogProps & { customer: CustomerRecord; kyc?: KycRecord; onSaved: () => void }) {
  const [idType, setIdType] = useState<IdType>("ghana_card")
  const [idReference, setIdReference] = useState("")
  const [checklist, setChecklist] = useState<KycRecord["checklist"]>({ idDocumentRecorded: false, addressConfirmed: false, photoOnFile: false, nextOfKinRecorded: false })
  const { pending, error, fields, submit, reset } = useSubmit(onError)

  useOpenReset(open, () => {
    reset()
    setIdType(kyc?.idType ?? "ghana_card")
    setIdReference("")
    if (kyc) setChecklist(kyc.checklist)
  })

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Submit KYC for ${customer.fullName}`}
      description="Confirm the details against the uploaded Ghana Card and photograph. Submitting does not verify the customer: an Administrator reviews it."
      submitLabel="Submit for review"
      pending={pending}
      error={error}
      onSubmit={prevent(() => submit(() => api.submitKyc(customer.id, { idType, idReference, ...checklist }), onSaved))}
    >
      <FormGrid>
        <SelectField label="Identification type" required value={idType} onChange={(e) => setIdType(e.target.value as IdType)} options={options(ID_TYPE_LABELS)} error={fields.idType} />
        <TextField
          label="Identification reference"
          required
          value={idReference}
          onChange={(e) => setIdReference(e.target.value)}
          error={fields.idReference}
          autoComplete="off"
          description={kyc?.idReferenceMasked ? `On file: ${kyc.idReferenceMasked}. Re-enter to resubmit.` : "Stored securely and shown masked."}
        />
      </FormGrid>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-medium">Checklist</legend>
        {CHECKLIST.map(([key, label]) => (
          <CheckboxField key={key} label={label} checked={checklist[key]} onCheckedChange={(checked) => setChecklist((c) => ({ ...c, [key]: checked }))} />
        ))}
      </fieldset>
    </FormDialog>
  )
}

export function KycReviewDialog({ open, onOpenChange, onError, customer, decision, onSaved }: DialogProps & { customer: CustomerRecord; decision: "verified" | "rejected"; onSaved: () => void }) {
  const [notes, setNotes] = useState("")
  const { pending, error, fields, submit, reset } = useSubmit(onError)
  useOpenReset(open, () => {
    reset()
    setNotes("")
  })
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${decision === "verified" ? "Verify" : "Reject"} KYC for ${customer.fullName}?`}
      description="Compare the uploaded images with the recorded details. Your decision, name and notes are recorded in the audit trail, and the customer is emailed the outcome."
      submitLabel={decision === "verified" ? "Verify KYC" : "Reject KYC"}
      submitVariant={decision === "rejected" ? "destructive" : "default"}
      pending={pending}
      error={error}
      onSubmit={prevent(() => submit(() => api.reviewKyc(customer.id, decision, notes), onSaved))}
    >
      <TextareaField label="Review notes" required value={notes} onChange={(e) => setNotes(e.target.value)} error={fields.notes} description="At least 3 characters." />
    </FormDialog>
  )
}

/* -------------------------------------------------------------- accounts -- */

export function OpenAccountDialog({ open, onOpenChange, onError, customer, onSaved }: DialogProps & { customer: CustomerRecord; onSaved: (message: string) => void }) {
  const [type, setType] = useState<LiveAccountType>("savings")
  const [nickname, setNickname] = useState("")
  const [requestKey, setRequestKey] = useState("")
  const { pending, error, fields, submit, reset } = useSubmit(onError)
  useOpenReset(open, () => {
    reset()
    setType("savings")
    setNickname("")
    setRequestKey(crypto.randomUUID())
  })
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Open an account for ${customer.fullName}`}
      description="The account number is generated by the server. New accounts open with a zero balance; deposits are recorded through the ledger in a later phase."
      submitLabel="Open account"
      pending={pending}
      error={error}
      onSubmit={prevent(() =>
        submit(() => api.openAccount({ customerId: customer.id, type, nickname: nickname || undefined, requestKey }), (d) =>
          onSaved(d.duplicate ? "This account request was already saved." : `Opened ${d.account.accountNumber}`)
        )
      )}
    >
      <FormGrid>
        <SelectField label="Account type" required value={type} onChange={(e) => setType(e.target.value as LiveAccountType)} options={options(ACCOUNT_TYPE_LABELS)} error={fields.type} />
        <TextField label="Nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} error={fields.nickname} maxLength={60} />
      </FormGrid>
    </FormDialog>
  )
}

/* ---------------------------------------------------- portal & collector -- */

export function LinkPortalDialog({ open, onOpenChange, onError, customer, onSaved }: DialogProps & { customer: CustomerRecord; onSaved: (message: string) => void }) {
  const [mode, setMode] = useState<"existing" | "provision">("existing")
  const [userId, setUserId] = useState("")
  const [username, setUsername] = useState("")
  const { pending, error, fields, submit, reset } = useSubmit(onError)

  useOpenReset(open, () => {
    reset()
    setUserId("")
    setUsername("")
  })
  // Fetched only while the dialog is open; always fresh, since links change availability.
  const candidatesQuery = useQuery({
    queryKey: queryKeys.customers.portalCandidates,
    queryFn: () => unwrap(api.portalCandidates()),
    enabled: open,
    staleTime: 0,
  })
  const candidates: PortalUserSummary[] | null = candidatesQuery.data?.users ?? (candidatesQuery.isError ? [] : null)

  const selected = candidates?.find((c) => c.id === userId)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Portal access for ${customer.fullName}`}
      description="Links one Customer sign-in account to this record. Accounts are never matched automatically, and links cannot be reassigned in this phase. Confirm you have verified the person's identity."
      submitLabel={mode === "existing" ? "Confirm link" : "Provision and link"}
      pending={pending}
      error={error}
      onSubmit={prevent(() =>
        submit(() => api.linkPortal(customer.id, mode === "existing" ? { userId } : { provision: { username } }), (d) =>
          onSaved(d.onboardingEmail ? `Portal account created and linked. ${describeDelivery(d.onboardingEmail).message}` : `Linked to ${d.portalUser.name}`)
        )
      )}
    >
      <SelectField
        label="Method"
        value={mode}
        onChange={(e) => setMode(e.target.value as "existing" | "provision")}
        options={[
          { value: "existing", label: "Link an existing Customer portal account" },
          { value: "provision", label: "Provision a new portal account", disabled: !customer.email },
        ]}
        description={customer.email ? undefined : "Record an email address to provision a new portal account."}
      />
      {mode === "existing" ? (
        <SelectField
          label="Customer portal account"
          required
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder={candidates === null ? "Loading…" : candidates.length ? "Select an account" : "No unlinked Customer accounts"}
          options={(candidates ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.username ?? c.email ?? ""}` }))}
          error={fields.userId}
          description={selected ? `${selected.email ?? ""} · ${selected.onboardingComplete ? "onboarding complete" : "onboarding pending"}` : undefined}
        />
      ) : (
        <TextField
          label="Username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={fields["provision.username"] ?? fields.email}
          description={`An onboarding email goes to ${customer.email ?? "the recorded address"}. The customer sets their own password and must enrol an authenticator.`}
        />
      )}
    </FormDialog>
  )
}

export function AssignCollectorDialog({ open, onOpenChange, onError, customer, onSaved }: DialogProps & { customer: CustomerRecord; onSaved: () => void }) {
  const [collectorId, setCollectorId] = useState("")
  const { pending, error, fields, submit, reset } = useSubmit(onError)
  useOpenReset(open, () => {
    reset()
    setCollectorId(customer.assignedCollectorId ?? "")
  })
  const collectorsQuery = useQuery({
    queryKey: queryKeys.users.collectors,
    queryFn: () => unwrap(adminUsersService.list({ page: 1, pageSize: 100, role: "collector", status: "active" })),
    enabled: open,
  })
  const collectors = collectorsQuery.data?.users ?? (collectorsQuery.isError ? [] : null)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Assign a Collector to ${customer.fullName}`}
      description="Only active Collector accounts can be assigned. The Collector will see this customer's minimal field details."
      submitLabel="Save assignment"
      pending={pending}
      error={error}
      onSubmit={prevent(() => submit(() => api.assignCollector(customer.id, collectorId || null), onSaved))}
    >
      <SelectField
        label="Collector"
        value={collectorId}
        onChange={(e) => setCollectorId(e.target.value)}
        placeholder={collectors === null ? "Loading…" : "Unassigned"}
        options={(collectors ?? []).map((c) => ({ value: c.id, label: c.name }))}
        error={fields.collectorId}
      />
    </FormDialog>
  )
}
