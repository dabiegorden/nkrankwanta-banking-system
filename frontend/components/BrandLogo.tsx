import { useId } from "react"
import { cn } from "@/lib/utils"

/** Original brand mark for the prototype (not an official bank logo). */
export function BrandMark({ className }: { className?: string }) {
  const gradientId = useId()

  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden="true"
      focusable="false"
      className={cn("size-9 shrink-0", className)}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="0"
          y1="0"
          x2="40"
          y2="40"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#FFA580" />
          <stop offset="0.55" stopColor="#FF8050" />
          <stop offset="1" stopColor="#E85A26" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="9" fill={`url(#${gradientId})`} />
      <path
        d="M12 28.5V11.5L28 28.5V11.5"
        fill="none"
        stroke="#0D1110"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="31.5" cy="8.5" r="3" fill="#8064FF" />
    </svg>
  )
}

type BrandLogoProps = {
  className?: string
  /** Shows the "Management System" descriptor beneath the bank name. */
  showDescriptor?: boolean
}

export function BrandLogo({ className, showDescriptor = false }: BrandLogoProps) {
  return (
    <span className={cn("flex items-center gap-3", className)}>
      <BrandMark />
      <span className="flex flex-col leading-none">
        <span className="font-heading text-[0.95rem] font-bold tracking-tight text-foreground">
          Nkrankwanta
        </span>
        {/* Keeps the words separate in the accessible text ("Nkrankwanta Community Bank"), so link names match it (WCAG 2.5.3). */}
        <span className="sr-only"> </span>
        <span className="mt-1 text-[0.68rem] font-semibold tracking-[0.16em] text-subtle-foreground uppercase">
          Community Bank
        </span>
        {showDescriptor && <span className="sr-only"> </span>}
        {showDescriptor && (
          <span className="mt-1.5 text-xs text-muted-foreground">
            Management System
          </span>
        )}
      </span>
    </span>
  )
}
