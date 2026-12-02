import { QueryClient } from "@tanstack/react-query"

import type { ApiError, ApiResult } from "@/src/services/api-client"
import { useAuthStore } from "@/src/stores/authStore"

/** A failed API call, thrown so TanStack Query treats it as an error. */
export class ApiRequestError extends Error {
  readonly api: ApiError
  constructor(api: ApiError) {
    super(api.message)
    this.name = "ApiRequestError"
    this.api = api
  }
}

/** Unwraps the API envelope: returns the data or throws an ApiRequestError. */
export async function unwrap<T>(request: Promise<ApiResult<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new ApiRequestError(result.error)
  return result.data
}

/** The API error behind a query/mutation error (network errors included). */
export const apiErrorOf = (error: unknown): ApiError =>
  error instanceof ApiRequestError
    ? error.api
    : { status: 0, code: "UNKNOWN", message: error instanceof Error ? error.message : "Something went wrong. Please try again." }

/**
 * One client for the whole app. Records stay fresh for 30 seconds, so moving
 * between pages reuses cached data instead of refetching. Client errors
 * (4xx: permission, validation, not found) are never retried; network and
 * server errors are retried once.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        const status = error instanceof ApiRequestError ? error.api.status : 0
        return status >= 400 && status < 500 ? false : failureCount < 1
      },
    },
    mutations: { retry: false },
  },
})

/*
 * Cached records belong to the signed-in user. Clear everything whenever the
 * identity changes (sign-out, expiry, another user signing in) so one user's
 * customers, accounts or devices can never be shown to the next.
 */
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) queryClient.clear()
})
