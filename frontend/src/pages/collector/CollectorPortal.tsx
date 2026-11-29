import { COLLECTOR_PORTAL } from "@/components/collector/collector-portal"
import { DashboardLayout } from "@/src/layouts/DashboardLayout"

/** Collector portal shell: the shared dashboard layout with field-operations navigation. */
export function CollectorPortal() {
  return <DashboardLayout portal={COLLECTOR_PORTAL} />
}
