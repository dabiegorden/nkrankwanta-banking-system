import { ReportWorkspace } from "@/components/dashboard/ReportWorkspace"
import { ADMIN_REPORT_IDS } from "@/lib/reports"

export function ReportsPage() {
  return <ReportWorkspace reportIds={ADMIN_REPORT_IDS} defaultReport="collections" description="Generate permission-filtered reports from the demo records, preview them, download CSV or print." />
}
