import { useEffect, useMemo, useState } from "react"
import { ArrowLeftRight, BookUser, HandCoins, Landmark, MapPinned, Search, Users, Wallet, WalletCards, type LucideIcon } from "lucide-react"
import { useNavigate } from "react-router"

import type { PortalConfig, SearchEntity } from "@/components/dashboard/portal"
import { Button } from "@/components/ui/button"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { collectorName, customerName } from "@/lib/banking-selectors"
import { formatGhs } from "@/lib/format"
import { matchesQuery } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

/** One search hit. `query` pre-fills the destination list (?q=) for pages without a detail panel. */
export type SearchResult = { entity: SearchEntity; id: string; title: string; subtitle: string; query?: string }
type Result = SearchResult

const GROUPS: { entity: SearchEntity; heading: string; icon: LucideIcon }[] = [
  { entity: "customer", heading: "Customers", icon: BookUser },
  { entity: "transaction", heading: "Transactions", icon: ArrowLeftRight },
  { entity: "account", heading: "Accounts", icon: WalletCards },
  { entity: "loan", heading: "Loans", icon: HandCoins },
  { entity: "assignment", heading: "Field assignments", icon: MapPinned },
  { entity: "collector", heading: "Collectors", icon: Wallet },
  { entity: "officer", heading: "Bank officers", icon: Landmark },
  { entity: "user", heading: "Users", icon: Users },
]

export const SEARCH_LIMIT = 5
const LIMIT = SEARCH_LIMIT

/** Demo mode: command-palette search across the demo records this portal may open. */
export function GlobalSearch({ portal }: { portal: PortalConfig }) {
  const [query, setQuery] = useState("")
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")

  const results = useMemo(() => {
    const q = query.trim()
    const map = new Map<SearchEntity, Result[]>()
    if (q.length < 2) return map
    const add = (entity: SearchEntity, result: Omit<Result, "entity">) => {
      if (!portal.recordRoutes[entity] || portal.isSearchable?.(entity, result.id, data, userId) === false) return
      const list = map.get(entity) ?? []
      if (list.length < LIMIT) list.push({ entity, ...result })
      map.set(entity, list)
    }
    for (const c of data.customers) {
      if (matchesQuery(q, c.id, c.fullName, c.phone, c.email, c.area)) add("customer", { id: c.id, title: c.fullName, subtitle: `${c.id} · ${c.area}` })
    }
    for (const t of data.transactions) {
      if (matchesQuery(q, t.id, customerName(data, t.customerId))) {
        add("transaction", { id: t.id, title: t.id, subtitle: `${TRANSACTION_TYPE[t.type]} · ${customerName(data, t.customerId)} · ${formatGhs(t.amount)}` })
      }
    }
    for (const a of data.accounts) {
      if (matchesQuery(q, a.id, a.accountNumber, customerName(data, a.customerId))) add("account", { id: a.id, title: a.accountNumber, subtitle: `${customerName(data, a.customerId)} · ${a.type}` })
    }
    for (const l of data.loans) {
      if (matchesQuery(q, l.id, customerName(data, l.customerId), l.purpose)) add("loan", { id: l.id, title: l.id, subtitle: `${customerName(data, l.customerId)} · ${l.purpose}` })
    }
    for (const a of data.assignments) {
      if (matchesQuery(q, a.id, customerName(data, a.customerId), collectorName(data, a.collectorId), a.area)) {
        add("assignment", { id: a.id, title: a.id, subtitle: `${customerName(data, a.customerId)} · ${collectorName(data, a.collectorId)}` })
      }
    }
    for (const c of data.collectors) {
      const name = collectorName(data, c.id)
      if (matchesQuery(q, c.id, name, c.area)) add("collector", { id: c.id, title: name, subtitle: `${c.id} · ${c.area}` })
    }
    for (const o of data.officers) {
      const user = data.users.find((u) => u.id === o.userId)
      if (user && matchesQuery(q, o.id, user.displayName, user.department)) add("officer", { id: o.id, title: user.displayName, subtitle: `${o.id} · ${user.department}` })
    }
    for (const u of data.users) {
      if (matchesQuery(q, u.id, u.displayName, u.username, u.email)) add("user", { id: u.id, title: u.displayName, subtitle: `@${u.username} · ${u.email}` })
    }
    return map
  }, [data, query, portal, userId])

  return <SearchPalette portal={portal} query={query} onQueryChange={setQuery} results={results} description="Search the demo records this portal can open." />
}

/**
 * The header search button and command palette shared by demo and live
 * search. Results open each record's page with ?view=<id>; only record types
 * this portal has a page for are ever shown.
 */
export function SearchPalette({
  portal,
  query,
  onQueryChange,
  results,
  description,
  status = "ready",
}: {
  portal: PortalConfig
  query: string
  onQueryChange: (query: string) => void
  results: Map<SearchEntity, SearchResult[]>
  description: string
  status?: "ready" | "loading" | "error"
}) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  // Each search starts empty, so a closed palette never leaves an old query behind.
  useEffect(() => {
    if (!open) onQueryChange("")
  }, [open, onQueryChange])

  function select(result: SearchResult) {
    setOpen(false)
    onQueryChange("")
    const params = new URLSearchParams({ view: result.id })
    if (result.query) params.set("q", result.query)
    navigate(`${portal.recordRoutes[result.entity]}?${params}`)
  }

  const hasResults = [...results.values()].some((list) => list.length > 0)

  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="h-10 w-full max-w-md justify-start gap-2.5 rounded-lg border-border bg-surface px-3 font-normal text-muted-foreground hover:text-foreground"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search aria-hidden="true" />
        <span className="truncate">
          <span className="hidden sm:inline">{portal.searchPlaceholder}</span>
          <span className="sm:hidden">Search</span>
        </span>
        <Kbd className="ml-auto hidden sm:inline-flex">Ctrl K</Kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search records" description={description} className="sm:max-w-xl">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={onQueryChange} placeholder="Type a name, reference or account number…" aria-label="Search records" />
          <CommandList className="max-h-[min(60svh,26rem)]">
            {query.trim().length < 2 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Type at least two characters to search.</p>
            ) : status === "error" ? (
              <p role="alert" className="px-3 py-6 text-center text-sm text-destructive">Search is unavailable right now. Try again shortly.</p>
            ) : status === "loading" && !hasResults ? (
              <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">Searching…</p>
            ) : (
              !hasResults && <CommandEmpty>No matching records.</CommandEmpty>
            )}
            {GROUPS.map(({ entity, heading, icon: Icon }) => {
              const list = results.get(entity)
              if (!list?.length) return null
              return (
                <CommandGroup key={entity} heading={heading}>
                  {list.map((result) => (
                    <CommandItem key={`${entity}-${result.id}`} value={`${entity}-${result.id}`} onSelect={() => select(result)} className="gap-3 py-2">
                      <Icon aria-hidden="true" className="text-muted-foreground" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{result.title}</span>
                        <span className="truncate text-xs text-muted-foreground">{result.subtitle}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )
            })}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
