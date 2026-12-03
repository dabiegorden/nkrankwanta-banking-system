import { useState } from "react"
import { Link } from "react-router"
import { CloudOff, Download, FileCheck2, HandCoins, Hourglass, ReceiptText } from "lucide-react"

import { LiveCollectionSheet } from "@/components/dashboard/LiveCollectionSheet"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { PersonCell } from "@/components/dashboard/PersonCell"
import { StatCard, StatGrid } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { useLiveList } from "@/hooks/use-live-list"
import { COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE, optionsOf } from "@/lib/banking-labels"
import { downloadCsv, toCsv } from "@/lib/csv"
import { formatDateTime, formatGhs } from "@/lib/format"
import { fetchAllPages, fieldOperationsService as api, liveCsvName, type CollectionRecord } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"
import { useAuthStore } from "@/src/stores/authStore"
import { unsynchronizedLiveCount, useLiveFieldQueueStore } from "@/src/stores/liveFieldQueueStore"

const PAGE_SIZE = 20
type View = "pending" | "history" | "status" | "acknowledgments"

const COPY: Record<View, { title: string; description: string; csv: string }> = {
  pending: {
    title: "Submitted Collections",
    description: "Collections submitted by Collectors, awaiting independent verification. Read-only: approval, rejection, posting and receipts are connected in the next phase.",
    csv: "collections",
  },
  history: { title: "Collection History", description: "Every collection you submitted to the bank. Pending amounts are not credited until independently verified.", csv: "my-collections" },
  status: { title: "Transaction Status", description: "Verification status of your submissions. Only records received by the bank appear here; device-only records are on the Sync page.", csv: "my-transaction-status" },
  acknowledgments: { title: "Acknowledgments", description: "Printable submission acknowledgments. They confirm receipt by the bank for verification and are never financial receipts.", csv: "my-acknowledgments" },
}

