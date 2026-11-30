import { ArrowUpRight, WalletCards } from "lucide-react"
import { Link } from "react-router"

import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { ACCOUNT_STATUS, ACCOUNT_TYPE } from "@/lib/banking-labels"
import { isLoanSettlement, maskAccountNumber } from "@/lib/banking-rules"
import { accountBalance, getIndex } from "@/lib/banking-selectors"
import { formatDate, formatGhs } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { BankAccount, BankingDataset } from "@/src/types/banking.types"

/**
 * One of the customer's accounts: the approved balance from the shared ledger,
 * with pending movements shown separately and never added to it.
 */
export function AccountCard({ data, account, to, accent = "primary" }: { data: BankingDataset; account: BankAccount; to: string; accent?: "primary" | "violet" }) {
  const movements = (getIndex(data).txByAccount.get(account.id) ?? []).filter((t) => !isLoanSettlement(t))
  const pending = movements.filter((t) => t.status === "pending_verification")
  const pendingNet = pending.reduce((n, t) => n + (t.direction === "credit" ? t.amount : -t.amount), 0)
  const lastActivity = movements.reduce((latest, t) => Math.max(latest, t.createdAt), 0)

  return (
    <Link
      to={to}
      aria-label={`${account.nickname}, ${maskAccountNumber(account.accountNumber)}: view details`}
      className={cn(
        "group relative isolate flex min-w-0 flex-col gap-4 overflow-hidden rounded-2xl border border-border bg-card p-5 outline-none transition-colors hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        accent === "primary" ? "bg-[linear-gradient(135deg,rgba(255,128,80,0.10),transparent_55%)]" : "bg-[linear-gradient(135deg,rgba(128,100,255,0.12),transparent_55%)]"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full ring-1", accent === "primary" ? "bg-primary/12 text-primary ring-primary/25" : "bg-violet/15 text-violet-soft ring-violet/30")}>
            <WalletCards aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{account.nickname}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {maskAccountNumber(account.accountNumber)} · {ACCOUNT_TYPE[account.type]}
            </p>
          </div>
        </div>
        <StatusBadge status={ACCOUNT_STATUS[account.status]} />
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Approved balance</p>
        <p className="font-heading text-2xl font-extrabold tracking-tight break-words tabular-nums sm:text-[1.7rem]">{formatGhs(accountBalance(data, account.id))}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {pending.length ? `${formatGhs(pendingNet)} pending verification (not included)` : "Nothing pending verification"}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span>Opened {formatDate(account.openedAt)}</span>
        <span>{lastActivity ? `Last activity ${formatDate(lastActivity)}` : "No activity yet"}</span>
        <ArrowUpRight aria-hidden="true" className="size-4 text-primary opacity-70 transition-opacity group-hover:opacity-100" />
      </div>
    </Link>
  )
}
