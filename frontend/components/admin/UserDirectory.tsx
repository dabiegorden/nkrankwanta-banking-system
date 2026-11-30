import { useCallback, useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, CircleAlert, LogIn, RotateCw, UserPlus, Users } from "lucide-react"

import { ProvisionUserDialog } from "@/components/admin/ProvisionUserDialog"
import { UserAccountSheet } from "@/components/admin/UserAccountSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useReauthentication } from "@/hooks/use-reauthentication"
import { formatDate } from "@/lib/format"
import { ACCOUNT_STATUS_LABELS, ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { adminUsersService, describeDelivery, type PortalUser, type ProvisionableRole } from "@/src/services/admin-users.service"
import type { ApiError } from "@/src/services/api-client"
import { useAuthStore } from "@/src/stores/authStore"
import type { AccountStatus, UserRole } from "@/src/types/auth.types"

const PAGE_SIZE = 20
const STATUSES: AccountStatus[] = ["active", "inactive", "suspended", "archived"]

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; users: PortalUser[]; total: number }

/**
 * Live directory of portal (authentication) accounts, paged and filtered by
 * the server. `role` fixes the role for the Officers and Collectors pages.
 */
export function UserDirectory({ title, description, role }: { title: string; description: string; role?: ProvisionableRole }) {
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")
  const { required, handleError, reauthenticate } = useReauthentication()
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState("")
  const [roleFilter, setRoleFilter] = useState<UserRole | "">(role ?? "")
  const [statusFilter, setStatusFilter] = useState<AccountStatus | "">("")
  const [page, setPage] = useState(1)
  const [state, setState] = useState<ListState>({ kind: "loading" })
  const [reloadKey, setReloadKey] = useState(0)
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)

  // Debounce typing so each keystroke does not hit the server.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    adminUsersService
      .list({ page, pageSize: PAGE_SIZE, search: query || undefined, role: roleFilter || undefined, status: statusFilter || undefined })
      .then((result) => {
        if (!active) return // a newer request superseded this one
        setState(result.ok ? { kind: "ready", users: result.data.users, total: result.data.total } : { kind: "error", message: result.error.message })
      })
    return () => {
      active = false
    }
  }, [page, query, roleFilter, statusFilter, reloadKey])

  const reload = useCallback(() => setReloadKey((key) => key + 1), [])
  const onError = useCallback((error: ApiError) => handleError(error), [handleError])

  const totalPages = state.kind === "ready" ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : 1

  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          <Button onClick={() => setCreating(true)}>
            <UserPlus aria-hidden="true" />
            Provision account
          </Button>
        }
      />

      {required && (
        <Alert className="border-warning/40 bg-warning/10 text-warning" role="alert">
          <LogIn aria-hidden="true" />
          <AlertTitle>Sign in again to continue</AlertTitle>
          <AlertDescription>For your security, changes to user accounts require a recent sign-in with your authenticator.</AlertDescription>
          <AlertAction>
            <Button size="sm" onClick={reauthenticate}>
              Sign in again
            </Button>
          </AlertAction>
        </Alert>
      )}

      <section aria-label={`${title} list`} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={search} onChange={setSearch} placeholder="Name, email or username" />
          {!role && (
            <SelectFilter
              label="Role"
              value={roleFilter}
              onChange={(value) => {
                setRoleFilter(value as UserRole | "")
                setPage(1)
              }}
              options={USER_ROLES.map((value) => ({ value, label: ROLE_CONFIG[value].label }))}
              allLabel="All roles"
            />
          )}
          <SelectFilter
            label="Status"
            value={statusFilter}
            onChange={(value) => {
              setStatusFilter(value as AccountStatus | "")
              setPage(1)
            }}
            options={STATUSES.map((value) => ({ value, label: ACCOUNT_STATUS_LABELS[value].label }))}
            allLabel="All statuses"
          />
        </div>

        {state.kind === "loading" && (
          <div role="status" className="flex flex-col gap-2">
            <span className="sr-only">Loading accounts…</span>
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        )}

        {state.kind === "error" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Accounts could not be loaded</AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
            <AlertAction>
              <Button size="sm" variant="secondary" onClick={reload}>
                <RotateCw aria-hidden="true" />
                Retry
              </Button>
            </AlertAction>
          </Alert>
        )}

        {state.kind === "ready" && state.users.length === 0 && (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Users aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No accounts found</EmptyTitle>
              <EmptyDescription>Adjust the filters, or provision a new portal account.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {state.kind === "ready" && state.users.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead className="hidden md:table-cell">Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden lg:table-cell">Onboarding</TableHead>
                    <TableHead className="hidden lg:table-cell">Created</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>
                        <PersonCell name={user.name} detail={user.username ?? "—"} />
                      </TableCell>
                      <TableCell className="hidden max-w-56 truncate md:table-cell">{user.email}</TableCell>
                      <TableCell>{ROLE_CONFIG[user.role].label}</TableCell>
                      <TableCell>
                        <StatusBadge status={ACCOUNT_STATUS_LABELS[user.status]} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <StatusBadge
                          status={
                            user.onboardingComplete
                              ? { label: "Complete", tone: "success" }
                              : { label: user.emailVerified ? "Awaiting 2FA" : "Awaiting email", tone: "warning" }
                          }
                        />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">{formatDate(Date.parse(user.createdAt))}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(user.id)} aria-label={`View ${user.name}`}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
              <p aria-live="polite">
                {state.total} account{state.total === 1 ? "" : "s"} · page {page} of {totalPages}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft aria-hidden="true" />
                  Previous
                </Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Next
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </nav>
          </>
        )}
      </section>

      <ProvisionUserDialog
        open={creating}
        onOpenChange={setCreating}
        defaultRole={role}
        onError={onError}
        onCreated={(user, delivery) => {
          const outcome = describeDelivery(delivery)
          toast.add({ title: `${user.name} provisioned`, description: outcome.message, type: outcome.ok ? "success" : "error" })
          reload()
        }}
      />
      <UserAccountSheet userId={selected} currentUserId={currentUserId} onClose={() => setSelected(null)} onChanged={reload} onError={onError} />
    </>
  )
}
