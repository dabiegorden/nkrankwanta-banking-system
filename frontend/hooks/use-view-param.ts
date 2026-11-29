import { useCallback } from "react"
import { useSearchParams } from "react-router"

/**
 * The record shown in a page's detail panel, kept in the `?view=` query
 * parameter so global search, notifications and links can open it directly.
 */
export function useViewParam(): [string | null, (id: string) => void, () => void] {
  const [params, setParams] = useSearchParams()
  const viewId = params.get("view")

  const open = useCallback(
    (id: string) =>
      setParams((current) => {
        const next = new URLSearchParams(current)
        next.set("view", id)
        // Opening a record also ends any "create" request from a quick action.
        next.delete("new")
        return next
      }),
    [setParams]
  )

  const close = useCallback(
    () =>
      setParams((current) => {
        const next = new URLSearchParams(current)
        next.delete("view")
        return next
      }),
    [setParams]
  )

  return [viewId, open, close]
}

/**
 * Whether a page's "create" form was requested through `?new=1`, used by
 * dashboard quick actions. Returns the flag and a function that clears it.
 */
export function useCreateParam(): [boolean, () => void] {
  const [params, setParams] = useSearchParams()
  const requested = params.get("new") === "1"
  const clear = useCallback(
    () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.delete("new")
          return next
        },
        { replace: true }
      ),
    [setParams]
  )
  return [requested, clear]
}
