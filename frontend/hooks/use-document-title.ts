import { useEffect } from "react"

const SITE_NAME = "Nkrankwanta Community Bank"

/** Sets a page-specific document title and restores the previous one on exit. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} | ${SITE_NAME}`
    return () => {
      document.title = previous
    }
  }, [title])
}
