import { CircleCheck, History, ShieldCheck } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Section, SectionHeading } from "@/components/landing/Section"
import { formatGhs } from "@/lib/format"
import { cn } from "@/lib/utils"

const OBJECTIVES = [
  "Reduce dependence on manual records",
  "Improve transaction accountability",
  "Support independent transaction verification",
  "Improve visibility into field collections",
  "Strengthen auditability",
  "Improve operational reporting",
] as const

type PreviewStatus = "pending" | "approved" | "escalated"

const STATUS_STYLES: Record<PreviewStatus, { label: string; className: string }> = {
  pending: { label: "Pending review", className: "border-warning/40 bg-warning/10 text-warning" },
  approved: { label: "Approved", className: "border-success/40 bg-success/10 text-success" },
  escalated: { label: "Escalated", className: "border-violet/50 bg-violet/15 text-violet-soft" },
}

/** Fictional sample rows. Amounts are integer pesewas. */
const PREVIEW_ROWS: readonly {
  initials: string
  label: string
  type: string
  pesewas: number
  status: PreviewStatus
}[] = [
  { initials: "C1", label: "Demo customer 014", type: "Deposit", pesewas: 25000, status: "pending" },
  { initials: "C2", label: "Demo customer 027", type: "Loan repayment", pesewas: 120000, status: "approved" },
  { initials: "C3", label: "Demo customer 031", type: "Deposit", pesewas: 4500, status: "escalated" },
]

function InterfacePreview() {
  return (
    <figure className="relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 size-80 bg-[radial-gradient(closest-side,rgba(255,128,80,0.2),transparent)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-20 -left-16 size-80 bg-[radial-gradient(closest-side,rgba(128,100,255,0.22),transparent)]"
      />
      <div className="relative overflow-hidden rounded-xl border border-border bg-card shadow-2xl shadow-black/40">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-surface px-5 py-4">
          <div className="flex items-center gap-2" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-border" />
            <span className="size-2.5 rounded-full bg-border" />
            <span className="size-2.5 rounded-full bg-border" />
          </div>
          <Badge variant="outline" className="text-muted-foreground">
            Illustrative · fictional data
          </Badge>
        </div>

        <div className="p-5 sm:p-6">
          <div className="flex items-baseline justify-between gap-4">
            <p className="font-heading text-base font-semibold">Collection review queue</p>
            <p className="text-xs text-muted-foreground">Today</p>
          </div>

          <ul className="mt-5 flex flex-col gap-2.5">
            {PREVIEW_ROWS.map((row) => {
              const status = STATUS_STYLES[row.status]
              return (
                <li
                  key={row.label}
                  className="flex items-center gap-3 rounded-lg border border-border bg-elevated/60 px-3.5 py-3"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-md bg-background text-xs font-semibold text-subtle-foreground"
                  >
                    {row.initials}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{row.label}</span>
                    <span className="text-xs text-muted-foreground">{row.type}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1.5">
                    <span className="text-sm font-semibold tabular-nums">
                      {formatGhs(row.pesewas)}
                    </span>
                    <Badge variant="outline" className={cn("h-5 text-[0.68rem]", status.className)}>
                      {status.label}
                    </Badge>
                  </span>
                </li>
              )
            })}
          </ul>

          <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
            <div className="flex items-center gap-2.5 rounded-lg bg-primary/10 px-3.5 py-3 text-xs text-foreground">
              <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
              Reviewer must differ from submitter
            </div>
            <div className="flex items-center gap-2.5 rounded-lg bg-violet/15 px-3.5 py-3 text-xs text-foreground">
              <History aria-hidden="true" className="size-4 shrink-0 text-violet-soft" />
              Every decision is logged with a reason
            </div>
          </div>
        </div>
      </div>
      <figcaption className="sr-only">
        Illustrative preview of a collection review queue using fictional demo
        customers, showing pending, approved and escalated transactions.
      </figcaption>
    </figure>
  )
}

export function AboutSection() {
  return (
    <Section id="about" aria-labelledby="about-heading" className="overflow-hidden bg-surface">
      <div className="grid items-center gap-14 lg:grid-cols-2 lg:gap-16">
        <div>
          <SectionHeading
            id="about-heading"
            eyebrow="About the platform"
            title={
              <>
                Transforming Community Banking{" "}
                <span className="text-primary">Operations.</span>
              </>
            }
            description="The Nkrankwanta Community Bank Management System brings customer management, field operations, transaction verification, financial reporting and administrative oversight into one centralized digital platform."
          />

          <h3 className="mt-10 text-sm font-semibold tracking-[0.14em] text-muted-foreground uppercase">
            Project objectives
          </h3>
          <ul className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {OBJECTIVES.map((objective) => (
              <li key={objective} className="flex items-start gap-3 text-[0.95rem] text-subtle-foreground">
                <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                {objective}
              </li>
            ))}
          </ul>
        </div>

        <InterfacePreview />
      </div>
    </Section>
  )
}
