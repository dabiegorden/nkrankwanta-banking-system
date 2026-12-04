import { useCallback, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BadgeCheck, Ban, FileCheck2, KeyRound, Pencil, Trash2, UserCog, WalletCards, XCircle } from "lucide-react"

import { AssignCollectorDialog, CustomerRecordDialog, KycRecordDialog, KycReviewDialog, LinkPortalDialog, OpenAccountDialog } from "@/components/admin/LiveCustomerDialogs"
import { KycDocuments } from "@/components/admin/KycDocuments"
import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { formatDate, formatDateTime } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiError } from "@/src/services/api-client"
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_TYPE_LABELS,
  CUSTOMER_STATUS_LABELS,
  customerAccountsService as api,
  describeNotice,
  ID_TYPE_LABELS,
  KYC_STATUS_LABELS,
  type CustomerDetails,
  type LiveCustomerStatus,
} from "@/src/services/customer-accounts.service"
import { adminUsersService } from "@/src/services/admin-users.service"
import { queryKeys } from "@/src/services/query-keys"
import type { UserRole } from "@/src/types/auth.types"

const NEXT_STATUSES: Record<LiveCustomerStatus, LiveCustomerStatus[]> = {
  pending_kyc: ["active", "inactive", "archived"],
  active: ["inactive", "archived"],
  inactive: ["active", "archived"],
  archived: [],
}

type Dialog = "edit" | "kyc" | "verify" | "reject" | "account" | "portal" | "collector" | null

/**
 * Live customer record. What is shown and which actions appear follow the
 * role; the server enforces the same rules (and Collectors only ever receive
 * minimal fields for their assigned customers).
 */
