import { useState } from "react"
import { FileText, Hourglass, Wallet, WalletCards } from "lucide-react"
import { Link } from "react-router"

import { AccountCard } from "@/components/customer/AccountCard"
import { AccountDetails } from "@/components/dashboard/AccountDetails"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SelectFilter } from "@/components/dashboard/TableFilters"
import { buttonVariants } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useViewParam } from "@/hooks/use-view-param"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, optionsOf } from "@/lib/banking-labels"
import { isLoanSettlement, maskAccountNumber } from "@/lib/banking-rules"
import { accountBalance, getIndex } from "@/lib/banking-selectors"
import { formatGhs } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"

export function MyAccountsPage() {
  const data = useBankingData()
  const [viewId, , closeView] = useViewParam()
  const [type, setType] = useState("")
  const [status, setStatus] = useState("")
  const index = getIndex(data)
  const accounts = data.accounts.filter((a) => (!type || a.type === type) && (!status || a.status === status))
  const pending = data.transactions.filter((t) => t.status === "pending_verification" && !isLoanSettlement(t))
  const viewing = viewId ? index.accountsById.get(viewId) : undefined

  return (
    <>
      <PageHeader title="My Accounts" description="Accounts held in your name. Balances are derived from approved postings only; pending and rejected entries never change them. Accounts cannot be opened, changed or funded from this portal." />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
        <StatCard icon={Wallet} label="Total approved balance" value={formatGhs(data.accounts.reduce((n, a) => n + accountBalance(data, a.id), 0))} hint="Opening balances plus approved postings" />
        <StatCard icon={WalletCards} accent="violet" label="Accounts" value={data.accounts.length} hint={`${data.accounts.filter((a) => a.status === "active").length} active`} />
        <StatCard icon={Hourglass} accent="warning" label="Pending movements" value={pending.length} hint={`${formatGhs(pending.reduce((n, t) => n + (t.direction === "credit" ? t.amount : -t.amount), 0))} net, not in balances`} className="@lg:col-span-2 @4xl:col-span-1" />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <SelectFilter label="Account type" value={type} onChange={setType} options={optionsOf(ACCOUNT_TYPE)} allLabel="All types" />
        <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(ACCOUNT_STATUS)} allLabel="All statuses" />
        <p className="pb-2 text-sm text-muted-foreground" aria-live="polite">
          Showing {accounts.length} of {data.accounts.length}
        </p>
      </div>

      {accounts.length === 0 ? (
        <Empty className="rounded-xl border border-dashed border-border py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WalletCards aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No accounts</EmptyTitle>
            <EmptyDescription>{data.accounts.length ? "No account matches these filters." : "No accounts are linked to your profile yet."}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {accounts.map((a, i) => (
            <li key={a.id} className="min-w-0">
              <AccountCard data={data} account={a} to={`/customer/accounts?view=${a.id}`} accent={i % 2 === 0 ? "primary" : "violet"} />
            </li>
          ))}
        </ul>
      )}

      <DetailSheet
        open={viewId !== null}
        onClose={closeView}
        size="lg"
        title={viewing ? viewing.nickname : "Account"}
        description={viewing ? `${maskAccountNumber(viewing.accountNumber)} · ${ACCOUNT_TYPE[viewing.type]} account` : undefined}
        badges={viewing && <StatusBadge status={ACCOUNT_STATUS[viewing.status]} />}
        actions={
          viewing && (
            <Link to={`/customer/statements?account=${viewing.id}`} className={buttonVariants({ variant: "secondary" })}>
              <FileText aria-hidden="true" /> Generate statement
            </Link>
          )
        }
      >
        {viewing ? <AccountDetails data={data} account={viewing} /> : <RecordNotFound label="Account" />}
      </DetailSheet>
    </>
  )
}
