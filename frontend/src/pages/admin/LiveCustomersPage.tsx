import { useCallback, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { BookUser, CircleCheck, FileClock, UserMinus, UserPlus } from "lucide-react"

import { CustomerRecordDialog } from "@/components/admin/LiveCustomerDialogs"
import { LiveCustomerSheet } from "@/components/admin/LiveCustomerSheet"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useLiveList } from "@/hooks/use-live-list"
import { useViewParam } from "@/hooks/use-view-param"
import { useReauthentication } from "@/hooks/use-reauthentication"
import type { ApiError } from "@/src/services/api-client"
import {
  CUSTOMER_STATUS_LABELS,
  customerAccountsService as api,
  KYC_STATUS_LABELS,
  type KycStatus,
  type LiveCustomerStatus,
} from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

const PAGE_SIZE = 20
const options = <K extends string>(labels: Record<K, { label: string }>) => Object.entries<{ label: string }>(labels).map(([value, l]) => ({ value, label: l.label }))

const COPY = {
  administrator: { title: "Customer Management", description: "Bank customer records, KYC review, Collector allocation, portal access and accounts. Every change is recorded in the banking audit trail." },
  bank_officer: { title: "Customer Records", description: "Customer records and KYC submissions awaiting independent review." },
  collector: { title: "Assigned Customers", description: "Customers assigned to you for field work. Collection recording is connected in a later phase." },
} as const

/**
 * Live customer directory for Administrators, Bank Officers and Collectors.
 * Paging, search and filters run on the server, which also limits Collectors
 * to their assigned customers.
 */
export function LiveCustomersPage() {
  const user = useAuthStore((s) => s.user)
  const role = user?.role === "administrator" || user?.role === "bank_officer" ? user.role : "collector"
  const isStaffOffice = role !== "collector"
  const { handleError } = useReauthentication()
  const [status, setStatus] = useState<LiveCustomerStatus | "">("")
  const [kycStatus, setKycStatus] = useState<KycStatus | "">("")
  const [creating, setCreating] = useState(false)
  // Kept in ?view= so global search, notifications and links open the record directly.
  const [selected, setSelected, closeSelected] = useViewParam()

  const queryClient = useQueryClient()
  const list = useLiveList(
    ({ page, search }) => queryKeys.customers.list({ page, search, status, kycStatus }),
    ({ page, search }) => api.listCustomers({ page, pageSize: PAGE_SIZE, search, status: status || undefined, kycStatus: kycStatus || undefined }),
    (d) => d.customers,
    `${status}|${kycStatus}`
  )
  const { state, reload } = list
  const onError = useCallback((error: ApiError) => handleError(error), [handleError])
  const counts = state.kind === "ready" ? state.counts : {}
  const total = Object.values(counts).reduce((a, b) => a + b, 0)

  return (
    <>
      <PageHeader
        title={COPY[role].title}
        description={COPY[role].description}
        actions={
          role === "administrator" && (
            <Button size="lg" onClick={() => setCreating(true)}>
              <UserPlus aria-hidden="true" /> Register customer
            </Button>
          )
        }
      />

      {state.kind === "ready" && (
        <StatGrid>
          <StatCard icon={BookUser} label={role === "collector" ? "Assigned" : "Customers"} value={total} />
          <StatCard icon={CircleCheck} accent="success" label="Active" value={counts.active ?? 0} />
          <StatCard icon={FileClock} accent="info" label="KYC pending" value={counts.pending_kyc ?? 0} />
          <StatCard icon={UserMinus} accent="warning" label="Inactive" value={counts.inactive ?? 0} />
        </StatGrid>
      )}

      <section aria-label="Customer list" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder={isStaffOffice ? "Name, reference, phone or email" : "Name, reference or phone"} />
          <SelectFilter label="Status" value={status} onChange={(v) => setStatus(v as LiveCustomerStatus | "")} options={options(CUSTOMER_STATUS_LABELS)} allLabel="All statuses" />
          {isStaffOffice && <SelectFilter label="KYC" value={kycStatus} onChange={(v) => setKycStatus(v as KycStatus | "")} options={options(KYC_STATUS_LABELS)} allLabel="All KYC" />}
        </div>

        <LiveListStatus
          state={state}
          noun="customers"
          icon={BookUser}
          emptyDescription={role === "collector" ? "No customers are assigned to you that match." : "Adjust the filters, or register a customer."}
          onRetry={reload}
        />

        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="hidden sm:table-cell">Reference</TableHead>
                    <TableHead className="hidden md:table-cell">Area</TableHead>
                    {isStaffOffice && <TableHead className="hidden lg:table-cell">Collector</TableHead>}
                    {isStaffOffice && <TableHead>KYC</TableHead>}
                    <TableHead className="hidden md:table-cell text-right">Accounts</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <PersonCell name={c.fullName} detail={c.phone} accent="violet" />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs sm:table-cell">{c.reference}</TableCell>
                      <TableCell className="hidden md:table-cell">{c.area}</TableCell>
                      {isStaffOffice && <TableCell className="hidden text-subtle-foreground lg:table-cell">{c.assignedCollectorName ?? "Unassigned"}</TableCell>}
                      {isStaffOffice && <TableCell>{c.kycStatus && <StatusBadge status={KYC_STATUS_LABELS[c.kycStatus]} />}</TableCell>}
                      <TableCell className="hidden text-right tabular-nums md:table-cell">{c.accountCount}</TableCell>
                      <TableCell>
                        <StatusBadge status={CUSTOMER_STATUS_LABELS[c.status]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(c.id)} aria-label={`View ${c.fullName}`}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="customers" onPage={list.setPage} />
          </>
        )}
      </section>

      {role === "administrator" && (
        <CustomerRecordDialog
          open={creating}
          onOpenChange={setCreating}
          onError={onError}
          onSaved={(customer, message) => {
            setCreating(false)
            toast.add({ title: message, type: "success" })
            void queryClient.invalidateQueries({ queryKey: queryKeys.customers.all })
            setSelected(customer.id)
          }}
        />
      )}
      <LiveCustomerSheet customerId={selected} role={role} currentUserId={user?.id ?? ""} onClose={closeSelected} onError={onError} />
    </>
  )
}
