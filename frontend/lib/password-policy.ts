import { IS_DEMO } from "@/src/services/app-mode"

/**
 * Password policy shown by the reset and change-password forms.
 * Live: the server policy (12 to 128 characters; passphrases welcome, no
 * composition rules), which the server enforces independently.
 * Demo: the original demonstration rules used by the demo auth service.
 */

export type PasswordRule = {
  id: string
  label: string
  test: (password: string) => boolean
}

const DEMO_RULES: readonly PasswordRule[] = [
  { id: "length", label: "At least 8 characters", test: (p) => p.length >= 8 },
  { id: "uppercase", label: "One uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { id: "lowercase", label: "One lowercase letter", test: (p) => /[a-z]/.test(p) },
  { id: "number", label: "One number", test: (p) => /\d/.test(p) },
  { id: "special", label: "One special character", test: (p) => /[^A-Za-z0-9\s]/.test(p) },
]

export const PASSWORD_MIN_LENGTH = 12
export const PASSWORD_MAX_LENGTH = 128

const LIVE_RULES: readonly PasswordRule[] = [
  { id: "length", label: `At least ${PASSWORD_MIN_LENGTH} characters`, test: (p) => p.length >= PASSWORD_MIN_LENGTH },
  { id: "max", label: `No more than ${PASSWORD_MAX_LENGTH} characters`, test: (p) => p.length > 0 && p.length <= PASSWORD_MAX_LENGTH },
]

export const PASSWORD_RULES: readonly PasswordRule[] = IS_DEMO ? DEMO_RULES : LIVE_RULES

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
  if (!IS_DEMO) {
    // Length dominates: a long passphrase is strong without symbols.
    const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length
    if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) return "weak"
    if (password.length >= 20 || (password.length >= 16 && variety >= 2)) return "strong"
    return password.length >= 14 || variety >= 3 ? "good" : "fair"
  }
  const met = PASSWORD_RULES.filter((rule) => rule.test(password)).length
  if (met <= 2) return "weak"
  if (met < PASSWORD_RULES.length) return "fair"
  return password.length >= 12 ? "strong" : "good"
}
