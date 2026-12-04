import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { CircleCheck, Moon, Pencil, ShieldAlert, Trash2, WalletCards } from "lucide-react"

import { StatusChangeDialog, type StatusChangeRequest } from "@/components/admin/StatusChangeDialog"
import { FormDialog } from "@/components/dashboard/FormDialog"
import { TextField } from "@/components/dashboard/FormFields"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { RowActions } from "@/components/dashboard/RowActions"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useLiveList } from "@/hooks/use-live-list"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { formatDate, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_TYPE_LABELS,
  customerAccountsService as api,
  describeNotice,
  type AccountRecord,
  type LiveAccountStatus,
  type LiveAccountType,
} from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"
import type { ApiError } from "@/src/services/api-client"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20
const NEXT: Record<LiveAccountStatus, LiveAccountStatus[]> = {
  active: ["dormant", "suspended", "closed"],
  dormant: ["active", "suspended", "closed"],
  suspended: ["active", "dormant", "closed"],
  closed: [],
}

/**
 * Live bank accounts (Administrators manage status; Bank Officers read).
 * Accounts are opened from the customer record. Balances come from approved
 * ledger postings; pending collections are shown separately and are not
 * until the ledger exists, so none are shown.
 */
export function LiveAccountsPage() {
  const isAdmin = useAuthStore((s) => s.user?.role === "administrator")
  const { handleError } = useReauthentication()
  const [type, setType] = useState<LiveAccountType | "">("")
  const [status, setStatus] = useState<LiveAccountStatus | "">("")
  const [request, setRequest] = useState<StatusChangeRequest | null>(null)
  const [editing, setEditing] = useState<AccountRecord | null>(null)
  const deleteAction = useApiAction([queryKeys.accounts.all, queryKeys.customers.all])

  /** Permanent deletion of an account opened in error (no transactions). */
  function requestDelete(a: AccountRecord) {
    setRequest({
      title: `Delete account ${a.accountNumber}?`,
      description: "This permanently removes an account opened in error. Only accounts without transactions can be deleted; the audit trail is kept.",
      confirmLabel: "Delete account",
      destructive: true,
      run: async (reason) => {
        const result = await deleteAction.run(() => api.deleteAccount(a.id, reason))
        if (result.ok) {
          toast.add({ title: `${a.accountNumber} deleted`, type: "success" })
          return true
        }
        if (!handleError(result.error)) toast.add({ title: "Account not deleted", description: result.error.message, type: "error" })
        return false
      },
    })
  }

  const queryClient = useQueryClient()
  const statusMutation = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: LiveAccountStatus; reason: string }) => unwrap(api.setAccountStatus(id, status, reason)),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.customers.all }),
      ]),
  })
  const list = useLiveList(
    ({ page, search }) => queryKeys.accounts.list({ page, search, type, status }),
    ({ page, search }) => api.listAccounts({ page, pageSize: PAGE_SIZE, search, type: type || undefined, status: status || undefined }),
    (d) => d.accounts,
    `${type}|${status}`
  )
  const { state, reload } = list
  const counts = state.kind === "ready" ? state.counts : {}

  function requestStatus(a: AccountRecord, next: LiveAccountStatus) {
    setRequest({
      title: `Change ${a.accountNumber} to ${ACCOUNT_STATUS_LABELS[next].label.toLowerCase()}?`,
      description: next === "closed" ? "Closing is permanent. The account record is kept." : next === "active" ? "Requires the customer to be active." : "The account record and history are kept.",
      confirmLabel: "Change status",
      destructive: next !== "active",
      run: async (reason) => {
        try {
          const data = await statusMutation.mutateAsync({ id: a.id, status: next, reason })
          toast.add({ title: "Account status updated", description: describeNotice(data.notifications), type: "success" })
          return true
        } catch (error) {
          const apiError = apiErrorOf(error)
          if (!handleError(apiError)) toast.add({ title: "Status not changed", description: apiError.message, type: "error" })
          return false
        }
      },
    })
  }

  return (
    <>
      <PageHeader
        title={isAdmin ? "Account Management" : "Customer Accounts"}
        description={`Savings, Current and Susu accounts. ${isAdmin ? "Open accounts from a verified, active customer's record. " : ""}Balances come from approved ledger postings only.`}
      />
      {state.kind === "ready" && (
        <StatGrid>
          <StatCard icon={WalletCards} label="Accounts" value={Object.values(counts).reduce((x, y) => x + y, 0)} />
          <StatCard icon={CircleCheck} accent="success" label="Active" value={counts.active ?? 0} />
          <StatCard icon={Moon} accent="info" label="Dormant" value={counts.dormant ?? 0} />
          <StatCard icon={ShieldAlert} accent="warning" label="Suspended" value={counts.suspended ?? 0} />
        </StatGrid>
      )}

      <section aria-label="Account list" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Account number, customer name or reference" />
          <SelectFilter label="Type" value={type} onChange={(v) => setType(v as LiveAccountType | "")} options={Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label }))} allLabel="All types" />
          <SelectFilter label="Status" value={status} onChange={(v) => setStatus(v as LiveAccountStatus | "")} options={Object.entries(ACCOUNT_STATUS_LABELS).map(([value, l]) => ({ value, label: l.label }))} allLabel="All statuses" />
        </div>
        <LiveListStatus state={state} noun="accounts" icon={WalletCards} emptyDescription="Adjust the filters. Accounts are opened from a customer record." onRetry={reload} />
        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Account</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead className="hidden md:table-cell">Type</TableHead>
                    <TableHead className="hidden lg:table-cell">Opened</TableHead>
                    <TableHead className="hidden lg:table-cell">Balance</TableHead>
                    <TableHead>Status</TableHead>
                    {isAdmin && <TableHead>Change</TableHead>}
                    {isAdmin && (
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <span className="font-mono text-xs">{a.accountNumber}</span>
                        {a.nickname && <span className="block text-xs text-muted-foreground">{a.nickname}</span>}
                      </TableCell>
                      <TableCell>
                        {a.customerName}
                        <span className="block font-mono text-xs text-muted-foreground">{a.customerReference}</span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{ACCOUNT_TYPE_LABELS[a.type]}</TableCell>
                      <TableCell className="hidden lg:table-cell">{a.openedOn ? formatDate(Date.parse(a.openedOn)) : "—"}</TableCell>
                      <TableCell className="hidden tabular-nums lg:table-cell">
                        {a.balancePesewas === undefined ? "—" : formatGhs(a.balancePesewas)}
                        {a.pendingPesewas ? <span className="block text-xs text-muted-foreground">{formatGhs(a.pendingPesewas)} pending</span> : null}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={ACCOUNT_STATUS_LABELS[a.status]} />
                      </TableCell>
                      {isAdmin && (
                        <TableCell>
                          {NEXT[a.status].length > 0 && (
                            <NativeSelect aria-label={`Change status of ${a.accountNumber}`} value="" onChange={(e) => e.target.value && requestStatus(a, e.target.value as LiveAccountStatus)} className="[&>select]:h-8">
                              <NativeSelectOption value="">Select…</NativeSelectOption>
                              {NEXT[a.status].map((s) => (
                                <NativeSelectOption key={s} value={s} disabled={s === "active" && a.customerStatus !== "active"}>
                                  {ACCOUNT_STATUS_LABELS[s].label}
                                  {s === "active" && a.customerStatus !== "active" ? " (customer not active)" : ""}
                                </NativeSelectOption>
                              ))}
                            </NativeSelect>
                          )}
                        </TableCell>
                      )}
                      {isAdmin && (
                        <TableCell className="text-right">
                          <RowActions
                            label={a.accountNumber}
                            actions={[
                              { label: "Edit nickname", icon: Pencil, onSelect: () => setEditing(a), disabled: a.status === "closed" },
                              { label: "Delete account", icon: Trash2, onSelect: () => requestDelete(a), destructive: true, separated: true },
                            ]}
                          />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="accounts" onPage={list.setPage} />
          </>
        )}
      </section>
      <StatusChangeDialog request={request} onClose={() => setRequest(null)} />
      {editing && <EditNicknameDialog account={editing} onClose={() => setEditing(null)} onError={handleError} />}
    </>
  )
}

/** Edits the only changeable account detail; number, owner, type and currency are fixed. */
function EditNicknameDialog({ account, onClose, onError }: { account: AccountRecord; onClose: () => void; onError: (error: ApiError) => boolean }) {
  const [nickname, setNickname] = useState(account.nickname ?? "")
  const [error, setError] = useState<string | null>(null)
  const { run, isPending } = useApiAction([queryKeys.accounts.all, queryKeys.customers.all])

  async function submit() {
    const result = await run(() => api.updateAccount(account.id, nickname.trim()))
    if (result.ok) {
      toast.add({ title: "Account updated", type: "success" })
      return onClose()
    }
    if (onError(result.error)) return
    setError(result.error.message)
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Edit ${account.accountNumber}`}
      description="Only the nickname can be changed. The account number, owner, type, currency and balance are fixed."
      submitLabel="Save"
      pending={isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <TextField label="Nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={60} placeholder="e.g. School fees" />
    </FormDialog>
  )
}
