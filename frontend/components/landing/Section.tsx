import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/utils"

type SectionProps = ComponentProps<"section"> & {
  containerClassName?: string
}

/** Page section with the shared vertical rhythm and content width. */
export function Section({
  className,
  containerClassName,
  children,
  ...props
}: SectionProps) {
  return (
    <section className={cn("relative py-20 sm:py-24 lg:py-28", className)} {...props}>
      <div
        className={cn(
          "relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8",
          containerClassName
        )}
      >
        {children}
      </div>
    </section>
  )
}

type EyebrowProps = {
  children: ReactNode
  className?: string
}

export function Eyebrow({ children, className }: EyebrowProps) {
  return (
    <p
      className={cn(
        "inline-flex items-center gap-3 text-xs font-semibold tracking-[0.2em] text-primary uppercase",
        className
      )}
    >
      <span aria-hidden="true" className="h-px w-8 bg-primary" />
      {children}
    </p>
  )
}

type SectionHeadingProps = {
  id: string
  eyebrow: string
  title: ReactNode
  description?: ReactNode
  align?: "start" | "center"
  className?: string
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  align = "start",
  className,
}: SectionHeadingProps) {
  const centered = align === "center"

  return (
    <div
      className={cn(
        "flex max-w-2xl flex-col gap-5",
        centered && "mx-auto items-center text-center",
        className
      )}
    >
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2
        id={id}
        className="text-[2rem] leading-[1.1] font-bold sm:text-[2.5rem] lg:text-5xl"
      >
        {title}
      </h2>
      {description && (
        <p className="text-base leading-relaxed text-subtle-foreground sm:text-lg">
          {description}
        </p>
      )}
    </div>
  )
}
