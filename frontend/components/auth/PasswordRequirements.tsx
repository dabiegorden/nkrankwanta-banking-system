import { CircleCheck, Circle } from "lucide-react"

import { Progress, ProgressLabel } from "@/components/ui/progress"
import {
  getPasswordStrength,
  PASSWORD_RULES,
  STRENGTH_LABELS,
  type PasswordStrength,
} from "@/lib/password-policy"
import { cn } from "@/lib/utils"

const STRENGTH_STYLES: Record<PasswordStrength, { value: number; bar: string; text: string }> = {
  none: { value: 0, bar: "[&_[data-slot=progress-indicator]]:bg-muted", text: "text-muted-foreground" },
  weak: { value: 25, bar: "[&_[data-slot=progress-indicator]]:bg-destructive", text: "text-destructive" },
  fair: { value: 50, bar: "[&_[data-slot=progress-indicator]]:bg-warning", text: "text-warning" },
  good: { value: 75, bar: "[&_[data-slot=progress-indicator]]:bg-primary", text: "text-primary" },
  strong: { value: 100, bar: "[&_[data-slot=progress-indicator]]:bg-success", text: "text-success" },
}

type PasswordRequirementsProps = {
  id: string
  password: string
  /** When provided, also reports whether the confirmation matches. */
  confirmPassword?: string
}

function Requirement({ met, label }: { met: boolean; label: string }) {
  const Icon = met ? CircleCheck : Circle
  return (
    <li
      className={cn(
        "flex items-center gap-2 text-[0.8rem] transition-colors",
        met ? "text-foreground" : "text-muted-foreground"
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", met ? "text-success" : "text-input")} />
      {label}
      <span className="sr-only">{met ? "(met)" : "(not met)"}</span>
    </li>
  )
}

/** Strength meter and live checklist for the demonstration password policy. */
export function PasswordRequirements({ id, password, confirmPassword }: PasswordRequirementsProps) {
  const strength = getPasswordStrength(password)
  const style = STRENGTH_STYLES[strength]
  const label = STRENGTH_LABELS[strength]

  return (
    <div id={id} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3.5">
      <Progress
        value={style.value}
        getAriaValueText={() => label}
        className={cn("gap-2", style.bar)}
      >
        <ProgressLabel className="text-xs font-medium text-subtle-foreground">
          Password strength
        </ProgressLabel>
        <span className={cn("ml-auto text-xs font-semibold", style.text)}>{label}</span>
      </Progress>

      <ul aria-label="Password requirements" className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {PASSWORD_RULES.map((rule) => (
          <Requirement key={rule.id} met={rule.test(password)} label={rule.label} />
        ))}
        {confirmPassword !== undefined && (
          <Requirement
            met={confirmPassword.length > 0 && confirmPassword === password}
            label="Passwords match"
          />
        )}
      </ul>
    </div>
  )
}
