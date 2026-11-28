import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

import { BrandLogo } from "@/components/BrandLogo"
import { cn } from "@/lib/utils"

type Tone = "primary" | "success" | "destructive"

const TONES: Record<Tone, string> = {
  primary: "bg-primary/10 text-primary ring-primary/35 shadow-[0_0_40px_-8px_rgba(255,128,80,0.55)]",
  success: "bg-success/10 text-success ring-success/35 shadow-[0_0_40px_-8px_rgba(52,211,153,0.5)]",
  destructive:
    "bg-destructive/10 text-destructive ring-destructive/35 shadow-[0_0_40px_-8px_rgba(239,68,68,0.5)]",
}

type AuthHeadingProps = {
  title: string
  description: ReactNode
  /** Circular icon badge above the title; omit to show the brand instead. */
  icon?: LucideIcon
  tone?: Tone
}

/** Page heading used at the top of every authentication card. */
export function AuthHeading({ title, description, icon: Icon, tone = "primary" }: AuthHeadingProps) {
  return (
    <div className="flex flex-col items-center text-center">
      {Icon ? (
        <span
          className={cn("flex size-16 items-center justify-center rounded-full ring-2", TONES[tone])}
        >
          <Icon aria-hidden="true" className="size-7" strokeWidth={1.75} />
        </span>
      ) : (
        // Small screens already show the brand in the page header.
        <BrandLogo showDescriptor className="mb-6 hidden lg:flex" />
      )}
      <h1 className={cn("text-2xl leading-tight font-bold sm:text-[1.75rem]", Icon && "mt-6")}>
        {title}
      </h1>
      <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-subtle-foreground sm:text-[0.95rem]">
        {description}
      </p>
    </div>
  )
}
