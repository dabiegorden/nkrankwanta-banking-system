import { useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { toast } from "@/components/ui/toast"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { IS_LIVE } from "@/src/services/app-mode"
import { FIELD_KEYS } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"
import { useLiveFieldQueueStore, type LiveSyncSummary } from "@/src/stores/liveFieldQueueStore"

/**
 * Live Collector portal: sends this device's saved records for the signed-in
 * Collector only. Runs when the connection returns (also retrying earlier
 * network failures), when new records are saved while online, and when a
 * failed record's backoff elapses. Refused records are never sent automatically.
 */
export function useQueueAutoSync() {
  const userId = useAuthStore((s) => (s.status === "authenticated" ? s.user?.id : undefined))
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const pending = useLiveFieldQueueStore((s) => s.records.some((r) => r.ownerId === userId && r.status === "queued"))
  // The earliest automatic retry among this user's failed records, as a primitive so the selector stays stable.
  const nextDue = useLiveFieldQueueStore((s) =>
    s.records.reduce((min, r) => (r.ownerId === userId && r.status === "failed" && r.nextAttemptAt ? Math.min(min, Date.parse(r.nextAttemptAt)) : min), Infinity)
  )
  const wasOnline = useRef(online)

  useEffect(() => {
    if (!IS_LIVE || !userId || !online) {
      wasOnline.current = online
      return
    }
    const reconnected = !wasOnline.current
    wasOnline.current = online
    const report = (summary: LiveSyncSummary) => {
      if (!summary.synchronized) return
      toast.add({ title: `${summary.synchronized} saved record${summary.synchronized === 1 ? "" : "s"} sent to the bank`, description: "Collections now await independent verification.", type: "success" })
      void Promise.all([...FIELD_KEYS, queryKeys.navigation].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    }
    const store = useLiveFieldQueueStore.getState()
    if (reconnected || pending) void store.synchronize(userId, { retry: reconnected, due: true }).then(report)
    if (!Number.isFinite(nextDue)) return
    const timer = window.setTimeout(() => void useLiveFieldQueueStore.getState().synchronize(userId, { due: true }).then(report), Math.max(1_000, nextDue - Date.now()))
    return () => window.clearTimeout(timer)
  }, [online, userId, pending, nextDue, queryClient])
}
