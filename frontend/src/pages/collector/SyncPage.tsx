import { useState } from "react"
import { CheckCircle2, CloudOff, Database, Printer, RefreshCw, RotateCw, Server, TriangleAlert, Wifi, WifiOff } from "lucide-react"

import { acknowledgmentForQueued } from "@/components/collector/acknowledgment"
import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { collectorIdFor } from "@/components/collector/collector-portal"
import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailSheet, RecordNotFound } from "@/components/dashboard/DetailSheet"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatCard } from "@/components/dashboard/StatCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { toast } from "@/components/ui/toast"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { useViewParam } from "@/hooks/use-view-param"
import { TRANSACTION_TYPE, VISIT_OUTCOME, type LabelTone } from "@/lib/banking-labels"
import { customerName } from "@/lib/banking-selectors"
import { formatDateTime, formatGhs } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"
import { ownQueue, useOfflineQueueStore, type QueuedRecord, type QueueStatus } from "@/src/stores/offlineQueueStore"

const STATUS: Record<QueueStatus, LabelTone> = {
  queued: { label: "Queued", tone: "warning" },
  synchronizing: { label: "Synchronizing", tone: "info" },
  synchronized: { label: "Synchronized", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  requires_attention: { label: "Requires attention", tone: "danger" },
}

export function SyncPage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const online = useOnlineStatus()
  const records = useOfflineQueueStore((s) => s.records)
  const simulated = useOfflineQueueStore((s) => s.offline[userId] ?? false)
  const lastAttempt = useOfflineQueueStore((s) => s.lastAttempt[userId])
  const setOffline = useOfflineQueueStore((s) => s.setOffline)
  const synchronize = useOfflineQueueStore((s) => s.synchronize)
  const [viewId, openView, closeView] = useViewParam()
  const [busy, setBusy] = useState(false)
  const collectorId = collectorIdFor(data, userId) ?? ""
  // Only the signed-in collector's own queue is ever shown.
  const queue = ownQueue(records, userId)
  const count = (status: QueueStatus) => queue.filter((r) => r.status === status).length
  const offline = simulated || !online
  const retryable = count("failed") + count("requires_attention")

  async function sync(retry: boolean, ids?: string[]) {
    setBusy(true)
    const summary = await synchronize(userId, { retry, ids })
    setBusy(false)
    const total = summary.synchronized + summary.failed + summary.attention
    toast.add({
      title: total === 0 ? "Nothing to synchronize" : `${summary.synchronized} of ${total} record(s) synchronized`,
      description: summary.attention || summary.failed ? `${summary.attention} need attention, ${summary.failed} failed. They stay in the queue.` : total ? "Collections are now pending independent verification." : undefined,
      type: summary.attention || summary.failed ? "error" : "success",
    })
  }

  const viewing = queue.find((r) => r.id === viewId)
  return (
    <>
      <PageHeader title="Offline Queue & Sync" description="Collections and visits recorded without a connection wait here, on this device, until you synchronize them with the banking service." />

      <section aria-label="Connection status" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={online ? Wifi : WifiOff} accent={online ? "success" : "warning"} label="Browser network" value={online ? "Online" : "Offline"} hint="This device's own connection" />
        <StatCard icon={CloudOff} accent={simulated ? "warning" : "primary"} label="Simulated offline mode" value={simulated ? "On" : "Off"} hint="Demo control below">
          <Switch checked={simulated} onCheckedChange={(on) => setOffline(userId, on === true)} aria-label="Simulated offline mode" />
        </StatCard>
        <StatCard icon={Database} accent="info" label="Local demo sync" value={lastAttempt ? formatDateTime(lastAttempt) : "Never"} hint="Last attempt with this browser's demo service" />
        <StatCard icon={Server} accent="violet" label="Backend server" value="Not connected" hint="Arrives in a later phase; nothing leaves this browser" />
      </section>

      <SectionCard title="Synchronize" icon={RefreshCw} description={offline ? "You are offline. Synchronization is available when the device is online and simulated offline mode is off." : "Submits queued records through the same checks as a live submission."}>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {(["queued", "synchronizing", "synchronized", "failed", "requires_attention"] as const).map((s) => (
              <div key={s} className="rounded-lg border border-border bg-surface px-3 py-2.5">
                <p className="text-xs text-muted-foreground">{STATUS[s].label}</p>
                <p className="text-lg font-bold tabular-nums">{count(s)}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" disabled={offline || busy || count("queued") === 0} onClick={() => void sync(false)}>
              {busy ? <Spinner aria-hidden="true" /> : <RefreshCw aria-hidden="true" />} Sync now
            </Button>
            <Button size="lg" variant="secondary" disabled={offline || busy || retryable === 0} onClick={() => void sync(true)}>
              <RotateCw aria-hidden="true" /> Retry failed records ({retryable})
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Each record keeps its submission identifier, so repeated attempts can never create a second transaction. Records the service refuses stay here, marked for attention, and are never discarded silently.</p>
        </div>
      </SectionCard>

      <SectionCard title="Queued records" icon={Database} contentClassName="px-0 sm:px-0 pb-2">
        {queue.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">No records have been queued on this device. Turn on simulated offline mode to try it.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {queue.map((r) => (
              <QueueRow key={r.id} record={r} customer={customerName(data, r.payload.customerId)} onOpen={() => openView(r.id)} onRetry={offline || busy ? undefined : () => void sync(true, [r.id])} />
            ))}
          </ul>
        )}
      </SectionCard>

      <DemoNotice title="What this demonstration does and does not do">
        Records are kept in this browser's local storage, unencrypted, for fictional data only. There is no installable offline app, service worker, background sync or real server; synchronization calls the in-browser demo service. A demo data reset clears this queue. Full offline support and conflict resolution belong to the backend phases.
      </DemoNotice>

      <DetailSheet open={viewId !== null} onClose={closeView} title={viewing ? `Queued ${viewing.kind}` : "Queued record"} description={viewing?.id} badges={viewing && <StatusBadge status={STATUS[viewing.status]} />}
        actions={viewing?.kind === "collection" && viewing.status !== "synchronized" && (
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer aria-hidden="true" /> Print local acknowledgment
          </Button>
        )}
      >
        {!viewing ? (
          <RecordNotFound label="Queued record" />
        ) : (
          <div className="flex flex-col gap-4">
            {viewing.lastError && (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
                {viewing.lastError}
              </p>
            )}
            {viewing.officialReference && (
              <p className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
                Synchronized as{" "}
                <RecordLink to={viewing.kind === "collection" ? "/collector/transactions" : undefined} id={viewing.officialReference} mono>
                  {viewing.officialReference}
                </RecordLink>{" "}
                {viewing.syncedAt ? `on ${formatDateTime(viewing.syncedAt)}` : ""}. {viewing.kind === "collection" ? "It is now pending independent verification." : ""}
              </p>
            )}
            {viewing.kind === "collection" && viewing.status !== "synchronized" ? (
              <>
                <AcknowledgmentDocument details={acknowledgmentForQueued(data, viewing, collectorId)} institution={data.settings.institutionDisplayName} />
                <AcknowledgmentPrintCopy details={acknowledgmentForQueued(data, viewing, collectorId)} institution={data.settings.institutionDisplayName} />
              </>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">Customer</dt>
                <dd>{customerName(data, viewing.payload.customerId)}</dd>
                <dt className="text-muted-foreground">Queued</dt>
                <dd>{formatDateTime(viewing.queuedAt)}</dd>
                <dt className="text-muted-foreground">Attempts</dt>
                <dd>{viewing.attempts}</dd>
              </dl>
            )}
          </div>
        )}
      </DetailSheet>
    </>
  )
}

function QueueRow({ record, customer, onOpen, onRetry }: { record: QueuedRecord; customer: string; onOpen: () => void; onRetry?: () => void }) {
  const summary =
    record.kind === "collection" ? `${TRANSACTION_TYPE[record.payload.type]} · ${formatGhs(record.payload.amount)}` : `Visit · ${VISIT_OUTCOME[record.payload.outcome].label}`
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate font-medium hover:text-primary">
          {customer} · {summary}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          Queued {formatDateTime(record.queuedAt)} · {record.attempts} attempt(s)
          {record.officialReference ? ` · ${record.officialReference}` : ` · local ${record.id.slice(0, 8)}`}
        </span>
        {record.lastError && record.status !== "synchronized" && <span className="mt-0.5 block text-xs break-words text-[#F87171]">{record.lastError}</span>}
      </button>
      <div className="flex shrink-0 items-center gap-2">
        {record.status === "synchronized" ? <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> : record.status === "requires_attention" ? <TriangleAlert aria-hidden="true" className="size-4 text-warning" /> : null}
        <StatusBadge status={STATUS[record.status]} />
        {onRetry && (record.status === "failed" || record.status === "requires_attention") && (
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    </li>
  )
}
