import { FileBarChart2, Scale, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react"

import { Sparkle } from "@/components/landing/Sparkle"
import { cn } from "@/lib/utils"

type Capability = {
  number: string
  title: string
  description: string
  icon: LucideIcon
  accent: "primary" | "violet"
}

const CAPABILITIES: readonly Capability[] = [
  {
    number: "01",
    title: "Digital field collections",
    description: "Collectors record visits and collections on a mobile-first workspace.",
    icon: Smartphone,
    accent: "primary",
  },
  {
    number: "02",
    title: "Transaction verification",
    description: "Every submission is independently reviewed before it counts.",
    icon: ShieldCheck,
    accent: "violet",
  },
  {
    number: "03",
    title: "Financial accountability",
    description: "Each step is attributable to a named user with a reason and time.",
    icon: Scale,
    accent: "primary",
  },
  {
    number: "04",
    title: "Centralized reporting",
    description: "Collections, approvals and exceptions in one filtered view.",
    icon: FileBarChart2,
    accent: "violet",
  },
]

export function CapabilitiesSection() {
  return (
    <section aria-labelledby="capabilities-heading" className="relative pb-20 sm:pb-24">
      <div className="mx-auto grid w-full max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.6fr] lg:gap-12 lg:px-8">
        <div className="relative">
          <Sparkle className="absolute -top-6 -left-3 size-24 text-primary/25 sm:size-28" />
          <h2
            id="capabilities-heading"
            className="relative text-[2rem] leading-[1.1] font-bold sm:text-[2.5rem] lg:text-4xl xl:text-[2.5rem]"
          >
            Built for the field.
            <br />
            <span className="text-subtle-foreground">Trusted at the branch.</span>
          </h2>
          <p className="relative mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
            Four connected capabilities that replace scattered paper records
            with one accountable digital process.
          </p>
        </div>

        <ol className="grid overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-2">
          {CAPABILITIES.map((capability, index) => (
            <li
              key={capability.number}
              className={cn(
                "group relative flex gap-5 p-6 transition-colors hover:bg-elevated sm:p-7",
                index > 0 && "border-t border-border",
                index === 1 && "sm:border-t-0",
                index % 2 === 1 && "sm:border-l"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "font-heading text-4xl leading-none font-bold tabular-nums sm:text-5xl",
                  capability.accent === "primary" ? "text-primary" : "text-violet"
                )}
              >
                {capability.number}
              </span>
              <div className="flex flex-col gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <capability.icon
                    aria-hidden="true"
                    className="size-4 text-subtle-foreground transition-colors group-hover:text-primary"
                  />
                  {capability.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {capability.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
