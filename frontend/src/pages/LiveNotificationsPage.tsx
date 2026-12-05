import { LiveInbox } from "@/components/dashboard/LiveNotifications"
import { PageHeader } from "@/components/dashboard/PageHeader"

/**
 * Personal notification inbox for every portal (Phase 9F). The server returns
 * only the signed-in user's notifications; links open the related record on
 * this portal's own pages when the role has one.
 */
export function LiveNotificationsPage() {
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Updates about your work and records, newest first. Notifications are kept on the server, so read status follows you across devices."
      />
      <LiveInbox />
    </>
  )
}
