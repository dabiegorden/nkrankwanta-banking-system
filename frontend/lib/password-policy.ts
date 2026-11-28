/**
 * Demonstration password policy shared by the reset form and the demo auth
 * service. The production policy is defined and enforced server-side later.
 */

export type PasswordRule = {
  id: string
  label: string
  test: (password: string) => boolean
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  { id: "length", label: "At least 8 characters", test: (p) => p.length >= 8 },
  { id: "uppercase", label: "One uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { id: "lowercase", label: "One lowercase letter", test: (p) => /[a-z]/.test(p) },
  { id: "number", label: "One number", test: (p) => /\d/.test(p) },
  { id: "special", label: "One special character", test: (p) => /[^A-Za-z0-9\s]/.test(p) },
]

export type PasswordStrength = "none" | "weak" | "fair" | "good" | "strong"

export const STRENGTH_LABELS: Record<PasswordStrength, string> = {
  none: "Not entered",
  weak: "Weak",
  fair: "Fair",
  good: "Good",
  strong: "Strong",
}

export function meetsPasswordPolicy(password: string): boolean {
  return PASSWORD_RULES.every((rule) => rule.test(password))
}

export function getPasswordStrength(password: string): PasswordStrength {
  if (!password) return "none"
  const met = PASSWORD_RULES.filter((rule) => rule.test(password)).length
  if (met <= 2) return "weak"
  if (met < PASSWORD_RULES.length) return "fair"
  return password.length >= 12 ? "strong" : "good"
}
