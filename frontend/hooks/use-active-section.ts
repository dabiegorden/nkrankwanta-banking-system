import { useEffect, useState } from "react"

/**
 * Tracks which of the given page sections currently crosses the middle band
 * of the viewport. Returns an empty string when none of them do.
 */
export function useActiveSection(ids: readonly string[]): string {
  const [activeId, setActiveId] = useState("")

  useEffect(() => {
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null)
    if (elements.length === 0) return

    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id)
          else visible.delete(entry.target.id)
        }
        setActiveId(ids.find((id) => visible.has(id)) ?? "")
      },
      { rootMargin: "-40% 0px -55% 0px" }
    )

    elements.forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [ids])

  return activeId
}
