import { useEffect, useState } from "react"
import { keepPreviousData, useQuery, type QueryKey } from "@tanstack/react-query"

import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"

export type LiveListState<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; items: T[]; total: number; counts: Record<string, number> }

type PageResult = { total: number; counts: Record<string, number> }

/**
 * Server-paged list backed by TanStack Query, with debounced search. Pages
 * are cached per key; the previous page stays visible while the next loads.
 * Real mode never falls back to demo data on failure.
 *
 * `key(params)` must include every filter so each combination is cached
 * separately; changing a filter (`filterKey`) returns to the first page.
 */
export function useLiveList<R extends PageResult, T>(
  key: (params: { page: number; search?: string }) => QueryKey,
  fetchPage: (params: { page: number; search?: string }) => Promise<ApiResult<R>>,
  pick: (data: R) => T[],
  filterKey: string
) {
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey)

  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey)
    setPage(1)
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [search])

  const params = { page, search: query || undefined }
  const result = useQuery({
    queryKey: key(params),
    queryFn: () => unwrap(fetchPage(params)),
    placeholderData: keepPreviousData,
  })

  const state: LiveListState<T> = result.data
    ? { kind: "ready", items: pick(result.data), total: result.data.total, counts: result.data.counts }
    : result.isError
      ? { kind: "error", message: apiErrorOf(result.error).message }
      : { kind: "loading" }

  return { state, data: result.data, search, setSearch, page, setPage, reload: () => void result.refetch(), isFetching: result.isFetching }
}
