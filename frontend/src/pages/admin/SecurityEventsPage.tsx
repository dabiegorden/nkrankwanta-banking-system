import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, CircleAlert, RotateCw, ShieldAlert } from "lucide-react"

import { describeEvent, EVENT_CATEGORIES } from "@/components/admin/security-event-labels"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Tone } from "@/lib/banking-labels"
import { formatDateTime } from "@/lib/format"
import { isUserRole, ROLE_CONFIG } from "@/lib/roles"
import { adminUsersService, type SecurityEvent } from "@/src/services/admin-users.service"

const PAGE_SIZE = 25
const OUTCOME_TONES: Record<string, Tone> = { success: "success", accepted: "info", failure: "danger", denied: "warning", skipped: "neutral" }
const OUTCOMES = ["success", "failure", "denied", "accepted", "skipped"]

/** Safe metadata summary (the server never stores secrets); internal user ids are omitted. */
function summarize(metadata: Record<string, unknown>): string {
  return Object.entries(metadata)
    .filter(([key]) => !/user_?id$/i.test(key))
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(" · ")
}

type ListState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; events: SecurityEvent[]; hasMore: boolean }

/**
 * Live authentication security events from the append-only audit log.
 * Banking audit trails are connected in a later phase.
 */
export function SecurityEventsPage() {
  const [category, setCategory] = useState("")
  const [outcome, setOutcome] = useState("")
  const [offset, setOffset] = useState(0)
  const [state, setState] = useState<ListState>({ kind: "loading" })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    adminUsersService
      .securityEvents({ limit: PAGE_SIZE, offset, category: category || undefined, outcome: outcome || undefined })
      .then((result) => {
        if (!active) return
        setState(
          result.ok
            ? { kind: "ready", events: result.data.events, hasMore: result.data.hasMore }
            : { kind: "error", message: result.error.message }
        )
      })
    return () => {
      active = false
    }
  }, [category, outcome, offset, reloadKey])

  const reload = () => setReloadKey((key) => key + 1)

  return (
    <>
      <PageHeader
        title="Security Events"
        description="Authentication and account-administration events, newest first. The log is append-only: entries cannot be edited or deleted."
        actions={
          <Button variant="secondary" onClick={reload}>
            <RotateCw aria-hidden="true" />
            Refresh
          </Button>
        }
      />
      <section aria-label="Security events" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <SelectFilter
            label="Category"
            value={category}
            onChange={(value) => {
              setCategory(value)
              setOffset(0)
            }}
            options={EVENT_CATEGORIES}
            allLabel="All categories"
          />
          <SelectFilter
            label="Outcome"
            value={outcome}
            onChange={(value) => {
              setOutcome(value)
              setOffset(0)
            }}
            options={OUTCOMES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))}
            allLabel="All outcomes"
          />
        </div>

        {state.kind === "loading" && (
          <div role="status" className="flex flex-col gap-2">
            <span className="sr-only">Loading security events…</span>
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        )}
        {state.kind === "error" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Security events could not be loaded</AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
            <AlertAction>
              <Button size="sm" variant="secondary" onClick={reload}>
                Retry
              </Button>
            </AlertAction>
          </Alert>
        )}
        {state.kind === "ready" && state.events.length === 0 && (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldAlert aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No matching events</EmptyTitle>
              <EmptyDescription>Try a different category or outcome.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {state.kind === "ready" && state.events.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead className="hidden lg:table-cell">Details</TableHead>
                    <TableHead className="hidden xl:table-cell">IP address</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.events.map((event) => {
                    const details = summarize(event.metadata)
                    return (
                      <TableRow key={event.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(Date.parse(event.createdAt))}</TableCell>
                        <TableCell>{describeEvent(event.event)}</TableCell>
                        <TableCell>
                          <StatusBadge status={{ label: event.outcome, tone: OUTCOME_TONES[event.outcome] ?? "neutral" }} />
                        </TableCell>
                        <TableCell>
                          {event.actorName ? (
                            <span className="flex flex-col leading-tight">
                              <span>{event.actorName}</span>
                              <span className="text-xs text-muted-foreground">
                                {isUserRole(event.actorRole) ? ROLE_CONFIG[event.actorRole].label : ""}
                              </span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Anonymous</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden max-w-80 truncate text-xs text-muted-foreground lg:table-cell" title={details}>
                          {details || "—"}
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground xl:table-cell">{event.ipAddress || "—"}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
            <nav aria-label="Pagination" className="flex items-center justify-end gap-2">
              <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                <ChevronLeft aria-hidden="true" />
                Newer
              </Button>
              <Button size="sm" variant="secondary" disabled={!state.hasMore} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Older
                <ChevronRight aria-hidden="true" />
              </Button>
            </nav>
          </>
        )}
      </section>
    </>
  )
}
