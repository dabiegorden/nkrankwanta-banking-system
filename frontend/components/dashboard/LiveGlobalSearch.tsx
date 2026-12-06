import { useEffect, useMemo, useState } from "react"
import { useQueries } from "@tanstack/react-query"

import { SEARCH_LIMIT, SearchPalette, type SearchResult } from "@/components/dashboard/GlobalSearch"
import type { PortalConfig, SearchEntity } from "@/components/dashboard/portal"
import { TRANSACTION_TYPE } from "@/lib/banking-labels"
import { formatGhs } from "@/lib/format"
import { unwrap } from "@/lib/query-client"
import { matchesQuery } from "@/lib/utils"
import { ACCOUNT_TYPE_LABELS, customerAccountsService as accounts } from "@/src/services/customer-accounts.service"
import { fieldOperationsService as field } from "@/src/services/field-operations.service"
import { loansService as loans } from "@/src/services/loans.service"
import { queryKeys } from "@/src/services/query-keys"
import { transactionsService as transactions } from "@/src/services/transactions.service"

type Source = { entity: SearchEntity; queryKey: readonly unknown[]; fetch: () => Promise<SearchResult[]> }

const page = (search: string) => ({ page: 1, pageSize: SEARCH_LIMIT, search })

/**
 * The searches each role may run, all on existing list endpoints. The server
 * scopes every list (Collectors: own customers and field work; Customers:
 * their own records only), so a result here is always one the user may open.
 */
function sourcesFor(role: PortalConfig["role"], q: string): Source[] {
  if (role === "customer") {
    return [
      {
        entity: "account",
        queryKey: queryKeys.self.accounts,
        // A customer holds few accounts: the list is fetched once and filtered here.
        fetch: async () =>
          (await unwrap(accounts.myAccounts())).accounts
            .filter((a) => matchesQuery(q, a.accountNumber, a.nickname ?? "", ACCOUNT_TYPE_LABELS[a.type]))
            .slice(0, SEARCH_LIMIT)
            .map((a) => ({ entity: "account", id: a.id, title: a.accountNumber, subtitle: a.nickname || ACCOUNT_TYPE_LABELS[a.type] })),
      },
      {
        entity: "transaction",
        queryKey: queryKeys.transactions.mine(page(q)),
        fetch: async () =>
          (await unwrap(transactions.myTransactions(page(q)))).transactions.map((t) => ({
            entity: "transaction",
            id: t.id,
            title: t.reference,
            subtitle: `${TRANSACTION_TYPE[t.type]} · ${formatGhs(t.amountPesewas)}`,
            query: t.reference,
          })),
      },
      {
        entity: "loan",
        queryKey: queryKeys.loans.mine(page(q)),
        fetch: async () => (await unwrap(loans.myLoans(page(q)))).loans.map((l) => ({ entity: "loan", id: l.id, title: l.reference, subtitle: l.purpose, query: l.reference })),
      },
    ]
  }
  return [
    {
      entity: "customer",
      queryKey: queryKeys.customers.list(page(q)),
      fetch: async () => (await unwrap(accounts.listCustomers(page(q)))).customers.map((c) => ({ entity: "customer", id: c.id, title: c.fullName, subtitle: `${c.reference} · ${c.area}`, query: c.reference })),
    },
    {
      entity: "account",
      queryKey: queryKeys.accounts.list(page(q)),
      fetch: async () =>
        (await unwrap(accounts.listAccounts(page(q)))).accounts.map((a) => ({ entity: "account", id: a.id, title: a.accountNumber, subtitle: `${a.customerName} · ${ACCOUNT_TYPE_LABELS[a.type]}`, query: a.accountNumber })),
    },
    {
      entity: "transaction",
      queryKey: queryKeys.transactions.list(page(q)),
      fetch: async () =>
        (await unwrap(transactions.list(page(q)))).transactions.map((t) => ({
          entity: "transaction",
          id: t.id,
          title: t.reference,
          subtitle: `${TRANSACTION_TYPE[t.type]} · ${t.customerName} · ${formatGhs(t.amountPesewas)}`,
          query: t.reference,
        })),
    },
    {
      entity: "loan",
      queryKey: queryKeys.loans.list(page(q)),
      fetch: async () => (await unwrap(loans.list(page(q)))).loans.map((l) => ({ entity: "loan", id: l.id, title: l.reference, subtitle: `${l.customerName} · ${l.purpose}`, query: l.reference })),
    },
    {
      entity: "assignment",
      queryKey: queryKeys.field.assignments(page(q)),
      fetch: async () =>
        (await unwrap(field.listAssignments(page(q)))).assignments.map((a) => ({
          entity: "assignment",
          id: a.id,
          title: a.reference,
          subtitle: [a.customerName, a.collectorName].filter(Boolean).join(" · "),
          query: a.reference,
        })),
    },
  ]
}

/** Live mode: header search over server records, debounced and limited per record type. */
export function LiveGlobalSearch({ portal }: { portal: PortalConfig }) {
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [query])

  // Only record types this role has a page for (e.g. Collectors have no account or loan pages).
  const sources = useMemo(
    () => (debounced.length < 2 ? [] : sourcesFor(portal.role, debounced).filter((s) => portal.recordRoutes[s.entity])),
    [debounced, portal]
  )
  // Keys extend each resource's own key, so mutations that refresh a resource refresh its search results too,
  // while the "search" suffix keeps these mapped results apart from the pages' cached lists.
  const answers = useQueries({ queries: sources.map((s) => ({ queryKey: [...s.queryKey, "search"], queryFn: s.fetch, staleTime: 30_000 })) })

  // Results for an older query are hidden while typing, so Enter can never open a stale match.
  const stale = query.trim() !== debounced
  const results = new Map<SearchEntity, SearchResult[]>()
  if (!stale) answers.forEach((answer, i) => answer.data && results.set(sources[i].entity, answer.data.slice(0, SEARCH_LIMIT)))
  const status = answers.length > 0 && answers.every((a) => a.isError) ? "error" : stale || answers.some((a) => a.isPending) ? "loading" : "ready"

  return <SearchPalette portal={portal} query={query} onQueryChange={setQuery} results={results} status={status} description="Search the bank records you are permitted to open." />
}
