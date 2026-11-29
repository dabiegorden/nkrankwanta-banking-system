import { ReportWorkspace } from "@/components/dashboard/ReportWorkspace"
import { OFFICER_REPORT_IDS } from "@/lib/reports"

export function OfficerReportsPage() {
  return (
    <ReportWorkspace
      reportIds={OFFICER_REPORT_IDS}
      description="Verification, workload, collection, loan, reconciliation and exception reports within the Bank Officer's operational scope. Preview, download CSV or print."
    />
  )
}
