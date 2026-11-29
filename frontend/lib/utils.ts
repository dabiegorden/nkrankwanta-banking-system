export { cn } from "cn"

/**
 * A random identifier for one field submission, used as its idempotency key.
 * `crypto.randomUUID` needs a secure context, so plain HTTP on a local
 * network (e.g. testing on a phone) falls back to `getRandomValues`.
 */
export function createSubmissionId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

/** Case-insensitive match of a search query against several text fields. */
export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return fields.some((field) => field?.toLowerCase().includes(q))
}
