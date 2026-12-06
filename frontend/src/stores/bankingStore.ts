/**
 * Shared banking state for every portal.
 *
 * Holds the latest read-only snapshot returned by the banking service. Pages
 * never mutate it directly: they call `mutate` with a service operation, and
 * the snapshot is refreshed only after the service accepts the change. The
 * snapshot contains fictional demo records only — never credentials.
 */
import { create } from "zustand"

import { touchNow } from "@/hooks/use-now"
import { bankingService } from "@/src/services/banking.service"
import { useAuthStore } from "@/src/stores/authStore"
import type { BankingDataset, BankingResult, BankingService } from "@/src/types/banking.types"

export type BankingStatus = "idle" | "loading" | "ready" | "error"

type BankingState = {
  data: BankingDataset | null
  status: BankingStatus
  error: string | null
}

type BankingActions = {
  /** Loads the dataset once; pass force to re-read it. */
  load: (options?: { force?: boolean }) => Promise<void>
  /** Runs a service operation and refreshes the snapshot when it succeeds. */
  mutate: <T>(operation: (service: BankingService) => Promise<BankingResult<T>>) => Promise<BankingResult<T>>
  resetDemoData: () => Promise<BankingResult<BankingDataset>>
}

/** Increases on every identity change, so results loaded for an earlier user are dropped. */
let loadGeneration = 0

/*
 * Created by a factory annotated as pure, so a live build — where nothing
 * uses this demo store — drops it, its identity subscription and the demo
 * banking service entirely.
 */
export const useBankingStore = /* @__PURE__ */ createBankingStore()

function createBankingStore() {
  const store = create<BankingState & BankingActions>()((set, get) => ({
    data: null,
    status: "idle",
    error: null,

    async load(options) {
      const { status } = get()
      if (status === "loading" || (status === "ready" && !options?.force)) return
      set({ status: "loading", error: null })
      const generation = loadGeneration
      const result = await bankingService.load()
      if (generation !== loadGeneration) return
      if (result.ok) set({ data: result.data, status: "ready" })
      else set({ status: "error", error: result.error.message })
    },

    async mutate(operation) {
      const generation = loadGeneration
      const result = await operation(bankingService)
      if (generation !== loadGeneration) return result
      if (result.ok) {
        // New records carry the current time; advance the shared clock so period filters include them.
        touchNow()
        const refreshed = await bankingService.load()
        if (refreshed.ok) set({ data: refreshed.data, status: "ready", error: null })
      } else if (result.error.code !== "unauthenticated" && result.error.code !== "service_unavailable") {
        // Refused actions are written to the audit trail; refresh so it shows them.
        const refreshed = await bankingService.load()
        if (refreshed.ok) set({ data: refreshed.data })
      }
      return result
    },

    async resetDemoData() {
      const result = await bankingService.resetDemoData()
      if (result.ok) {
        touchNow()
        set({ data: result.data, status: "ready", error: null })
      }
      return result
    },
  }))

  /*
   * The snapshot is scoped to the signed-in user (a collector receives only
   * their own records), so it is discarded whenever the identity changes —
   * sign-out, session expiry or signing in as someone else — and reloaded
   * for the next user. In-flight loads for a previous user are ignored.
   */
  useAuthStore.subscribe((state, previous) => {
    if (state.user?.id !== previous.user?.id) {
      loadGeneration += 1
      store.setState({ data: null, status: "idle", error: null })
    }
  })
  return store
}

/** The loaded dataset. Only call beneath the dashboard layout, which waits for it. */
export function useBankingData(): BankingDataset {
  const data = useBankingStore((state) => state.data)
  if (!data) throw new Error("useBankingData must be used after the banking data has loaded.")
  return data
}