function LiveCollectionsList({ view }: { view: View }) {
  const user = useAuthStore((s) => s.user)
  const staff = user?.role === "administrator" || user?.role === "bank_officer"
  const queued = useLiveFieldQueueStore((s) => unsynchronizedLiveCount(s.records, user?.id))
  const [status, setStatus] = useState(view === "pending" ? "pending_verification" : "")
  const [method, setMethod] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [sort, setSort] = useState("newest")
  const [selected, setSelected] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const filters = { status: status || undefined, method: method || undefined, from: from || undefined, to: to || undefined, sort }
  const list = useLiveList(
    ({ page, search }) => queryKeys.field.collections({ page, search, ...filters }),
    ({ page, search }) => api.listCollections({ page, pageSize: PAGE_SIZE, search, ...filters }),
    (d) => d.collections,
    `${status}|${method}|${from}|${to}|${sort}`
  )
  const { state } = list
  const counts = state.kind === "ready" ? state.counts : {}

  async function exportCsv() {
    setExporting(true)
    const all = await fetchAllPages((page) => api.listCollections({ page, pageSize: 100, search: list.search.trim() || undefined, ...filters }), (d) => d.collections)
    setExporting(false)
    if (!all.ok) return toast.add({ title: "Export failed", description: all.error.message, type: "error" })
    const rows = all.data.map((c: CollectionRecord) => [
      c.reference,
      c.customerReference ?? "",
      c.customerName ?? "",
      c.accountNumberMasked,
      TRANSACTION_TYPE[c.type],
      COLLECTION_METHOD[c.collectionMethod],
      (c.amountPesewas / 100).toFixed(2),
      c.collectedAt,
      c.submittedAt,
      TRANSACTION_STATUS[c.status].label,
      c.collectorName ?? "",
      c.assignmentReference ?? "",
    ])
    downloadCsv(
      liveCsvName(COPY[view].csv),
      toCsv(["Reference", "Customer reference", "Customer", "Account", "Type", "Method", "Amount submitted (GHS)", "Collected at", "Received by bank", "Status", "Collector", "Assignment"], rows)
    )
    toast.add({ title: `${rows.length} records exported`, description: "Submitted amounts only; none are approved postings.", type: "success" })
  }

  return (
    <>
      <PageHeader
        title={COPY[view].title}
        description={COPY[view].description}
        actions={
          <>
            {!staff && view !== "acknowledgments" && (
              <Link to="/collector/collections/new" className={buttonVariants({ size: "lg" })}>
                <HandCoins aria-hidden="true" /> New collection
              </Link>
            )}
            <Button size="lg" variant="secondary" disabled={exporting || state.kind !== "ready" || state.total === 0} onClick={() => void exportCsv()}>
              <Download aria-hidden="true" /> {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          </>
        }
      />

      {!staff && queued > 0 && (
        <Alert>
          <CloudOff aria-hidden="true" />
          <AlertTitle>{queued} record{queued === 1 ? "" : "s"} saved on this device only</AlertTitle>
          <AlertDescription>
            They have not been received by the bank and are not listed below. <Link to="/collector/sync" className="font-semibold underline">Open Sync</Link> to send them.
          </AlertDescription>
        </Alert>
      )}

      {state.kind === "ready" && view !== "acknowledgments" && (
        <StatGrid>
          <StatCard icon={Hourglass} accent="info" label="Pending verification" value={counts.pending_verification ?? 0} />
          <StatCard icon={HandCoins} label="Submitted (matching filters)" value={formatGhs(list.data?.submittedPesewas ?? 0)} hint="Not approved money" />
          <StatCard icon={FileCheck2} accent="success" label="Approved" value="Not connected" hint="Verification arrives in the next phase" />
        </StatGrid>
      )}

      <section aria-label="Collections" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchFilter value={list.search} onChange={list.setSearch} placeholder="Transaction reference or customer" />
          <SelectFilter label="Status" value={status} onChange={setStatus} options={optionsOf(TRANSACTION_STATUS)} allLabel="All statuses" />
          <SelectFilter label="Method" value={method} onChange={setMethod} options={optionsOf(COLLECTION_METHOD)} allLabel="All methods" />
          <DateFilter label="Received from" value={from} onChange={setFrom} />
          <DateFilter label="Received to" value={to} onChange={setTo} />
          <SelectFilter
            label="Sort"
            value={sort}
            onChange={(v) => setSort(v || "newest")}
            options={[
              { value: "oldest", label: "Oldest first" },
              { value: "amount_desc", label: "Largest amount" },
              { value: "amount_asc", label: "Smallest amount" },
            ]}
            allLabel="Newest first"
          />
        </div>

        <LiveListStatus state={state} noun="collections" icon={ReceiptText} emptyDescription={staff ? "No submitted collections match these filters." : "Collections you submit appear here."} onRetry={list.reload} />

        {state.kind === "ready" && state.items.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="hidden sm:table-cell">Reference</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden md:table-cell">Method</TableHead>
                    {staff && <TableHead className="hidden lg:table-cell">Collector</TableHead>}
                    <TableHead className="hidden md:table-cell">Received</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.items.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <PersonCell name={c.customerName ?? "—"} detail={`${c.customerReference ?? ""} · ${c.accountNumberMasked}`} accent="violet" />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs sm:table-cell">{c.reference}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatGhs(c.amountPesewas)}</TableCell>
                      <TableCell className="hidden md:table-cell">{COLLECTION_METHOD[c.collectionMethod]}</TableCell>
                      {staff && <TableCell className="hidden text-subtle-foreground lg:table-cell">{c.collectorName}</TableCell>}
                      <TableCell className="hidden md:table-cell">{formatDateTime(Date.parse(c.submittedAt))}</TableCell>
                      <TableCell>
                        <StatusBadge status={TRANSACTION_STATUS[c.status]} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(c.id)} aria-label={`View ${c.reference}`}>
                          {view === "acknowledgments" ? "Acknowledgment" : "View"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <LivePagination total={state.total} page={list.page} pageSize={PAGE_SIZE} noun="collections" onPage={list.setPage} />
          </>
        )}
      </section>

      <LiveCollectionSheet collectionId={selected} onClose={() => setSelected(null)} />
    </>
  )
}

export const LivePendingCollectionsPage = () => <LiveCollectionsList view="pending" />
export const LiveCollectionHistoryPage = () => <LiveCollectionsList view="history" />
export const LiveTransactionStatusPage = () => <LiveCollectionsList view="status" />
export const LiveAcknowledgmentsPage = () => <LiveCollectionsList view="acknowledgments" />
