/**
 * Application mode, fixed at build time from non-secret Vite variables.
 *
 * - "demo": VITE_ENABLE_DEMO_AUTH=true and VITE_ENABLE_DEMO_DATA=true. Fictional
 *   identities and records only; nothing reaches the backend.
 * - "live": both flags false (or unset) and VITE_API_BASE_URL set. Real Better
 *   Auth sessions; banking modules show "not connected" until their APIs exist.
 * - "misconfigured": any mixed combination, or live without an API URL. The
 *   app refuses to start rather than mixing real identities with demo data.
 */
export type AppMode = "demo" | "live" | "misconfigured"

// Plain comparisons of build-time constants, so the bundler removes the
// demo services and fixtures entirely from live builds.
const demoAuth = import.meta.env.VITE_ENABLE_DEMO_AUTH === "true"
const demoData = import.meta.env.VITE_ENABLE_DEMO_DATA === "true"
const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "")

export const IS_DEMO = demoAuth && demoData
/** Both demo flags off. Combined with a valid API URL this is live mode. */
export const IS_LIVE = !demoAuth && !demoData

export const APP_MODE: AppMode = IS_DEMO
  ? "demo"
  : IS_LIVE && /^https?:\/\/[^/]+$/.test(apiBaseUrl)
    ? "live"
    : "misconfigured"

/** Origin of the Express API (no trailing slash). Empty outside live mode. */
export const API_BASE_URL = APP_MODE === "live" ? apiBaseUrl : ""
