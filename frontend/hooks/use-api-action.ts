import { useCallback } from "react"
import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query"

import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"
import { queryKeys } from "@/src/services/query-keys"

/**
 * Runs API changes as TanStack Query mutations and, on success, invalidates
 * the given query keys so every affected list and detail refetches. `run`
 * still resolves to the familiar { ok, data | error } result, so callers keep
 * their existing success and error handling.
 */
export function useApiAction(invalidate: readonly QueryKey[]) {
  const queryClient = useQueryClient()
  const { mutateAsync, isPending } = useMutation({
    mutationFn: (request: () => Promise<ApiResult<unknown>>) => unwrap(request()),
    // Sidebar badges are one small request, so every successful change refreshes them too.
    onSuccess: () => Promise.all([...invalidate, queryKeys.navigation].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  })
  const run = useCallback(
    async <T>(request: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
      try {
        return { ok: true, data: (await mutateAsync(request)) as T }
      } catch (error) {
        return { ok: false, error: apiErrorOf(error) }
      }
    },
    [mutateAsync]
  )
  return { run, isPending }
}
