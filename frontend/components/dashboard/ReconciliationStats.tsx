import { useQuery } from "@tanstack/react-query"
import { AlertOctagon, CheckCircle2, Hourglass, ShieldAlert, TrendingDown, TrendingUp } from "lucide-react"

import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { formatGhs } from "@/lib/format"
import { unwrap } from "@/lib/query-client"
import { queryKeys } from "@/src/services/query-keys"
import { reconciliationService as api } from "@/src/services/reconciliation.service"

/** Server-side reconciliation aggregates. Shortages and excesses are shown separately, never netted. */
export function ReconciliationStats({ exceptions = false }: { exceptions?: boolean }) {
  const summary = useQuery({ queryKey: queryKeys.reconciliation.summary, queryFn: () => unwrap(api.summary()) }).data
  if (!summary) return null
  return (
    <StatGrid>
      {exceptions && summary.exceptions ? (
        <>
          <StatCard icon={AlertOctagon} accent="info" label="Open exceptions" value={summary.exceptions.open + summary.exceptions.investigating} hint={`${summary.exceptions.investigating} under investigation · ${summary.exceptions.mine} assigned to you`} />
          <StatCard icon={ShieldAlert} accent="warning" label="Escalated" value={summary.exceptions.escalated} hint={`${summary.exceptions.resolved} resolved in total`} />
        </>
      ) : (
        <>
          <StatCard icon={Hourglass} accent="info" label="Awaiting reconciliation" value={summary.pendingReview} hint={`${summary.declarations} declarations · ${summary.undeclaredPastCollections} past cash collections undeclared`} />
          <StatCard icon={CheckCircle2} accent="success" label="Matched / resolved" value={summary.matched + summary.resolved} hint={`${summary.discrepancy} discrepancies · ${summary.escalated} escalated`} />
        </>
      )}
      <StatCard icon={TrendingDown} accent="warning" label="Unexplained shortages" value={formatGhs(summary.unexplainedShortagePesewas)} hint="Open discrepancies only" />
      <StatCard icon={TrendingUp} accent="violet" label="Unexplained excesses" value={formatGhs(summary.unexplainedExcessPesewas)} hint="Operational figures, not ledger balances" />
    </StatGrid>
  )
}

