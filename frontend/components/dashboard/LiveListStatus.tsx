import type { LucideIcon } from "lucide-react"
import { ChevronLeft, ChevronRight, CircleAlert, RotateCw } from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import type { LiveListState } from "@/hooks/use-live-list"

/** Loading, error and empty states shared by live server-paged lists. */
export function LiveListStatus<T>({
  state,
  noun,
  icon: Icon,
  emptyDescription,
  onRetry,
}: {
  state: LiveListState<T>
  noun: string
  icon: LucideIcon
  emptyDescription: string
  onRetry: () => void
}) {
  if (state.kind === "loading") {
    return (
      <div role="status" className="flex flex-col gap-2">
        <span className="sr-only">Loading {noun}…</span>
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  }
  if (state.kind === "error") {
    return (
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>The {noun} could not be loaded</AlertTitle>
        <AlertDescription>{state.message}</AlertDescription>
        <AlertAction>
          <Button size="sm" variant="secondary" onClick={onRetry}>
            <RotateCw aria-hidden="true" />
            Retry
          </Button>
        </AlertAction>
      </Alert>
    )
  }
  if (state.items.length > 0) return null
  return (
    <Empty className="py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>No {noun} found</EmptyTitle>
        <EmptyDescription>{emptyDescription}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

export function LivePagination({ total, page, pageSize, noun, onPage }: { total: number; page: number; pageSize: number; noun: string; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <p aria-live="polite">
        {total} {noun} · page {page} of {pages}
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden="true" />
          Previous
        </Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}
