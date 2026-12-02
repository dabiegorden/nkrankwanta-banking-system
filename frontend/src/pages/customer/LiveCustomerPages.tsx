import { useQuery } from "@tanstack/react-query"
import { Link2Off, UserRound, WalletCards } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/format"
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
          <span className="text-xs text-muted-foreground">Balance: not connected yet. Transactions appear once the ledger is connected.</span>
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
        </>
      )}
    </>
  )
}

export function LiveCustomerDashboardPage() {
  return <Overview title="Dashboard" description="Your customer record and bank accounts." showRecord />
}

export function LiveMyAccountsPage() {
  return <Overview title="My Accounts" description="Accounts held in your name. Balances appear once transaction records are connected." showRecord={false} />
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
