/**
 * LIVE OFFLINE QUEUE — collections and visits a Collector recorded while the
 * device had no connection, waiting to be sent to the bank's API.
 *
 * Kept separate from the demonstration queue (offlineQueueStore.ts, which
 * depends on the demo dataset) so demo records can never reach the live API
 * and live records never mix with demo data. Queued records are NOT banking
 * records: they have no transaction reference, have not been received by the
 * bank and are shown as UNSYNCHRONIZED until the server confirms them.
 *
 * Stored on this device only: the minimum needed to retry the submission
 * (identifiers, amount, method, times, notes) plus a customer reference and a
 * masked account number for display. Never credentials, tokens, KYC data or
 * customer lists. Browser storage is not encrypted; there is no service
 * worker or background sync. Each record belongs to the Collector who queued
 * it and is only listed or sent for that signed-in user.
 */
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { fieldOperationsService as api, type CollectionPayload, type VisitPayload } from "@/src/services/field-operations.service"

export type LiveQueueStatus = "queued" | "synchronizing" | "synchronized" | "failed" | "requires_attention"

type Base = {
  /** The client submission identifier: the idempotency key reused on every retry. */
  id: string
  ownerId: string
  queuedAt: string
  /** Display only: customer reference and masked account. */
  label: string
  status: LiveQueueStatus
  attempts: number
  lastAttemptAt: string | null
  lastError: string | null
  /** The official reference, only after the server confirmed the submission. */
  officialReference: string | null
  serverId: string | null
  syncedAt: string | null
}

export type LiveQueuedRecord = (Base & { kind: "collection"; payload: CollectionPayload }) | (Base & { kind: "visit"; payload: VisitPayload })

export type NewLiveRecord =
  | { kind: "collection"; ownerId: string; label: string; payload: CollectionPayload }
  | { kind: "visit"; ownerId: string; label: string; payload: VisitPayload }

export type LiveSyncSummary = { synchronized: number; failed: number; attention: number; stopped: boolean }

type State = { records: LiveQueuedRecord[] }
type Actions = {
  enqueue: (record: NewLiveRecord) => LiveQueuedRecord
  /** Sends this user's queued (and, when asked, failed) records one at a time. */
  synchronize: (userId: string, options?: { retry?: boolean; ids?: string[] }) => Promise<LiveSyncSummary>
  /** Removes a confirmed record from this device. Unsynchronized records cannot be discarded silently. */
  clearSynchronized: (userId: string) => void
}

const inFlight = new Set<string>()

export const useLiveFieldQueueStore = create<State & Actions>()(
  persist(
    (set, get) => {
      const patch = (id: string, change: Partial<Base>) =>
        set((state) => ({ records: state.records.map((r) => (r.id === id ? ({ ...r, ...change } as LiveQueuedRecord) : r)) }))
      return {
        records: [],

        enqueue(input) {
          const queuedAt = new Date().toISOString()
          const record = {
            ...input,
            payload: { ...input.payload, queuedAt },
            id: input.payload.clientSubmissionId,
            queuedAt,
            status: "queued",
            attempts: 0,
            lastAttemptAt: null,
            lastError: null,
            officialReference: null,
            serverId: null,
            syncedAt: null,
          } as LiveQueuedRecord
          if (!get().records.some((r) => r.id === record.id)) set((state) => ({ records: [...state.records, record] }))
          return get().records.find((r) => r.id === record.id)!
        },

        async synchronize(userId, { retry = false, ids } = {}) {
          const summary: LiveSyncSummary = { synchronized: 0, failed: 0, attention: 0, stopped: false }
          if (inFlight.has(userId)) return summary
          inFlight.add(userId)
          try {
            const eligible = (r: LiveQueuedRecord) => r.status === "queued" || (retry && (r.status === "failed" || r.status === "requires_attention"))
            const targets = get().records.filter((r) => r.ownerId === userId && eligible(r) && (!ids || ids.includes(r.id)))
            for (const record of targets) {
              patch(record.id, { status: "synchronizing", attempts: record.attempts + 1, lastAttemptAt: new Date().toISOString() })
              const result = record.kind === "collection" ? await api.submitCollection(record.payload) : await api.recordVisit(record.payload)
              if (result.ok) {
                const official = "collection" in result.data ? result.data.collection : result.data.visit
                patch(record.id, { status: "synchronized", officialReference: official.reference, serverId: official.id, syncedAt: new Date().toISOString(), lastError: null })
                summary.synchronized += 1
                continue
              }
              const { status, message, fields } = result.error
              const detail = fields ? Object.values(fields).join(" ") : ""
              // Network, rate-limit and server errors can simply be retried; refusals need the Collector's review.
              const retryable = status === 0 || status === 429 || status >= 500
              patch(record.id, { status: retryable ? "failed" : "requires_attention", lastError: [message, detail].filter(Boolean).join(" ") })
              if (retryable) summary.failed += 1
              else summary.attention += 1
              // The session ended or the network dropped: stop and keep the rest queued.
              if (status === 0 || status === 401 || status === 403) {
                summary.stopped = true
                break
              }
            }
            return summary
          } finally {
            inFlight.delete(userId)
          }
        },

        clearSynchronized(userId) {
          set((state) => ({ records: state.records.filter((r) => !(r.ownerId === userId && r.status === "synchronized")) }))
        },
      }
    },
    {
      name: "nkrankwanta-live-field-queue",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ records: state.records }),
      // A record interrupted mid-send is queued again; its idempotency key prevents a second transaction.
      merge: (persisted, current) => {
        const saved = persisted as Partial<State> | undefined
        if (!saved || !Array.isArray(saved.records)) return current
        return { ...current, records: saved.records.map((r) => (r.status === "synchronizing" ? { ...r, status: "queued" as const } : r)) }
      },
    }
  )
)

/** The signed-in Collector's own records, newest first. Other users' records are never returned. */
export function ownLiveQueue(records: readonly LiveQueuedRecord[], userId: string | undefined): LiveQueuedRecord[] {
  return userId ? records.filter((r) => r.ownerId === userId).sort((a, b) => b.queuedAt.localeCompare(a.queuedAt)) : []
}

export function unsynchronizedLiveCount(records: readonly LiveQueuedRecord[], userId: string | undefined): number {
  return userId ? records.filter((r) => r.ownerId === userId && r.status !== "synchronized").length : 0
}

/** True for request failures that mean "no connection": the record should be queued instead of lost. */
export const isNetworkFailure = (error: { status: number }) => error.status === 0
