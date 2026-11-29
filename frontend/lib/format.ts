import type { DateFormatPreference } from "@/src/types/banking.types"

export const LOCALE = "en-GH"
export const TIME_ZONE = "Africa/Accra"
export const CURRENCY = "GHS"

const ghsFormatter = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: CURRENCY,
})

const compactGhsFormatter = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: CURRENCY,
  notation: "compact",
  maximumFractionDigits: 1,
})

const numberFormatter = new Intl.NumberFormat(LOCALE)

/**
 * Formats an amount held in integer pesewas (minor units) as Ghana cedis.
 * Display only — authoritative amounts must stay in exact minor units.
 */
export function formatGhs(pesewas: number): string {
  return ghsFormatter.format(pesewas / 100)
}

/** Short form for chart axes and tight KPI tiles, e.g. GH₵ 1.2M. */
export function formatGhsCompact(pesewas: number): string {
  return compactGhsFormatter.format(pesewas / 100)
}

export function formatNumber(value: number): string {
  return numberFormatter.format(value)
}

/* --------------------------------------------------------------- dates -- */

const partsFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})
const monthFormatter = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, month: "short" })
const timeFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

let datePattern: DateFormatPreference = "dd MMM yyyy"

/** Applies the date-format preference from system settings. */
export function setDatePattern(pattern: DateFormatPreference) {
  datePattern = pattern
}

/** Calendar date in Africa/Accra using the configured pattern. */
export function formatDate(timestamp: number): string {
  const parts = Object.fromEntries(partsFormatter.formatToParts(timestamp).map((p) => [p.type, p.value]))
  if (datePattern === "dd/MM/yyyy") return `${parts.day}/${parts.month}/${parts.year}`
  if (datePattern === "yyyy-MM-dd") return `${parts.year}-${parts.month}-${parts.day}`
  return `${parts.day} ${monthFormatter.format(timestamp)} ${parts.year}`
}

export function formatTime(timestamp: number): string {
  return timeFormatter.format(timestamp)
}

export function formatDateTime(timestamp: number): string {
  return `${formatDate(timestamp)} · ${formatTime(timestamp)}`
}

/** "5 minutes ago", "in 3 days" — relative to the given reference time. */
export function formatRelative(timestamp: number, now: number): string {
  const diff = timestamp - now
  const abs = Math.abs(diff)
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" })
  if (abs < 60_000) return diff <= 0 ? "just now" : "in under a minute"
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute")
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour")
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), "day")
  return formatDate(timestamp)
}

/** Elapsed time as "3d 4h", "5h 12m" or "18m". */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

/** Value for an <input type="date"> in the local calendar. */
export function toDateInputValue(timestamp: number): string {
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** Parses an <input type="date"> value as local midnight; NaN when empty. */
export function fromDateInputValue(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.NaN
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).getTime()
}

/** Value for an <input type="datetime-local"> in the local calendar, to the minute. */
export function toDateTimeInputValue(timestamp: number): string {
  const date = new Date(timestamp)
  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")
  return `${toDateInputValue(timestamp)}T${hours}:${minutes}`
}

/** Parses an <input type="datetime-local"> value as local time; NaN when empty or malformed. */
export function fromDateTimeInputValue(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return Number.NaN
  const [, year, month, day, hours, minutes] = match.map(Number)
  return new Date(year, month - 1, day, hours, minutes).getTime()
}

/** Initials for avatars, e.g. "Kofi Mensah" → "KM". */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("")
}
