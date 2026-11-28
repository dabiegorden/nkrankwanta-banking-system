import type { ReactNode } from "react"
import {
  Activity,
  ChartColumnBig,
  FileClock,
  HandCoins,
  Landmark,
  MapPinned,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from "lucide-react"

import { Section, SectionHeading } from "@/components/landing/Section"
import { cn } from "@/lib/utils"

type Feature = {
  title: string
  description: string
  icon: LucideIcon
  accent: "primary" | "violet"
  /** Grid placement for the bento layout. */
  layout: string
  /** Full-width card that lays its visual out beside the text on large screens. */
  wide?: boolean
  visual?: ReactNode
}

function KycChecklistVisual() {
  const items = [
    { label: "Identity document reference", done: true },
    { label: "Proof of address", done: true },
    { label: "Next-of-kin details", done: false },
  ]
  return (
    <div aria-hidden="true" className="mt-auto flex flex-col gap-3 pt-8">
      <div className="flex items-center gap-3 rounded-lg border border-border bg-elevated/60 p-4">
        <span className="flex size-11 items-center justify-center rounded-md bg-primary/15 font-heading text-sm font-bold text-primary">
          DC
        </span>
        <span className="flex flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold">Demo customer 014</span>
          <span className="text-xs text-muted-foreground">Savings account · Demo record</span>
        </span>
        <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[0.68rem] font-medium text-success">
          Active
        </span>
      </div>
      <div className="flex items-center justify-between px-1 pt-2 text-xs text-muted-foreground">
        <span>KYC checklist</span>
        <span className="tabular-nums">2 of 3 complete</span>
      </div>
      <div className="h-1.5 rounded-full bg-elevated">
        <div className="h-full w-2/3 rounded-full bg-primary" />
      </div>
      <ul className="flex flex-col gap-2 pt-1">
        {items.map((item) => (
          <li
            key={item.label}
            className="flex items-center gap-3 rounded-md border border-border bg-background/60 px-3 py-2.5 text-xs text-subtle-foreground"
          >
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded-sm border",
                item.done ? "border-primary bg-primary" : "border-input"
              )}
            >
              {item.done && <span className="size-1.5 rounded-[1px] bg-primary-foreground" />}
            </span>
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

function RouteVisual() {
  return (
    <svg aria-hidden="true" viewBox="0 0 240 70" className="mt-auto w-full max-w-sm pt-6" fill="none">
      <path
        d="M8 54C40 54 44 18 80 18S118 52 152 52 196 14 232 14"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray="5 6"
        className="text-border"
      />
      {[
        [8, 54],
        [80, 18],
        [152, 52],
        [232, 14],
      ].map(([cx, cy], index) => (
        <circle
          key={cx}
          cx={cx}
          cy={cy}
          r={index === 3 ? 7 : 5}
          className={index === 3 ? "fill-primary" : "fill-elevated stroke-primary"}
          strokeWidth="2"
        />
      ))}
    </svg>
  )
}

function AuditTimelineVisual() {
  const events = ["Submitted", "Reviewed", "Approved"]
  return (
    <ol aria-hidden="true" className="mt-auto flex items-center gap-2 pt-6">
      {events.map((event, index) => (
        <li key={event} className="flex flex-1 items-center gap-2">
          <span className="flex flex-col gap-1.5">
            <span
              className={cn(
                "size-2.5 rounded-full",
                index === events.length - 1 ? "bg-primary" : "bg-violet"
              )}
            />
            <span className="text-[0.7rem] text-muted-foreground">{event}</span>
          </span>
          {index < events.length - 1 && <span className="mb-5 h-px flex-1 bg-border" />}
        </li>
      ))}
    </ol>
  )
}

function ReportBarsVisual() {
  const bars = [38, 62, 48, 80, 56, 92]
  return (
    <div aria-hidden="true" className="mt-auto flex h-20 items-end gap-1.5 pt-6">
      {bars.map((height, index) => (
        <span
          key={index}
          style={{ height: `${height}%` }}
          className={cn(
            "flex-1 rounded-t-sm",
            index === bars.length - 1 ? "bg-primary" : "bg-elevated group-hover:bg-violet/40"
          )}
        />
      ))}
    </div>
  )
}

function MonitoringVisual() {
  const lanes = [
    { label: "Pending", width: "w-2/5", tone: "bg-warning" },
    { label: "Approved", width: "w-4/5", tone: "bg-success" },
    { label: "Exceptions", width: "w-1/5", tone: "bg-destructive" },
  ]
  return (
    <ul aria-hidden="true" className="flex w-full flex-col gap-3">
      {lanes.map((lane) => (
        <li key={lane.label} className="grid grid-cols-[5.5rem_1fr] items-center gap-3 text-xs text-muted-foreground">
          {lane.label}
          <span className="h-2 rounded-full bg-elevated">
            <span className={cn("block h-full rounded-full opacity-80", lane.width, lane.tone)} />
          </span>
        </li>
      ))}
    </ul>
  )
}

const FEATURES: readonly Feature[] = [
  {
    title: "Customer Management",
    description:
      "Customer profiles, KYC checklists and document references kept in one scoped, searchable record — collecting only the data operations need.",
    icon: UsersRound,
    accent: "primary",
    layout: "md:col-span-2 lg:row-span-2",
    visual: <KycChecklistVisual />,
  },
  {
    title: "Digital Field Collections",
    description:
      "Collectors follow assigned visits, record outcomes and enter deposits or repayments with validation and notes.",
    icon: MapPinned,
    accent: "violet",
    layout: "md:col-span-2",
    visual: <RouteVisual />,
  },
  {
    title: "Transaction Verification",
    description:
      "An independent officer approves, rejects or escalates every submission. No one reviews their own entry.",
    icon: ShieldCheck,
    accent: "primary",
    layout: "",
  },
  {
    title: "Account Management",
    description:
      "Account identifiers and statuses with clear separation between pending and confirmed activity.",
    icon: Landmark,
    accent: "violet",
    layout: "",
  },
  {
    title: "Loan Management",
    description:
      "Applications, appraisal, approval, disbursement records, repayment schedules and arrears tracking.",
    icon: HandCoins,
    accent: "violet",
    layout: "",
  },
  {
    title: "Audit Trails",
    description:
      "Append-only history of who did what, when and why — searchable by authorized reviewers.",
    icon: FileClock,
    accent: "primary",
    layout: "lg:col-span-2",
    visual: <AuditTimelineVisual />,
  },
  {
    title: "Financial Reporting",
    description:
      "Permission-filtered collection, arrears and reconciliation reports with date filters and CSV export.",
    icon: ChartColumnBig,
    accent: "primary",
    layout: "",
    visual: <ReportBarsVisual />,
  },
  {
    title: "Operational Monitoring",
    description:
      "Pending approvals, overdue visits and unresolved exceptions surfaced on role-specific dashboards, with clear data freshness.",
    icon: Activity,
    accent: "violet",
    layout: "lg:col-span-4",
    wide: true,
    visual: <MonitoringVisual />,
  },
]

function FeatureCard({ feature }: { feature: Feature }) {
  const { wide = false } = feature

  return (
    <li
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card p-6 transition-[border-color,transform,background-color] duration-300 hover:-translate-y-0.5 hover:border-input hover:bg-elevated/50 motion-reduce:hover:translate-y-0 sm:p-7",
        feature.layout,
        wide && "lg:flex-row lg:items-center lg:gap-12"
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -top-20 -right-20 size-48 rounded-full opacity-0 transition-opacity duration-500 group-hover:opacity-100",
          feature.accent === "primary"
            ? "bg-[radial-gradient(circle,rgba(255,128,80,0.22),transparent_70%)]"
            : "bg-[radial-gradient(circle,rgba(128,100,255,0.25),transparent_70%)]"
        )}
      />
      <div className={cn("relative flex flex-col", wide && "lg:max-w-md")}>
        <span
          className={cn(
            "flex size-11 items-center justify-center rounded-lg ring-1",
            feature.accent === "primary"
              ? "bg-primary/10 text-primary ring-primary/25"
              : "bg-violet/15 text-violet-soft ring-violet/30"
          )}
        >
          <feature.icon aria-hidden="true" className="size-5" />
        </span>
        <h3 className="mt-5 text-lg font-semibold">{feature.title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{feature.description}</p>
      </div>
      {feature.visual && (
        <div className={cn("relative flex flex-1 flex-col", wide && "mt-6 lg:mt-0")}>
          {feature.visual}
        </div>
      )}
    </li>
  )
}

export function FeaturesSection() {
  return (
    <Section id="features" aria-labelledby="features-heading">
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
        <SectionHeading
          id="features-heading"
          eyebrow="Core features"
          title={
            <>
              Everything You Need.
              <br />
              <span className="text-primary">One Powerful Platform.</span>
            </>
          }
        />
        <p className="max-w-md text-base leading-relaxed text-subtle-foreground">
          Eight connected modules covering the full life of a community banking
          record — from the first customer visit to the final audit review.
        </p>
      </div>

      <ul className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((feature) => (
          <FeatureCard key={feature.title} feature={feature} />
        ))}
      </ul>
    </Section>
  )
}
