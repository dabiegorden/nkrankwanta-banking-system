import { REGEXP_ONLY_DIGITS } from "input-otp"

import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"

export const CODE_LENGTH = 6

/** Six-digit one-time code input shared by the verification and 2FA screens. */
export function CodeInput({
  id,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  autoFocus,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  autoFocus?: boolean
}) {
  return (
    <InputOTP
      id={id}
      name={id}
      maxLength={CODE_LENGTH}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      autoComplete="one-time-code"
      autoFocus={autoFocus}
      value={value}
      onChange={onChange}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      containerClassName="w-full justify-center"
    >
      <InputOTPGroup className="w-full justify-center gap-1.5 min-[360px]:gap-2 sm:gap-3">
        {Array.from({ length: CODE_LENGTH }, (_, index) => (
          <InputOTPSlot
            key={index}
            index={index}
            aria-invalid={invalid || undefined}
            className="h-12 max-w-13 min-w-0 flex-1 rounded-lg border bg-elevated/60 font-heading text-xl font-semibold first:rounded-lg last:rounded-lg sm:h-13 dark:bg-elevated/60"
          />
        ))}
      </InputOTPGroup>
    </InputOTP>
  )
}
