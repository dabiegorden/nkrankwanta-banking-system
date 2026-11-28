import {
  ArrowUpToLine,
  CircleCheck,
  CircleX,
  ClipboardList,
  FileClock,
  HandCoins,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  type LucideIcon,
} from "lucide-react"

import { Section, SectionHeading } from "@/components/landing/Section"
import { cn } from "@/lib/utils"

type Step = {
  title: string
  description: string
  icon: LucideIcon
}

const STEPS: readonly Step[] = [
  {
    title: "Assign",
    description: "Management assigns field activities and customer visits to collectors.",
    icon: ClipboardList,
  },
  {
    title: "Collect",
    description: "Collectors record visits, deposits and repayments in the field.",
    icon: HandCoins,
  },
  {
    title: "Validate",
    description: "The system checks submitted information for completeness and duplicates.",
    icon: ScanSearch,
  },
  {
    title: "Approve",
    description: "An independent authorized officer reviews each transaction.",
    icon: CircleCheck,
  },
  {
    title: "Update",
    description: "Only approved records update relevant accounts and reports.",
    icon: RefreshCw,
  },
  {
    title: "Audit",
    description: "Authorized users review the complete, attributable activity history.",
    icon: FileClock,
  },
]

const EXCEPTION_PATHS: readonly Step[] = [
  {
    title: "Reject with a reason",
    description: "The reviewer records why a submission cannot be approved; the original stays on file.",
    icon: CircleX,
  },
  {
    title: "Correct and resubmit",
    description: "The collector submits a correction that is linked to the rejected record, not overwritten.",
    icon: RotateCcw,
  },
  {
    title: "Escalate for review",
    description: "Unusual or disputed items move to a more senior authorized officer.",
    icon: ArrowUpToLine,
  },
]

export function WorkflowSection() {
  return (
    <Section id="how-it-works" aria-labelledby="workflow-heading" className="bg-surface">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(255,128,80,0.5),transparent)]"
      />
      <SectionHeading
        id="workflow-heading"
        eyebrow="How it works"
        align="center"
        title={
          <>
            From Collection to <span className="text-primary">Accountability.</span>
          </>
        }
        description="Every transaction follows the same attributable path, from assignment in the branch to independent approval and audit."
      />

      <ol className="mt-16 grid gap-4 md:grid-cols-3 md:gap-x-4 md:gap-y-10 xl:grid-cols-6">
        {STEPS.map((step, index) => {
          const last = index === STEPS.length - 1
          const endOfMdRow = (index + 1) % 3 === 0
          return (
            <li key={step.title} className="relative flex gap-5 md:flex-col md:gap-6">
              {/* Vertical connector (mobile) */}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-12 -bottom-4 left-[1.375rem] w-px bg-primary/40 md:hidden",
                  last && "hidden"
                )}
              />
              {/* Horizontal connector (tablet and up) */}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-[1.375rem] left-14 -right-4 hidden h-px bg-[linear-gradient(90deg,var(--primary),rgba(255,128,80,0.15))] md:block",
                  endOfMdRow && "md:hidden xl:block",
                  last && "xl:hidden"
                )}
              />

              <span className="relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-primary bg-background font-heading text-sm font-bold text-primary tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </span>

              <div className="flex-1 rounded-xl border border-border bg-card p-5 transition-colors hover:border-input">
                <step.icon aria-hidden="true" className="size-5 text-violet-soft" />
                <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {step.description}
                </p>
              </div>
            </li>
          )
        })}
      </ol>

      <div className="mt-14 overflow-hidden rounded-xl border border-border bg-card">
        <div className="grid lg:grid-cols-[0.9fr_2fr]">
          <div className="relative border-b border-border p-6 sm:p-8 lg:border-r lg:border-b-0">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_0%_0%,rgba(128,100,255,0.16),transparent_60%)]"
            />
            <p className="relative text-xs font-semibold tracking-[0.18em] text-violet-soft uppercase">
              Exception handling
            </p>
            <h3 className="relative mt-3 text-xl font-semibold sm:text-2xl">
              When something doesn’t add up
            </h3>
            <p className="relative mt-3 text-sm leading-relaxed text-muted-foreground">
              Rejected or exceptional transactions never disappear. Approved
              records are not edited silently — reversals are separate, linked
              and separately authorized.
            </p>
          </div>
          <ul className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {EXCEPTION_PATHS.map((path) => (
              <li key={path.title} className="p-6 sm:p-7">
                <path.icon aria-hidden="true" className="size-5 text-primary" />
                <h4 className="mt-4 text-base font-semibold">{path.title}</h4>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {path.description}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  )
}
