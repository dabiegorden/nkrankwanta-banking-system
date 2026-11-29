import { ADMIN_PORTAL } from "@/components/admin/admin-portal"
import { DashboardLayout } from "@/src/layouts/DashboardLayout"

/** Administrator portal shell: the shared dashboard layout with admin navigation. */
export function AdminPortal() {
  return <DashboardLayout portal={ADMIN_PORTAL} />
}
