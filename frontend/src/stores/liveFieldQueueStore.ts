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
  /** The server's refusal code, used to explain the next step (see refusalGuidance). */
  errorCode?: string | null
  /** Retryable failures only: the earliest time automatic synchronization tries again. */
  nextAttemptAt?: string | null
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
  /**
   * Sends this user's queued records one at a time, in the order saved. `retry`
   * also sends network/server failures; `due` sends only failures whose backoff
   * has elapsed. Refused records (4xx) are sent again only when named in `ids`.
   */
  synchronize: (userId: string, options?: { retry?: boolean; due?: boolean; ids?: string[] }) => Promise<LiveSyncSummary>
  /** Removes one refused record of this user after the Collector confirmed it. Amounts are never altered. */
  discard: (userId: string, id: string) => void
  /** Removes a confirmed record from this device. Unsynchronized records cannot be discarded silently. */
  clearSynchronized: (userId: string) => void
}

const inFlight = new Set<string>()

/** Exponential backoff with full jitter: 30 s, 1 min, 2 min … capped at 15 min. */
export function backoffMs(attempts: number, random = Math.random()): number {
  const ceiling = Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000)
  return Math.round(ceiling / 2 + (ceiling / 2) * random)
}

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

        async synchronize(userId, { retry = false, due = false, ids } = {}) {
          const summary: LiveSyncSummary = { synchronized: 0, failed: 0, attention: 0, stopped: false }
          if (inFlight.has(userId)) return summary
          inFlight.add(userId)
          try {
            const now = Date.now()
            const eligible = (r: LiveQueuedRecord) =>
              r.status === "queued" ||
              (r.status === "failed" && (retry || Boolean(ids) || (due && Date.parse(r.nextAttemptAt ?? "") <= now))) ||
              (r.status === "requires_attention" && Boolean(ids))
            const targets = get()
              .records.filter((r) => r.ownerId === userId && eligible(r) && (!ids || ids.includes(r.id)))
              .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
            for (const record of targets) {
              patch(record.id, { status: "synchronizing", attempts: record.attempts + 1, lastAttemptAt: new Date().toISOString() })
              const result = record.kind === "collection" ? await api.submitCollection(record.payload) : await api.recordVisit(record.payload)
              if (result.ok) {
                const official = "collection" in result.data ? result.data.collection : result.data.visit
                patch(record.id, { status: "synchronized", officialReference: official.reference, serverId: official.id, syncedAt: new Date().toISOString(), lastError: null, errorCode: null, nextAttemptAt: null })
                summary.synchronized += 1
                continue
              }
              const { status, code, message, fields } = result.error
              const detail = fields ? Object.values(fields).join(" ") : ""
              // The session ended: nothing was refused, so keep the record saved for the same user's next sign-in.
              if (status === 401) {
                patch(record.id, { status: "queued", lastError: "Not sent: sign in again to send it." })
                summary.stopped = true
                break
              }
              // Network, rate-limit and server errors can simply be retried; refusals need the Collector's review.
              const retryable = status === 0 || status === 429 || status >= 500
              patch(record.id, {
                status: retryable ? "failed" : "requires_attention",
                lastError: [message, detail].filter(Boolean).join(" "),
                errorCode: code,
                // The same submission identifier is reused on every retry, so the server can never record it twice.
                nextAttemptAt: retryable ? new Date(Date.now() + backoffMs(record.attempts + 1)).toISOString() : null,
              })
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

        discard(userId, id) {
          set((state) => ({ records: state.records.filter((r) => !(r.id === id && r.ownerId === userId && r.status === "requires_attention")) }))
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

/** Plain-language reason and next step for a record the bank refused. */
export function refusalGuidance(record: Pick<LiveQueuedRecord, "errorCode" | "lastError">): { reason: string; next: string } {
  const reason = record.lastError ?? "The bank refused this record."
  switch (record.errorCode) {
    case "NOT_FOUND":
      return { reason: "This customer or visit is no longer assigned to you (reassigned or closed).", next: "Discard it and tell your supervisor; the cash must be handled at the branch." }
    case "ACCOUNT_NOT_ELIGIBLE":
      return { reason, next: "The account is frozen or closed. Discard it and return the cash or hand it in at the branch." }
    case "CUSTOMER_NOT_ELIGIBLE":
    case "LOAN_NOT_ELIGIBLE":
      return { reason, next: "Discard it and ask the branch to check the customer's KYC, status or loan before collecting again." }
    case "IDEMPOTENCY_CONFLICT":
      return { reason, next: "Discard this copy and enter the collection again as a new record." }
    case "VALIDATION_ERROR":
      return /branch/i.test(reason)
        ? { reason, next: "Records older than 14 days are entered at the branch. Discard it here and take the details to the branch." }
        : { reason, next: "Discard it and enter the collection again with the corrected details." }
    default:
      return { reason, next: "Review the reason, then try again or discard it." }
  }
}

/** True for request failures that mean "no connection": the record should be queued instead of lost. */
export const isNetworkFailure = (error: { status: number }) => error.status === 0
