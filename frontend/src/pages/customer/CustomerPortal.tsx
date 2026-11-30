import { CUSTOMER_PORTAL } from "@/components/customer/customer-portal"
import { DashboardLayout } from "@/src/layouts/DashboardLayout"

/** Customer portal shell: the shared dashboard layout with personal banking navigation. */
export function CustomerPortal() {
  return <DashboardLayout portal={CUSTOMER_PORTAL} />
}
