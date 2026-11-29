import { useDeferredValue, useId, useMemo, useRef, type KeyboardEvent } from "react"
import { CirclePlus, Eye, Search, SearchX, X } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { collectorIdFor } from "@/components/collector/collector-portal"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { useNow } from "@/hooks/use-now"
import { ACCOUNT_TYPE, ASSIGNMENT_STATUS, CUSTOMER_STATUS } from "@/lib/banking-labels"
import { maskAccountNumber } from "@/lib/banking-rules"
import { assignmentStatus, collectorCustomerIds, getIndex } from "@/lib/banking-selectors"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

const OPEN = ["assigned", "in_progress", "overdue"]
const LIMIT = 25

/**
 * Mobile-first search over the collector's own workload only. Results never
 * reveal whether a customer outside that workload exists.
 */
export function CustomerSearchPage() {
  const data = useBankingData()
  const now = useNow()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const [params, setParams] = useSearchParams()
  const query = params.get("q") ?? ""
  const deferred = useDeferredValue(query)
  const searching = query !== deferred
  const inputId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const collectorId = collectorIdFor(data, userId) ?? ""

  const results = useMemo(() => {
    const q = deferred.trim()
    if (q.length < 2) return []
    const index = getIndex(data)
    const scope = collectorCustomerIds(data, collectorId)
    return data.customers
      .filter((c) => scope.has(c.id))
      .map((customer) => {
        const accounts = index.accountsByCustomer.get(customer.id) ?? []
        const assignments = data.assignments.filter((a) => a.customerId === customer.id && a.collectorId === collectorId)
        return { customer, accounts, assignments, open: assignments.filter((a) => OPEN.includes(assignmentStatus(a, now))) }
      })
      .filter((r) => matchesQuery(q, r.customer.fullName, r.customer.id, ...r.accounts.map((a) => a.accountNumber), ...r.assignments.map((a) => a.id)))
      .slice(0, LIMIT)
  }, [data, collectorId, deferred, now])

  function setQuery(value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set("q", value)
      else next.delete("q")
      return next
    }, { replace: true })
  }

  /** Arrow keys move between result cards; Escape returns to the search box. */
  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-result]") ?? [])]
    const at = items.findIndex((el) => el.contains(document.activeElement))
    if (event.key === "ArrowDown") {
      event.preventDefault()
      items[Math.min(at + 1, items.length - 1)]?.focus()
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      if (at <= 0) inputRef.current?.focus()
      else items[at - 1]?.focus()
    } else if (event.key === "Escape") inputRef.current?.focus()
  }

  return (
    <>
      <PageHeader title="Search Customer" description="Find a customer in your workload by name, customer reference, account number or field assignment reference." />
      <div className="flex max-w-2xl flex-col gap-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          Search your customers
        </label>
        <InputGroup className="h-12">
          <InputGroupAddon>{searching ? <Spinner aria-hidden="true" /> : <Search aria-hidden="true" />}</InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            id={inputId}
            type="search"
            autoFocus
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            placeholder="e.g. Ama Owusu, DEMO-CUS-001, NKB-DEMO-100001, DEMO-FA-0040"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault()
                listRef.current?.querySelector<HTMLElement>("[data-result]")?.focus()
              }
            }}
            className="text-base"
            aria-describedby={`${inputId}-hint`}
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-sm" aria-label="Clear search" onClick={() => setQuery("")}>
                <X aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <p id={`${inputId}-hint`} className="text-xs text-muted-foreground">
          Type at least two characters. Use the arrow keys to move through results.
        </p>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {searching ? "Searching…" : deferred.trim().length >= 2 ? `${results.length} result${results.length === 1 ? "" : "s"}` : ""}
      </p>

      {deferred.trim().length >= 2 && results.length === 0 && !searching ? (
        <Empty className="rounded-xl border border-dashed border-border py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No matching customers in your workload</EmptyTitle>
            <EmptyDescription>Only customers assigned to you can be found here. Check the spelling or reference.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" onClick={() => setQuery("")}>
              Clear search
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul ref={listRef} onKeyDown={onListKeyDown} className="grid gap-3 lg:grid-cols-2" aria-label="Search results">
          {results.map(({ customer, accounts, open }) => (
            <li key={customer.id}>
              <article data-result="" tabIndex={-1} aria-label={customer.fullName} className="flex h-full flex-col gap-3 rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-bold">{customer.fullName}</h2>
                    <p className="font-mono text-xs text-muted-foreground">
                      {customer.id} · {customer.area}
                    </p>
                  </div>
                  <StatusBadge status={CUSTOMER_STATUS[customer.status]} />
                </div>
                <dl className="grid gap-1 text-xs">
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Eligible accounts:</dt>
                    <dd className="font-mono">
                      {accounts
                        .filter((a) => a.status === "active")
                        .map((a) => `${maskAccountNumber(a.accountNumber)} (${ACCOUNT_TYPE[a.type]})`)
                        .join(", ") || "None active"}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">Assignment:</dt>
                    <dd>{open.length ? open.map((a) => `${a.id} · ${ASSIGNMENT_STATUS[assignmentStatus(a, now)].label}`).join(", ") : "No open visit"}</dd>
                  </div>
                </dl>
                <div className="mt-auto flex flex-wrap gap-2">
                  {customer.status !== "suspended" && (
                    <Link to={`/collector/collections/new?customer=${customer.id}`} className={buttonVariants({ size: "lg" })}>
                      <CirclePlus aria-hidden="true" /> Start Collection
                    </Link>
                  )}
                  <Link to={`/collector/customers?view=${customer.id}`} className={buttonVariants({ size: "lg", variant: "secondary" })}>
                    <Eye aria-hidden="true" /> View Customer
                  </Link>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
