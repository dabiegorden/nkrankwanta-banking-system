import { useState, type ReactNode } from "react"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { IS_LIVE } from "@/src/services/app-mode"
import { useAuthStore } from "@/src/stores/authStore"
import { unsynchronizedLiveCount, useLiveFieldQueueStore } from "@/src/stores/liveFieldQueueStore"

/**
 * Sign-out that first warns a live Collector about records saved on this
 * device and not yet sent. The records are kept, hidden and locked to their
 * owner until the same user signs in again; nothing is sent while signed out.
 */
export function SignOutGuard({ children }: { children: (requestSignOut: () => Promise<void>) => ReactNode }) {
  const userId = useAuthStore((s) => s.user?.id)
  const signOut = useAuthStore((s) => s.signOut)
  const unsynced = useLiveFieldQueueStore((s) => (IS_LIVE ? unsynchronizedLiveCount(s.records, userId) : 0))
  const [confirming, setConfirming] = useState(false)

  const request = async () => {
    if (unsynced > 0) setConfirming(true)
    else await signOut()
  }

  return (
    <>
      {children(request)}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Records not yet sent"
        description={`${unsynced} record${unsynced === 1 ? " is" : "s are"} saved on this device and not sent to the bank. They stay here, hidden from anyone else, and are sent after you sign in again on this device. Sync first if you can.`}
        confirmLabel="Sign out anyway"
        destructive
        onConfirm={async () => {
          await signOut()
          return true
        }}
      />
    </>
  )
}
