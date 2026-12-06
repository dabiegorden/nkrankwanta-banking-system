/**
 * DEVICE-SIDE OFFLINE QUEUE — DEMONSTRATION ONLY.
 *
 * Holds field collections and visits a collector recorded while offline (or
 * in simulated offline mode) on this device, until they are synchronized
 * through the banking service. Queued records are NOT banking records: they
 * have not reached the verification queue, never change a balance and never
 * receive a receipt. Each record keeps a stable client submission identifier,
 * so retries and repeated synchronization cannot create a second record.
 *
 * Limits: browser storage only, not encrypted, no service worker and no
 * background synchronization. Records are fictional and tied to the demo
 * dataset they were queued against; a demo data reset clears them.
 */
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { useBankingStore } from "@/src/stores/bankingStore"
import type { BankingErrorCode, CollectionInput, VisitInput } from "@/src/types/banking.types"

export type QueueStatus = "queued" | "synchronizing" | "synchronized" | "failed" | "requires_attention"

type QueuedBase = {
  /** The client submission identifier; also the idempotency key sent on synchronization. */
  id: string
  ownerId: string
  queuedAt: number
  /** The demo dataset the record was queued against (see the reset note above). */
  datasetGeneratedAt: number
  status: QueueStatus
  attempts: number
  lastAttemptAt: number | null
  lastError: string | null
  /** The official demo reference issued by the service once synchronized. */
  officialReference: string | null
  syncedAt: number | null
}

export type QueuedRecord = (QueuedBase & { kind: "collection"; payload: CollectionInput }) | (QueuedBase & { kind: "visit"; payload: VisitInput })

export type NewQueuedRecord =
  | { kind: "collection"; ownerId: string; datasetGeneratedAt: number; payload: CollectionInput }
  | { kind: "visit"; ownerId: string; datasetGeneratedAt: number; payload: VisitInput }

export type SyncSummary = { synchronized: number; failed: number; attention: number }

type QueueState = {
  records: QueuedRecord[]
  /** Simulated offline mode, per collector on this device. */
  offline: Record<string, boolean>
  /** Last local synchronization attempt, per collector. */
  lastAttempt: Record<string, number>
}

type QueueActions = {
  setOffline: (userId: string, offline: boolean) => void
  enqueue: (record: NewQueuedRecord) => QueuedRecord
  /** Submits this collector's queued records (and, when asked, failed ones) one by one. */
  synchronize: (userId: string, options: { retry: boolean; ids?: string[] }) => Promise<SyncSummary>
}

/** Refusals that will not succeed by simply trying again; the collector must review them. */
const NEEDS_ATTENTION: readonly BankingErrorCode[] = ["forbidden", "validation_error", "invalid_transition", "not_found", "conflict"]

/** Collectors whose queue is being synchronized right now, so a second click cannot start a parallel run. */
const inFlight = new Set<string>()

/* Created by a pure factory so live builds, which never use this demo queue, drop it entirely. */
export const useOfflineQueueStore = /* @__PURE__ */ createOfflineQueueStore()

