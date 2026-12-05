import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Hourglass, Link2Off, ReceiptText, UserRound, WalletCards } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { LiveLatestNotifications } from "@/components/dashboard/LiveNotifications"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLiveList } from "@/hooks/use-live-list"
import { COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE, optionsOf } from "@/lib/banking-labels"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { AccountProfilePage } from "@/src/pages/AccountProfilePage"
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_TYPE_LABELS,
  CUSTOMER_STATUS_LABELS,
  customerAccountsService as api,
  KYC_STATUS_LABELS,
  type OwnAccount,
  type OwnCustomer,
} from "@/src/services/customer-accounts.service"
import { fieldOperationsService } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "unlinked" } | { kind: "ready"; customer: OwnCustomer; accounts: OwnAccount[] }

/**
 * The signed-in customer's own record and accounts, cached and shared by the
 * dashboard, accounts and profile pages. Identity comes from the session on
 * the server; accounts load only once a linked record exists.
 */
function useOwnRecord(): State {
  const me = useQuery({ queryKey: queryKeys.self.customer, queryFn: () => unwrap(api.me()) })
  const customer = me.data?.linked ? me.data.customer : null
  const accounts = useQuery({ queryKey: queryKeys.self.accounts, queryFn: () => unwrap(api.myAccounts()), enabled: Boolean(customer) })
  if (me.isError) return { kind: "error", message: apiErrorOf(me.error).message }
  if (!me.data) return { kind: "loading" }
  if (!customer) return { kind: "unlinked" }
  if (accounts.isError) return { kind: "error", message: apiErrorOf(accounts.error).message }
  if (!accounts.data) return { kind: "loading" }
  return { kind: "ready", customer, accounts: accounts.data.accounts }
}

