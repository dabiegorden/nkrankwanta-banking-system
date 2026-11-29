import { CircleCheck, CircleDashed } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { usePortal } from "@/components/dashboard/portal"
import { MiniStat, SimpleList, type SimpleListItem } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { ACCOUNT_STATUS, ACCOUNT_TYPE, LOAN_STATUS, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { accountBalance, collectorName, customerKycProgress, getIndex, loanPosition, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import type { BankingDataset, Customer, Transaction } from "@/src/types/banking.types"

/** One transaction as a list row, linked to the current portal's transaction page. */
function transactionListItem(tx: Transaction, data: BankingDataset, route: string | undefined): SimpleListItem {
  return {
    key: tx.id,
    primary: <RecordLink to={route} id={tx.id} mono>{tx.id}</RecordLink>,
    secondary: `${TRANSACTION_TYPE[tx.type]} · ${formatDateTime(tx.createdAt)}${tx.collectorId ? ` · ${collectorName(data, tx.collectorId)}` : ""}`,
    trailing: (
      <span className="flex flex-col items-end gap-1">
        <span className="font-semibold tabular-nums">
          {tx.direction === "debit" ? "−" : ""}
          {formatGhs(tx.amount)}
        </span>
        <StatusBadge status={TRANSACTION_STATUS[tx.status]} />
      </span>
    ),
  }
}

/**
 * Customer record with tabs for accounts, transactions, loans, collections,
 * receipts and activity. Shared by every staff portal; links open records on
 * the current portal's pages, or show as text where the role has none.
 */
export function CustomerProfile({ data, customer, now }: { data: BankingDataset; customer: Customer; now: number }) {
  const routes = usePortal().recordRoutes
  const index = getIndex(data)
  const accounts = index.accountsByCustomer.get(customer.id) ?? []
  const loans = index.loansByCustomer.get(customer.id) ?? []
  const transactions = (index.txByCustomer.get(customer.id) ?? []).slice().sort((a, b) => b.createdAt - a.createdAt)
  const collections = transactions.filter((t) => t.channel === "field")
  const receipts = transactions.filter((t) => index.receiptByTx.has(t.id))
  const relatedIds = new Set([customer.id, ...accounts.map((a) => a.id), ...loans.map((l) => l.id), ...transactions.map((t) => t.id)])
  const activity = data.auditEvents.filter((e) => relatedIds.has(e.entityId)).sort((a, b) => b.at - a.at)
  const totalBalance = accounts.reduce((sum, a) => sum + accountBalance(data, a.id), 0)
  const pendingValue = transactions.filter((t) => t.status === "pending_verification").reduce((n, t) => n + t.amount, 0)
  const kyc = customerKycProgress(customer)

  return (
    <Tabs defaultValue="overview">
      <ScrollableTabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="accounts">Accounts ({accounts.length})</TabsTrigger>
        <TabsTrigger value="transactions">Transactions ({transactions.length})</TabsTrigger>
        <TabsTrigger value="loans">Loans ({loans.length})</TabsTrigger>
        <TabsTrigger value="collections">Collections ({collections.length})</TabsTrigger>
        <TabsTrigger value="receipts">Receipts ({receipts.length})</TabsTrigger>
        <TabsTrigger value="activity">Activity</TabsTrigger>
      </ScrollableTabsList>

      <TabsContent value="overview" className="mt-4 flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="Approved balance" value={formatGhs(totalBalance)} />
          <MiniStat label="Pending (not in balance)" value={formatGhs(pendingValue)} />
          <MiniStat label="Accounts" value={accounts.length} />
          <MiniStat label="KYC checklist" value={`${kyc.done}/${kyc.total}`} />
        </div>
        <DetailList
          items={[
            { label: "Phone (fictional)", value: customer.phone },
            { label: "Email", value: customer.email ?? "Not provided" },
            { label: "Occupation", value: customer.occupation },
            { label: "Assigned collector", value: <RecordLink to={routes.collector} id={customer.assignedCollectorId}>{collectorName(data, customer.assignedCollectorId)}</RecordLink> },
            { label: "Address", value: customer.address, wide: true },
            { label: "Portal access", value: customer.userId ? <RecordLink to={routes.user} id={customer.userId}>Linked sign-in identity</RecordLink> : "No portal access" },
            { label: "Registered by", value: userName(data, customer.registeredBy) },
          ]}
        />
        <section aria-labelledby="kyc-heading">
          <h3 id="kyc-heading" className="mb-2 text-sm font-semibold">
            KYC checklist <span className="font-normal text-muted-foreground">(illustrative — no real identity verification)</span>
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["idDocumentRecorded", `ID document reference${customer.idDocumentReference ? `: ${customer.idDocumentReference}` : ""}`],
                ["addressConfirmed", "Residential address confirmed"],
                ["photoOnFile", "Photo on file"],
                ["nextOfKinRecorded", "Next of kin recorded"],
              ] as const
            ).map(([key, label]) => (
              <li key={key} className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                {customer.kyc[key] ? <CircleCheck aria-hidden="true" className="size-4 text-success" /> : <CircleDashed aria-hidden="true" className="size-4 text-warning" />}
                <span>{label}</span>
                <span className="sr-only">{customer.kyc[key] ? "(recorded)" : "(outstanding)"}</span>
              </li>
            ))}
          </ul>
        </section>
      </TabsContent>

      <TabsContent value="accounts" className="mt-4">
        <SimpleList
          empty="No accounts yet."
          items={accounts.map((a) => ({
            key: a.id,
            primary: <RecordLink to={routes.account} id={a.id}>{`${ACCOUNT_TYPE[a.type]} · ${maskAccountNumber(a.accountNumber)}`}</RecordLink>,
            secondary: `${a.nickname} · opened ${formatDate(a.openedAt)}`,
            trailing: (
              <span className="flex flex-col items-end gap-1">
                <span className="font-semibold tabular-nums">{formatGhs(accountBalance(data, a.id))}</span>
                <StatusBadge status={ACCOUNT_STATUS[a.status]} />
              </span>
            ),
          }))}
        />
      </TabsContent>

      <TabsContent value="transactions" className="mt-4">
        <SimpleList empty="No transactions." items={transactions.slice(0, 30).map((t) => transactionListItem(t, data, routes.transaction))} />
        {transactions.length > 30 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 30 of {transactions.length}.</p>}
      </TabsContent>

      <TabsContent value="loans" className="mt-4">
        <SimpleList
          empty="No loans."
          items={loans.map((l) => {
            const position = loanPosition(data, l, now)
            return {
              key: l.id,
              primary: <RecordLink to={routes.loan} id={l.id} mono>{l.id}</RecordLink>,
              secondary: `${l.purpose} · principal ${formatGhs(l.principal)} · outstanding ${formatGhs(position.outstanding)}`,
              trailing: <StatusBadge status={LOAN_STATUS[l.status]} />,
            }
          })}
        />
      </TabsContent>

      <TabsContent value="collections" className="mt-4">
        <SimpleList empty="No field collections." items={collections.slice(0, 30).map((t) => transactionListItem(t, data, routes.transaction))} />
      </TabsContent>

      <TabsContent value="receipts" className="mt-4">
        <SimpleList
          empty="No receipts. Receipts are issued only for approved collections, deposits and repayments."
          items={receipts.slice(0, 30).map((t) => {
            const receipt = index.receiptByTx.get(t.id)!
            return {
              key: receipt.id,
              primary: <RecordLink to={routes.receipt} id={receipt.id} mono>{receipt.id}</RecordLink>,
              secondary: (
                <>
                  For <RecordLink to={routes.transaction} id={t.id} mono>{t.id}</RecordLink> · issued {formatDateTime(receipt.issuedAt)}
                </>
              ),
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  {t.status === "reversed" && <StatusBadge status={{ label: "Voided by reversal", tone: "neutral" }} />}
                </span>
              ),
            }
          })}
        />
      </TabsContent>

      <TabsContent value="activity" className="mt-4">
        <SimpleList
          empty="No recorded activity."
          items={activity.slice(0, 25).map((e) => ({ key: e.id, primary: <span className="text-sm">{e.description}</span>, secondary: `${e.actorName} · ${formatDateTime(e.at)}` }))}
        />
      </TabsContent>
    </Tabs>
  )
}