function createOfflineQueueStore() {
  const store = create<QueueState & QueueActions>()(
    persist(
      (set, get) => {
        const patch = (id: string, change: Partial<QueuedBase>) =>
          set((state) => ({ records: state.records.map((r) => (r.id === id ? ({ ...r, ...change } as QueuedRecord) : r)) }))

        return {
          records: [],
          offline: {},
          lastAttempt: {},

          setOffline(userId, offline) {
            set((state) => ({ offline: { ...state.offline, [userId]: offline } }))
          },

          enqueue(input) {
            const record = {
              ...input,
              id: input.payload.clientSubmissionId,
              queuedAt: Date.now(),
              status: "queued",
              attempts: 0,
              lastAttemptAt: null,
              lastError: null,
              officialReference: null,
              syncedAt: null,
            } as QueuedRecord
            // The same submission is queued once, however often the button is pressed.
            if (!get().records.some((r) => r.id === record.id)) set((state) => ({ records: [...state.records, record] }))
            return get().records.find((r) => r.id === record.id)!
          },

          async synchronize(userId, { retry, ids }) {
            const summary: SyncSummary = { synchronized: 0, failed: 0, attention: 0 }
            if (inFlight.has(userId)) return summary
            inFlight.add(userId)
            try {
              const eligible = (r: QueuedRecord) => r.status === "queued" || (retry && (r.status === "failed" || r.status === "requires_attention"))
              const targets = get().records.filter((r) => r.ownerId === userId && eligible(r) && (!ids || ids.includes(r.id)))
              for (const record of targets) {
                const now = Date.now()
                patch(record.id, { status: "synchronizing", attempts: record.attempts + 1, lastAttemptAt: now })
                const { mutate } = useBankingStore.getState()
                const result =
                  record.kind === "collection"
                    ? await mutate((s) => s.submitCollection({ ...record.payload, queuedAt: record.queuedAt }))
                    : await mutate((s) => s.recordFieldVisit({ ...record.payload, queuedAt: record.queuedAt }))
                if (result.ok) {
                  const reference = "transaction" in result.data ? result.data.transaction.id : result.data.visit.id
                  patch(record.id, { status: "synchronized", officialReference: reference, syncedAt: Date.now(), lastError: null })
                  summary.synchronized += 1
                } else {
                  const attention = NEEDS_ATTENTION.includes(result.error.code)
                  const detail = result.error.fields ? Object.values(result.error.fields).join(" ") : ""
                  patch(record.id, { status: attention ? "requires_attention" : "failed", lastError: [result.error.message, detail].filter(Boolean).join(" ") })
                  if (attention) summary.attention += 1
                  else summary.failed += 1
                }
              }
              set((state) => ({ lastAttempt: { ...state.lastAttempt, [userId]: Date.now() } }))
              return summary
            } finally {
              inFlight.delete(userId)
            }
          },
        }
      },
      {
        name: "nkrankwanta-demo-offline-queue",
        version: 1,
        storage: createJSONStorage(() => localStorage),
        partialize: (state) => ({ records: state.records, offline: state.offline, lastAttempt: state.lastAttempt }),
        // A record interrupted mid-synchronization (tab closed or reloaded) is queued again.
        // Its idempotency key guarantees a retry cannot create a second record.
        merge: (persisted, current) => {
          const saved = persisted as Partial<QueueState> | undefined
          if (!saved || !Array.isArray(saved.records)) return current
          return {
            ...current,
            records: saved.records.map((r) => (r.status === "synchronizing" ? { ...r, status: "queued" as const } : r)),
            offline: saved.offline ?? {},
            lastAttempt: saved.lastAttempt ?? {},
          }
        },
      }
    )
  )

  /*
   * Records belong to the demo dataset they were queued against. When the
   * dataset is regenerated by "Reset Demo Data", the queue is cleared with it,
   * because the customers, accounts and visits it referred to were replaced.
   */
  useBankingStore.subscribe((state) => {
    const generatedAt = state.data?.meta.generatedAt
    if (generatedAt === undefined) return
    const { records } = store.getState()
    if (records.some((r) => r.datasetGeneratedAt !== generatedAt)) {
      store.setState({ records: records.filter((r) => r.datasetGeneratedAt === generatedAt) })
    }
  })
  return store
}

/** Records owned by one collector, newest first. Other users' records are never returned. */
export function ownQueue(records: readonly QueuedRecord[], userId: string): QueuedRecord[] {
  return records.filter((r) => r.ownerId === userId).sort((a, b) => b.queuedAt - a.queuedAt)
}

/** Records still waiting to reach the banking service: queued, synchronizing, failed or needing attention. */
export function unsynchronizedCount(records: readonly QueuedRecord[], userId: string): number {
  return records.filter((r) => r.ownerId === userId && r.status !== "synchronized").length
}
