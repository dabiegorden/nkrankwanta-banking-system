import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { useApiAction } from "@/hooks/use-api-action"
import { unwrap } from "@/lib/query-client"
import { notificationsService } from "@/src/services/notifications.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"

/** Unread count polling interval. Polling pauses while the tab is hidden and stops after an error. */
const POLL_MS = 60_000

/**
 * The signed-in user's unread notification count. The query cache is cleared
 * whenever the identity changes, so one user's count is never shown to another.
 */
export function useUnreadNotifications() {
  const signedIn = useAuthStore((state) => state.status === "authenticated")
  return useQuery({
    queryKey: queryKeys.notifications.unread,
    queryFn: () => unwrap(notificationsService.unreadCount()),
    enabled: signedIn,
    staleTime: 15_000,
    refetchInterval: (query) => (query.state.status === "error" ? false : POLL_MS),
    refetchIntervalInBackground: false,
  })
}

/** Server badge counts for the sidebar (live mode only), polled like the unread count. */
export function useNavigationSummary(enabled: boolean) {
  const signedIn = useAuthStore((state) => state.status === "authenticated")
  return useQuery({
    queryKey: queryKeys.navigation,
    queryFn: () => unwrap(notificationsService.navigationSummary()),
    enabled: signedIn && enabled,
    staleTime: 15_000,
    refetchInterval: (query) => (query.state.status === "error" ? false : POLL_MS),
    refetchIntervalInBackground: false,
  })
}

/** One page of the personal inbox. */
export function useInbox(params: { page: number; pageSize: number; category?: string; state?: "unread" | "read" }, enabled = true) {
  const signedIn = useAuthStore((state) => state.status === "authenticated")
  return useQuery({
    queryKey: queryKeys.notifications.list(params),
    queryFn: () => unwrap(notificationsService.inbox(params)),
    enabled: signedIn && enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
}

/** Mark one or all notifications read; refreshes the count and every inbox page. */
export function useNotificationActions() {
  const action = useApiAction([queryKeys.notifications.all])
  return {
    markRead: (id: string) => action.run(() => notificationsService.markRead(id)),
    markAllRead: () => action.run(() => notificationsService.markAllRead()),
    isPending: action.isPending,
  }
}
