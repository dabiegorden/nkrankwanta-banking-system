/** Basic format check for client feedback; the server performs final validation. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim())
}

/** Usernames and emails are matched without surrounding whitespace or case. */
export function normalizeIdentifier(value: string): string {
  return value.trim().toLowerCase()
}
