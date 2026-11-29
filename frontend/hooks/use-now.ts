import { useSyncExternalStore } from "react"

const TICK_MS = 60_000
let now = Date.now()
const listeners = new Set<() => void>()
let timer: number | undefined

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (timer === undefined) {
    timer = window.setInterval(() => {
      now = Date.now()
      listeners.forEach((l) => l())
    }, TICK_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.clearInterval(timer)
      timer = undefined
    }
  }
}

/**
 * The current time, refreshed once a minute, shared by every subscriber so
 * relative times ("waiting 3h"), overdue states and period filters stay in step.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => now)
}

/** Refreshes the shared clock immediately, e.g. after a mutation. */
export function touchNow() {
  now = Date.now()
  listeners.forEach((l) => l())
}
