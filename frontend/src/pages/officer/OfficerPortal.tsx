import { OFFICER_PORTAL } from "@/components/officer/officer-portal"
import { DashboardLayout } from "@/src/layouts/DashboardLayout"

/** Bank Officer portal shell: the shared dashboard layout with officer navigation. */
export function OfficerPortal() {
  return <DashboardLayout portal={OFFICER_PORTAL} />
}
