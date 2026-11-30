import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { usePortal } from "@/components/dashboard/portal"
import { MiniStat, SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { RepaymentScheduleTable } from "@/components/dashboard/RepaymentScheduleTable"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { maskedAccount } from "@/components/customer/customer-portal"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useNow } from "@/hooks/use-now"
import { LOAN_STATUS, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { buildRepaymentSchedule, DISBURSED_STATUSES, LOAN_ASSUMPTIONS, monthlyInstalment, projectedSchedule } from "@/lib/banking-rules"
import { getIndex, loanPosition } from "@/lib/banking-selectors"
import { formatDate, formatDateTime, formatGhs } from "@/lib/format"
import { useBankingData } from "@/src/stores/bankingStore"
import type { BankingDataset, Loan } from "@/src/types/banking.types"

const APPLICATION_STATUS: Partial<Record<Loan["status"], string>> = {
  pending_review: "Your application is awaiting independent review by a bank officer.",
  approved: "Approved. Funds are released only after the disbursement posting is separately verified.",
  rejected: "This application was not approved. Contact the bank for details.",
}

/** Read-only view of one of the signed-in customer's loans: terms, position, schedule and repayment history. */
export function LoanDetailSheet({ loanId, onClose, defaultTab = "schedule" }: { loanId: string | null; onClose: () => void; defaultTab?: "schedule" | "repayments" }) {
  const data = useBankingData()
  const loan = loanId ? getIndex(data).loansById.get(loanId) : undefined
  return (
    <DetailSheet
      open={loanId !== null}
      onClose={onClose}
      size="lg"
      title={loan ? `Loan ${loan.id}` : "Loan"}
      description={loan ? `${loan.purpose} · applied ${formatDate(loan.appliedAt)}` : undefined}
      badges={loan && <StatusBadge status={LOAN_STATUS[loan.status]} />}
    >
      {loan ? <LoanBody key={loan.id} data={data} loan={loan} defaultTab={defaultTab} /> : <RecordNotFound label="Loan" />}
    </DetailSheet>
  )
}

function LoanBody({ data, loan, defaultTab }: { data: BankingDataset; loan: Loan; defaultTab: "schedule" | "repayments" }) {
  const routes = usePortal().recordRoutes
  const now = useNow()
  const position = loanPosition(data, loan, now)
  const disbursed = DISBURSED_STATUSES.includes(loan.status)
  const schedule = disbursed ? buildRepaymentSchedule(loan, position.repaid, now) : loan.status === "rejected" ? [] : projectedSchedule(loan, now)
  const history = (getIndex(data).txByCustomer.get(loan.customerId) ?? []).filter((t) => t.loanId === loan.id).sort((a, b) => b.createdAt - a.createdAt)
  const pending = history.filter((t) => t.type === "loan_repayment" && t.status === "pending_verification").reduce((n, t) => n + t.amount, 0)

  return (
    <div className="flex flex-col gap-5">
      {APPLICATION_STATUS[loan.status] && <p className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-subtle-foreground">{APPLICATION_STATUS[loan.status]}</p>}
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @2xl:grid-cols-4">
          <MiniStat label="Principal" value={formatGhs(loan.principal)} />
          <MiniStat label="Repaid (approved)" value={formatGhs(position.repaid)} />
          <MiniStat label="Outstanding principal" value={formatGhs(position.outstandingPrincipal)} />
          <MiniStat label="Remaining interest" value={formatGhs(position.remainingInterest)} />
        </div>
      </div>
      <DetailList
        items={[
          { label: "Flat annual rate", value: `${(loan.annualRateBps / 100).toFixed(2)}%` },
          { label: "Repayment term", value: `${loan.termMonths} months · ${formatGhs(monthlyInstalment(loan))} per month` },
          { label: "Total payable", value: formatGhs(position.totalPayable) },
          { label: "Arrears", value: position.arrears ? <span className="font-semibold text-warning">{formatGhs(position.arrears)}</span> : "None" },
          { label: "Linked account", value: <RecordLink to={routes.account} id={loan.accountId}>{maskedAccount(data, loan.accountId)}</RecordLink> },
          { label: "Decision date", value: loan.decidedAt ? formatDate(loan.decidedAt) : "Awaiting independent review" },
          { label: "Disbursed", value: loan.disbursedAt ? formatDate(loan.disbursedAt) : "Not disbursed" },
          { label: "Next instalment", value: position.nextDue ? `${formatGhs(position.nextDue.total - position.nextDue.paid)} due ${formatDate(position.nextDue.dueDate)}` : disbursed ? "None outstanding" : "—" },
          ...(pending ? [{ label: "Repayments awaiting verification", value: `${formatGhs(pending)} (not yet deducted)`, wide: true }] : []),
        ]}
      />
      <Tabs defaultValue={defaultTab}>
        <ScrollableTabsList>
          <TabsTrigger value="schedule">{disbursed ? "Repayment schedule" : "Projected schedule"}</TabsTrigger>
          <TabsTrigger value="repayments">Repayment history ({history.length})</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="schedule" className="mt-3">
          {schedule.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No repayment schedule applies to this application.</p>
          ) : (
            <>
              {!disbursed && <p className="mb-2 text-xs text-muted-foreground">Illustration only, as if disbursed today. The actual schedule starts from the verified disbursement date.</p>}
              <RepaymentScheduleTable schedule={schedule} caption={`Repayment schedule for ${loan.id}`} projected={!disbursed} />
            </>
          )}
        </TabsContent>
        <TabsContent value="repayments" className="mt-3">
          <SimpleList
            empty="No repayments recorded for this loan yet."
            items={history.map((t) => ({
              key: t.id,
              primary: <RecordLink to={routes.transaction} id={t.id} mono>{t.id}</RecordLink>,
              secondary: `${TRANSACTION_TYPE[t.type]} · ${formatDateTime(t.collectedAt ?? t.createdAt)}`,
              trailing: (
                <span className="flex flex-col items-end gap-1">
                  <span className="font-semibold tabular-nums">{formatGhs(t.amount)}</span>
                  <StatusBadge status={TRANSACTION_STATUS[t.status]} />
                </span>
              ),
            }))}
          />
          <p className="mt-2 text-xs text-muted-foreground">Only approved repayments reduce what you owe. Pending or rejected repayments never do.</p>
        </TabsContent>
      </Tabs>
      <DemoNotice title="Demonstration loan assumptions">
        {LOAN_ASSUMPTIONS[0]} {LOAN_ASSUMPTIONS[2]} These are not Nkrankwanta Community Bank lending terms.
      </DemoNotice>
    </div>
  )
}
