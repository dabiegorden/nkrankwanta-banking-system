/** Basic format check for client feedback; the server performs final validation. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim())
}

/** Usernames and emails are matched without surrounding whitespace or case. */
export function normalizeIdentifier(value: string): string {
  return value.trim().toLowerCase()
}

const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,30})[a-z0-9]$/
const PHONE_PATTERN = /^\+?[0-9 ()-]{9,20}$/

/** Lowercase letters, digits, dots, dashes and underscores; 3–32 characters. */
export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value.trim())
}

export function isValidPhone(value: string): boolean {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, "")
  return PHONE_PATTERN.test(trimmed) && digits.length >= 9 && digits.length <= 15
}
