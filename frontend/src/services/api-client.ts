import { API_BASE_URL } from "@/src/services/app-mode"

/**
 * Minimal JSON client for the versioned Express API. Requests always carry the
 * HttpOnly Better Auth session cookie (credentials: "include"); nothing
 * authentication-related is read from or written to browser storage.
 */

export interface ApiError {
  status: number
  code: string
  message: string
  fields?: Record<string, string>
  retryAfter?: number
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError }

/** Session-level failures the auth store reacts to (401 and specific 403 codes). */
export type SessionFailure = "UNAUTHENTICATED" | "ACCOUNT_INACTIVE" | "TWO_FACTOR_ENROLLMENT_REQUIRED"

let sessionFailureListener: ((failure: SessionFailure) => void) | null = null

export function onSessionFailure(listener: (failure: SessionFailure) => void) {
  sessionFailureListener = listener
}

let stepUpListener: (() => void) | null = null

/** Called when a sensitive action needs the authenticator code again (code-only step-up). */
export function onStepUpRequired(listener: (() => void) | null) {
  stepUpListener = listener
}

const REQUEST_TIMEOUT_MS = 15_000

export function retryAfterSeconds(response: Response): number | undefined {
  const value = Number(response.headers.get("Retry-After"))
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export async function apiRequest<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; file?: Blob; query?: Record<string, string | number | undefined> } = {}
): Promise<ApiResult<T>> {
  const url = new URL(`${API_BASE_URL}/api/v1${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value))
  }

  let response: Response
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      credentials: "include",
      headers: options.file ? { "Content-Type": options.file.type } : options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: options.file ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    return {
      ok: false,
      error: { status: 0, code: "NETWORK_ERROR", message: "The bank server could not be reached. Check your connection and try again." },
    }
  }

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: T }
    | { ok: false; error: { code: string; message: string; fields?: Record<string, string> } }
    | null

  if (response.ok && payload?.ok) return { ok: true, data: payload.data }

  const error: ApiError = {
    status: response.status,
    code: payload && !payload.ok ? payload.error.code : "SERVICE_UNAVAILABLE",
    message: payload && !payload.ok ? payload.error.message : "The service is temporarily unavailable. Please try again later.",
    fields: payload && !payload.ok ? payload.error.fields : undefined,
    retryAfter: retryAfterSeconds(response),
  }
  if (error.code === "REAUTHENTICATION_REQUIRED") stepUpListener?.()
  if (response.status === 401) sessionFailureListener?.("UNAUTHENTICATED")
  else if (error.code === "ACCOUNT_INACTIVE" || error.code === "TWO_FACTOR_ENROLLMENT_REQUIRED") {
    sessionFailureListener?.(error.code)
  }
  return { ok: false, error }
}

/**
 * Downloads a server-generated file (e.g. a CSV export) and hands it to the
 * browser. Errors keep the API envelope so limits such as EXPORT_TOO_LARGE
 * can be explained to the user.
 */
export async function apiDownload(path: string, query: Record<string, string | number | undefined>, fallbackName: string): Promise<ApiResult<{ fileName: string }>> {
  const url = new URL(`${API_BASE_URL}/api/v1${path}`)
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") url.searchParams.set(key, String(value))
  let response: Response
  try {
    response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(60_000) })
  } catch {
    return { ok: false, error: { status: 0, code: "NETWORK_ERROR", message: "The bank server could not be reached. Check your connection and try again." } }
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { code: string; message: string } } | null
    if (response.status === 401) sessionFailureListener?.("UNAUTHENTICATED")
    return { ok: false, error: { status: response.status, code: payload?.error?.code ?? "SERVICE_UNAVAILABLE", message: payload?.error?.message ?? "The export could not be generated." } }
  }
  const fileName = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName
  const href = URL.createObjectURL(await response.blob())
  const link = document.createElement("a")
  link.href = href
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
  return { ok: true, data: { fileName } }
}

/** Downloads a protected binary (e.g. a KYC image) with the session cookie. */
export async function apiBlob(path: string): Promise<Blob | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1${path}`, { credentials: "include", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    return response.ok ? await response.blob() : null
  } catch {
    return null
  }
}