export function LiveCustomerSheet({
  customerId,
  role,
  currentUserId,
  onClose,
  onError,
}: {
  customerId: string | null
  role: UserRole
  currentUserId: string
  onClose: () => void
  onError: (error: ApiError) => boolean
}) {
  const [dialog, setDialog] = useState<Dialog>(null)
  const [statusRequest, setStatusRequest] = useState<StatusChangeRequest | null>(null)
  const isAdmin = role === "administrator"
  const queryClient = useQueryClient()

  // Cached per customer; refetches in the background keep the current data visible.
  const query = useQuery({
    queryKey: queryKeys.customers.detail(customerId ?? ""),
    queryFn: () => unwrap(api.getCustomer(customerId ?? "")),
    enabled: customerId !== null,
  })
  const details: CustomerDetails | null | "error" = query.data ?? (query.isError ? "error" : null)

  /** Refreshes this record, every customer list and the account lists. */
  const refresh = useCallback(
    () =>
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.customers.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all }),
      ]),
    [queryClient]
  )
  const portalAction = useApiAction([queryKeys.customers.all, queryKeys.users.all])
  const deleteAction = useApiAction([queryKeys.customers.all, queryKeys.accounts.all])
  const statusMutation = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: LiveCustomerStatus; reason: string }) => unwrap(api.setCustomerStatus(id, status, reason)),
    onSuccess: refresh,
  })

  const done = (message: string) => {
    setDialog(null)
    toast.add({ title: message, type: "success" })
    refresh()
  }

  const loaded = details && details !== "error" ? details : null
  const c = loaded?.customer
  const kyc = loaded?.kyc

  function requestStatus(next: LiveCustomerStatus) {
    if (!c) return
    setStatusRequest({
      title: `Change ${c.fullName} to ${CUSTOMER_STATUS_LABELS[next].label.toLowerCase()}?`,
      description:
        next === "active"
          ? "Requires independently verified KYC. Customer status is separate from portal sign-in access."
          : next === "archived"
            ? "Archiving is permanent. All bank accounts must be closed first."
            : "Blocks new accounts and account activation. To suspend, suspend the bank accounts or the portal sign-in instead.",
      confirmLabel: "Change status",
      destructive: next !== "active",
      run: async (reason) => {
        try {
          const data = await statusMutation.mutateAsync({ id: c.id, status: next, reason })
          toast.add({ title: "Customer status updated", description: describeNotice(data.notifications), type: "success" })
          return true
        } catch (error) {
          const apiError = apiErrorOf(error)
          if (!onError(apiError)) toast.add({ title: "Status not changed", description: apiError.message, type: "error" })
          return false
        }
      },
    })
  }

  /** Portal sign-in suspension (an account action; the customer record is unchanged). */
  function requestPortalStatus(next: "active" | "suspended") {
    const portal = loaded?.portalUser
    if (!portal) return
    setStatusRequest({
      title: next === "suspended" ? `Suspend ${portal.name}'s portal sign-in?` : `Reactivate ${portal.name}'s portal sign-in?`,
      description:
        next === "suspended"
          ? "The customer is signed out immediately and cannot sign in until reactivated. Their customer record and bank accounts are unchanged."
          : "The customer will be able to sign in again with their password and authenticator.",
      confirmLabel: next === "suspended" ? "Suspend sign-in" : "Reactivate sign-in",
      destructive: next === "suspended",
      run: async (reason) => {
        const result = await portalAction.run(() => adminUsersService.setStatus(portal.id, next, reason))
        if (result.ok) {
          toast.add({ title: next === "suspended" ? "Portal sign-in suspended" : "Portal sign-in reactivated", type: "success" })
          return true
        }
        if (!onError(result.error)) toast.add({ title: "Sign-in status not changed", description: result.error.message, type: "error" })
        return false
      },
    })
  }

  /** Permanent deletion of a record made in error (only while it has no bank accounts). */
  function requestDelete() {
    if (!c) return
    setStatusRequest({
      title: `Delete ${c.fullName} (${c.reference})?`,
      description:
        "This permanently removes a customer record created in error, including its KYC details and images. The audit trail is kept. Customers with bank accounts must be archived instead.",
      confirmLabel: "Delete customer",
      destructive: true,
      run: async (reason) => {
        const result = await deleteAction.run(() => api.deleteCustomer(c.id, reason))
        if (result.ok) {
          toast.add({ title: `${c.reference} deleted`, type: "success" })
          onClose()
          return true
        }
        if (!onError(result.error)) toast.add({ title: "Customer not deleted", description: result.error.message, type: "error" })
        return false
      },
    })
  }

  // KYC roles: Bank Officers capture details and documents; Administrators verify or reject.
  const kycVerified = kyc?.status === "verified"
  const canCapture = role === "bank_officer" && c?.status !== "archived" && !!kyc && !kycVerified
  const canReview = kyc?.status === "submitted" && isAdmin
  const ownSubmission = kyc?.submittedBy === currentUserId
  const documents = loaded?.documents ?? []
  const editable = isAdmin && c && c.status !== "archived"

  return (
    <>
      <DetailSheet
        open={customerId !== null}
        onClose={onClose}
        size="lg"
        title={c?.fullName ?? "Customer"}
        description={c ? `${c.reference} · ${c.area}${c.createdAt ? ` · registered ${formatDate(Date.parse(c.createdAt))}` : ""}` : undefined}
        badges={c && <StatusBadge status={CUSTOMER_STATUS_LABELS[c.status]} />}
        actions={
          editable && (
            <>
              <Button variant="secondary" onClick={() => setDialog("edit")}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              <Button variant="secondary" onClick={() => setDialog("collector")}>
                <UserCog aria-hidden="true" /> Collector
              </Button>
              <Button onClick={() => setDialog("account")} disabled={c.status !== "active" || kyc?.status !== "verified"}>
                <WalletCards aria-hidden="true" /> Open account
              </Button>
              {loaded?.accounts.length === 0 && (
                <Button variant="destructive" onClick={requestDelete}>
                  <Trash2 aria-hidden="true" /> Delete
                </Button>
              )}
            </>
          )
        }
      >
        {details === null && <Skeleton className="h-48 w-full" />}
        {details === "error" && <RecordNotFound label="Customer" />}
        {c && (
          <div className="flex flex-col gap-4">
            <SectionCard title="Customer details" headingLevel={3}>
              <DetailList
                items={[
                  { label: "Phone", value: c.phone },
                  ...(c.email !== undefined ? [{ label: "Email", value: c.email ?? "—" }] : []),
                  { label: "Address", value: c.address, wide: true },
                  ...(c.occupation !== undefined ? [{ label: "Occupation", value: c.occupation ?? "—" }] : []),
                  ...(c.category ? [{ label: "Category", value: c.category[0].toUpperCase() + c.category.slice(1) }] : []),
                  ...(c.dateOfBirth !== undefined ? [{ label: "Date of birth", value: c.dateOfBirth ? formatDate(Date.parse(c.dateOfBirth)) : "—" }] : []),
                  ...(c.assignedCollectorName !== undefined ? [{ label: "Collector", value: c.assignedCollectorName ?? "Unassigned" }] : []),
                ]}
              />
              {isAdmin && NEXT_STATUSES[c.status].length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <label htmlFor="customer-status" className="text-sm text-muted-foreground">
                    Change status
                  </label>
                  <NativeSelect id="customer-status" value="" onChange={(e) => e.target.value && requestStatus(e.target.value as LiveCustomerStatus)} className="[&>select]:h-8">
                    <NativeSelectOption value="">Select…</NativeSelectOption>
                    {NEXT_STATUSES[c.status].map((s) => (
                      <NativeSelectOption key={s} value={s} disabled={s === "active" && !kycVerified}>
                        {CUSTOMER_STATUS_LABELS[s].label}
                        {s === "active" && !kycVerified ? " (needs verified KYC)" : ""}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  {!kycVerified && NEXT_STATUSES[c.status].includes("active") && (
                    <p className="w-full text-xs text-muted-foreground">
                      To activate: a Bank Officer uploads the Ghana Card and passport photo and submits the KYC; then an Administrator verifies it.
                    </p>
                  )}
                </div>
              )}
            </SectionCard>

            {kyc && (
              <SectionCard
                title="KYC"
                headingLevel={3}
                icon={FileCheck2}
                action={<StatusBadge status={KYC_STATUS_LABELS[kyc.status]} />}
              >
                <DetailList
                  items={[
                    { label: "Identification", value: kyc.idType ? `${ID_TYPE_LABELS[kyc.idType]} ${kyc.idReferenceMasked ?? ""}` : "Not recorded" },
                    { label: "Checklist", value: `${Object.values(kyc.checklist).filter(Boolean).length} of 4 items` },
                    { label: "Recorded by", value: kyc.submittedByName ? `${kyc.submittedByName}${kyc.submittedAt ? ` · ${formatDateTime(Date.parse(kyc.submittedAt))}` : ""}` : "—" },
                    { label: "Reviewed by", value: kyc.reviewedByName ? `${kyc.reviewedByName}${kyc.reviewedAt ? ` · ${formatDateTime(Date.parse(kyc.reviewedAt))}` : ""}` : "—" },
                    ...(kyc.reviewNotes ? [{ label: "Review notes", value: kyc.reviewNotes, wide: true }] : []),
                  ]}
                />
                <div className="mt-4">
                  <KycDocuments customerId={c.id} documents={documents} canUpload={canCapture} onUploaded={refresh} onError={onError} />
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Bank Officers upload documents and submit the KYC; Administrators compare the images with the details and verify or reject. The customer is emailed the outcome. Documents are not checked against any government database.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {canCapture && (
                    <Button size="sm" variant="secondary" onClick={() => setDialog("kyc")} disabled={documents.length < 3}>
                      {kyc.status === "submitted" ? "Update and resubmit KYC" : "Submit KYC for review"}
                    </Button>
                  )}
                  {canCapture && documents.length < 3 && <p className="w-full text-xs text-muted-foreground">Upload all three images before submitting.</p>}
                  {role === "bank_officer" && kyc.status === "submitted" && <p className="w-full text-xs text-muted-foreground">Awaiting Administrator review.</p>}
                  {canReview && (
                    <>
                      <Button size="sm" onClick={() => setDialog("verify")} disabled={ownSubmission}>
                        <BadgeCheck aria-hidden="true" /> Verify
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setDialog("reject")} disabled={ownSubmission}>
                        <XCircle aria-hidden="true" /> Reject
                      </Button>
                      {ownSubmission && <p className="w-full text-xs text-muted-foreground">You submitted this KYC, so another Administrator must review it.</p>}
                    </>
                  )}
                </div>
              </SectionCard>
            )}

            <SectionCard title={`Bank accounts (${loaded.accounts.length})`} headingLevel={3} icon={WalletCards}>
              {loaded.accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">No accounts yet.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {loaded.accounts.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span>
                        <span className="font-mono">{a.accountNumber}</span> · {ACCOUNT_TYPE_LABELS[a.type]}
                        {a.nickname ? ` · ${a.nickname}` : ""}
                      </span>
                      <StatusBadge status={ACCOUNT_STATUS_LABELS[a.status]} />
                    </li>
                  ))}
                </ul>
              )}
              {role !== "collector" && <p className="mt-3 text-xs text-muted-foreground">Balances come from approved ledger postings; pending collections never change them.</p>}
            </SectionCard>

            {loaded.portalUser !== undefined && (
              <SectionCard title="Portal access" headingLevel={3} icon={KeyRound}>
                {loaded.portalUser ? (
                  <DetailList
                    items={[
                      { label: "Linked account", value: `${loaded.portalUser.name} · ${loaded.portalUser.username ?? ""}` },
                      { label: "Onboarding", value: loaded.portalUser.onboardingComplete ? "Complete" : "Pending (email verification and authenticator)" },
                      { label: "Sign-in status", value: loaded.portalUser.status === "suspended" ? "Suspended" : loaded.portalUser.status === "active" ? "Active" : loaded.portalUser.status },
                    ]}
                  />
                ) : null}
                {loaded.portalUser && isAdmin && (loaded.portalUser.status === "active" || loaded.portalUser.status === "suspended") && (
                  <div className="mt-3">
                    {loaded.portalUser.status === "active" ? (
                      <Button size="sm" variant="destructive" onClick={() => requestPortalStatus("suspended")}>
                        <Ban aria-hidden="true" /> Suspend sign-in
                      </Button>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => requestPortalStatus("active")}>
                        <KeyRound aria-hidden="true" /> Reactivate sign-in
                      </Button>
                    )}
                  </div>
                )}
                {!loaded.portalUser && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-muted-foreground">No portal access. The customer cannot sign in.</p>
                    {editable && (
                      <Button size="sm" variant="secondary" onClick={() => setDialog("portal")}>
                        Link portal account
                      </Button>
                    )}
                  </div>
                )}
              </SectionCard>
            )}

            {loaded.events && (
              <SectionCard title="Audit trail" headingLevel={3}>
                {loaded.events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No events.</p>
                ) : (
                  <ol className="flex flex-col gap-2 text-sm">
                    {loaded.events.map((e) => (
                      <li key={e.id} className="flex flex-wrap justify-between gap-2">
                        <span>
                          {e.action.replace(/[._]/g, " ")} · {e.actorName ?? e.actorRole}
                          {e.result !== "success" && <span className="text-warning"> ({e.result})</span>}
                        </span>
                        <time className="text-muted-foreground" dateTime={e.createdAt}>
                          {formatDateTime(Date.parse(e.createdAt))}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </SectionCard>
            )}
          </div>
        )}
      </DetailSheet>

      {c && (
        <>
          <CustomerRecordDialog open={dialog === "edit"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} onSaved={(_, m) => done(m)} />
          <KycRecordDialog open={dialog === "kyc"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} kyc={kyc} onSaved={() => done("KYC submitted for Administrator review")} />
          <KycReviewDialog open={dialog === "verify" || dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} decision={dialog === "reject" ? "rejected" : "verified"} onSaved={() => done("KYC review recorded")} />
          <OpenAccountDialog open={dialog === "account"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} onSaved={done} />
          <LinkPortalDialog open={dialog === "portal"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} onSaved={done} />
          <AssignCollectorDialog open={dialog === "collector"} onOpenChange={(o) => !o && setDialog(null)} onError={onError} customer={c} onSaved={() => done("Collector assignment saved")} />
        </>
      )}
      <StatusChangeDialog request={statusRequest} onClose={() => setStatusRequest(null)} />
    </>
  )
}
