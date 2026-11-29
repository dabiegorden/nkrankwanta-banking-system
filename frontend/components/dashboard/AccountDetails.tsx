import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailList } from "@/components/dashboard/DetailList"
import { usePortal } from "@/components/dashboard/portal"
import { MiniStat, SimpleList, type SimpleListItem } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { isLoanSettlement, maskAccountNumber, postsToAccount } from "@/lib/banking-rules"
import { accountBalance, customerName, getIndex, userName } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import type { BankAccount, BankingDataset } from "@/src/types/banking.types"

/**
 * Account summary with the balance derivation, posting history, pending
 * movements and receipts. Balances are derived from the opening balance and
 * approved postings only; nothing here edits them.
 */
export function AccountDetails({ data, account }: { data: BankingDataset; account: BankAccount }) {
  const routes = usePortal().recordRoutes
  const index = getIndex(data)
  // Loan repayments reference the account but settle the loan, so they are not account movements.
  const transactions = (index.txByAccount.get(account.id) ?? []).filter((t) => !isLoanSettlement(t)).sort((a, b) => b.createdAt - a.createdAt)
  const posted = transactions.filter(postsToAccount)
  const pending = transactions.filter((t) => t.status === "pending_verification")
  const receipts = transactions.filter((t) => index.receiptByTx.has(t.id))
  const credits = posted.filter((t) => t.direction === "credit").reduce((n, t) => n + t.amount, 0)
  const debits = posted.filter((t) => t.direction === "debit").reduce((n, t) => n + t.amount, 0)
  const balance = accountBalance(data, account.id)
  const pendingValue = pending.reduce((n, t) => n + (t.direction === "credit" ? t.amount : -t.amount), 0)

  const row = (t: (typeof transactions)[number]): SimpleListItem => ({
    key: t.id,
    primary: <RecordLink to={routes.transaction} id={t.id} mono>{t.id}</RecordLink>,
    secondary: `${TRANSACTION_TYPE[t.type]} · ${formatDateTime(t.createdAt)}`,
    trailing: (
      <span className="flex flex-col items-end gap-1">
        <span className="font-semibold tabular-nums">
          {t.direction === "debit" ? "−" : "+"}
          {formatGhs(t.amount)}
        </span>
        <StatusBadge status={TRANSACTION_STATUS[t.status]} />
      </span>
    ),
  })

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Opening balance" value={formatGhs(account.openingBalance)} />
        <MiniStat label="Approved credits" value={formatGhs(credits)} />
        <MiniStat label="Approved debits" value={formatGhs(debits)} />
        <MiniStat label="Current balance" value={formatGhs(balance)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Opening {formatGhs(account.openingBalance)} + credits {formatGhs(credits)} − debits {formatGhs(debits)} = {formatGhs(balance)}. {formatGhs(pendingValue)} net pending verification is not included.
      </p>
      <DetailList
        items={[
          { label: "Account number", value: `${maskAccountNumber(account.accountNumber)} (masked)` },
          { label: "Account name", value: account.nickname },
          { label: "Customer", value: <RecordLink to={routes.customer} id={account.customerId}>{customerName(data, account.customerId)}</RecordLink> },
          { label: "Opened", value: `${formatDate(account.openedAt)} by ${userName(data, account.openedBy)}` },
        ]}
      />
      <DemoNotice title="Balances are derived, never edited">Corrections are made through linked reversals that an independent officer must approve.</DemoNotice>
      <Tabs defaultValue="history">
        <ScrollableTabsList>
          <TabsTrigger value="history">History ({transactions.length})</TabsTrigger>
          <TabsTrigger value="pending">Pending ({pending.length})</TabsTrigger>
          <TabsTrigger value="receipts">Receipts ({receipts.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="history" className="mt-3">
          <SimpleList empty="No transactions on this account yet." items={transactions.slice(0, 40).map(row)} />
          {transactions.length > 40 && <p className="mt-2 text-xs text-muted-foreground">Showing the latest 40 of {transactions.length}.</p>}
        </TabsContent>
        <TabsContent value="pending" className="mt-3">
          <SimpleList empty="No movements awaiting verification." items={pending.map(row)} />
          <p className="mt-2 text-xs text-muted-foreground">Pending movements are shown for monitoring only and never change the balance until approved.</p>
        </TabsContent>
        <TabsContent value="receipts" className="mt-3">
          <SimpleList
            empty="No receipts. Receipts are issued only for approved collections, deposits and repayments."
            items={receipts.slice(0, 40).map((t) => {
              const receipt = index.receiptByTx.get(t.id)!
              return {
                key: receipt.id,
                primary: <RecordLink to={routes.receipt} id={receipt.id} mono>{receipt.id}</RecordLink>,
                secondary: `For ${t.id} · issued ${formatDateTime(receipt.issuedAt)}`,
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
      </Tabs>
    </div>
  )
}
