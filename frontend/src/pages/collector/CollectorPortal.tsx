import { COLLECTOR_PORTAL } from "@/components/collector/collector-portal"
import { useQueueAutoSync } from "@/hooks/use-queue-auto-sync"
import { DashboardLayout } from "@/src/layouts/DashboardLayout"

/** Collector portal shell: the shared dashboard layout with field-operations navigation. */
export function CollectorPortal() {
  // Live: this device's saved records are sent from every Collector page, not just the Sync page.
  useQueueAutoSync()
  return <DashboardLayout portal={COLLECTOR_PORTAL} />
}