function Status({ state }: { state: State }) {
  if (state.kind === "loading") return <Skeleton role="status" aria-label="Loading your records" className="h-40 w-full" />
  if (state.kind === "error")
    return (
      <Alert variant="destructive">
        <AlertTitle>Your records could not be loaded</AlertTitle>
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    )
  if (state.kind === "unlinked")
    return (
      <Empty className="rounded-xl border border-dashed border-border bg-card py-14">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Link2Off aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Account linkage required</EmptyTitle>
          <EmptyDescription>Your sign-in account is not yet linked to a customer record. Please contact the bank; staff will confirm your identity and link it.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  return null
}

function AccountsList({ accounts }: { accounts: OwnAccount[] }) {
  if (!accounts.length) return <p className="text-sm text-muted-foreground">No bank accounts have been opened for you yet.</p>
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {accounts.map((a) => (
        <li key={a.id} className="flex flex-col gap-2 rounded-xl border border-border bg-elevated p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{a.nickname || ACCOUNT_TYPE_LABELS[a.type]}</span>
            <StatusBadge status={ACCOUNT_STATUS_LABELS[a.status]} />
          </div>
          <span className="font-mono text-sm text-subtle-foreground">{a.accountNumber}</span>
          <span className="text-xs text-muted-foreground">
            {ACCOUNT_TYPE_LABELS[a.type]} · {a.currency} · opened {formatDate(Date.parse(a.openedOn))}
          </span>
          <span className="font-heading text-xl font-bold tabular-nums">{formatGhs(a.balancePesewas)}</span>
          <span className="text-xs text-muted-foreground">
            Ledger balance (approved postings){a.pendingPesewas ? ` · ${formatGhs(a.pendingPesewas)} pending verification, not yet credited` : ""}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Overview({ title, description, showRecord }: { title: string; description: string; showRecord: boolean }) {
  const state = useOwnRecord()
  return (
    <>
      <PageHeader title={title} description={description} />
      <Status state={state} />
      {state.kind === "ready" && (
        <>
          {showRecord && (
            <SectionCard title={`Welcome, ${state.customer.fullName}`} icon={UserRound} action={<StatusBadge status={CUSTOMER_STATUS_LABELS[state.customer.status]} />}>
              <DetailList
                items={[
                  { label: "Customer reference", value: state.customer.reference },
                  { label: "Identity check (KYC)", value: state.customer.kycStatus ? KYC_STATUS_LABELS[state.customer.kycStatus].label : "—" },
                  { label: "Accounts", value: state.accounts.length },
                ]}
              />
            </SectionCard>
          )}
          <SectionCard title="My accounts" icon={WalletCards}>
            <AccountsList accounts={state.accounts} />
          </SectionCard>
          {showRecord && <RecentCollections />}
          {showRecord && <LiveLatestNotifications />}
        </>
      )}
    </>
  )
}

export function LiveCustomerDashboardPage() {
  return <Overview title="Dashboard" description="Your customer record and bank accounts." showRecord />
}

export function LiveMyAccountsPage() {
  return <Overview title="My Accounts" description="Accounts held in your name. Balances include independently approved transactions only." showRecord={false} />
}

/** Profile: the existing security settings, followed by the linked bank record (read-only). */
export function LiveCustomerProfilePage() {
  const state = useOwnRecord()
  return (
    <>
      <AccountProfilePage />
      {state.kind === "ready" ? (
        <SectionCard title="Bank customer record" description="Read-only. Contact the bank to correct any detail." icon={UserRound}>
          <DetailList
            items={[
              { label: "Name", value: state.customer.fullName },
              { label: "Reference", value: state.customer.reference },
              { label: "Phone", value: state.customer.phone },
              { label: "Email", value: state.customer.email ?? "—" },
              { label: "Address", value: state.customer.address, wide: true },
              { label: "Area", value: state.customer.area },
              { label: "Registered", value: formatDate(Date.parse(state.customer.registeredAt)) },
            ]}
          />
        </SectionCard>
      ) : (
        <Status state={state} />
      )}
    </>
  )
}

/** The five latest collections recorded for this customer by bank Collectors. */
function RecentCollections() {
  const recent = useQuery({ queryKey: queryKeys.field.mine({ page: 1, pageSize: 5 }), queryFn: () => unwrap(fieldOperationsService.myCollections({ page: 1, pageSize: 5 })) })
  return (
    <SectionCard title="Recent collections" description="Pending collections are not yet credited; they are verified independently by the bank." icon={Hourglass}>
      {recent.data?.collections.length ? (
        <ul className="flex flex-col gap-2">
          {recent.data.collections.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm">
              <span>
                <span className="font-mono text-xs">{c.reference}</span> · {c.accountNumberMasked}
                <span className="block text-xs text-muted-foreground">Collected {formatDateTime(Date.parse(c.collectedAt))}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="font-semibold tabular-nums">{formatGhs(c.amountPesewas)}</span>
                <StatusBadge status={TRANSACTION_STATUS[c.status]} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{recent.isLoading ? "Loading…" : recent.isError ? apiErrorOf(recent.error).message : "No collections have been recorded for you yet."}</p>
      )}
    </SectionCard>
  )
}

/**
 * The customer's own collections, newest first, from the authenticated
 * self-service endpoint. Pending items are clearly not approved; receipts
 * and statements are on their own pages.
 */
export function LiveCustomerCollectionsPage({ title = "My Collections" }: { title?: string }) {
  const [status, setStatus] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const list = useLiveList(
    ({ page, search }) => queryKeys.field.mine({ page, search, status, from, to }),
    ({ page, search }) => fieldOperationsService.myCollections({ page, pageSize: 20, search, status: status || undefined, from: from || undefined, to: to || undefined }),
    (d) => d.collections,
    `${status}|${from}|${to}`
  )
  const { state } = list
  const unlinked = state.kind === "error" && /not yet linked/i.test(state.message)
  return (
    <>
      <PageHeader title={title} description="Collections recorded for you by bank Collectors. A pending collection has been received for verification and is not yet credited to your account." />
      {unlinked ? (
        <Status state={{ kind: "unlinked" }} />
      ) : (
        <section aria-label="My collections" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Transaction reference" />
            <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
            <DateFilter label="From" value={from} onChange={setFrom} />
            <DateFilter label="To" value={to} onChange={setTo} />
          </div>
          <LiveListStatus state={state} noun="collections" icon={ReceiptText} emptyDescription="Collections recorded for you will appear here." onRetry={list.reload} />
          {state.kind === "ready" && state.items.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="hidden sm:table-cell">Account</TableHead>
                      <TableHead className="hidden md:table-cell">Type · method</TableHead>
                      <TableHead className="hidden md:table-cell">Collected</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.items.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono text-xs">
                          {c.reference}
                          <span className="block font-sans text-muted-foreground">{c.collectorName ? `Collector: ${c.collectorName}` : ""}</span>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{formatGhs(c.amountPesewas)}</TableCell>
                        <TableCell className="hidden sm:table-cell">{c.accountNumberMasked}</TableCell>
                        <TableCell className="hidden md:table-cell">
                          {TRANSACTION_TYPE[c.type]} · {COLLECTION_METHOD[c.collectionMethod]}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(c.collectedAt))}</TableCell>
                        <TableCell>
                          <StatusBadge status={TRANSACTION_STATUS[c.status]} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <LivePagination total={state.total} page={list.page} pageSize={20} noun="collections" onPage={list.setPage} />
            </>
          )}
          <p role="note" className="text-xs text-muted-foreground">
            Approved collections are credited to your balance and have a receipt on the Receipts page. If a collection here was not made by you, contact the bank and quote its reference.
          </p>
        </section>
      )}
    </>
  )
}

