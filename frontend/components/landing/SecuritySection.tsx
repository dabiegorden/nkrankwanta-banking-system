import {
  Activity,
  DatabaseZap,
  FileSearch,
  Hash,
  KeyRound,
  ListChecks,
  UserCheck,
  UsersRound,
  type LucideIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Section, SectionHeading } from "@/components/landing/Section"

type Control = {
  title: string
  description: string
  icon: LucideIcon
}

const CONTROLS: readonly Control[] = [
  {
    title: "Role-based access control",
    description: "Permissions enforced on the server for every request, scoped to each role and record.",
    icon: UsersRound,
  },
  {
    title: "Independent transaction approval",
    description: "Maker and checker must be different users — including administrators.",
    icon: UserCheck,
  },
  {
    title: "Transaction validation",
    description: "Amounts, references and state changes checked before anything is posted.",
    icon: ListChecks,
  },
  {
    title: "Searchable audit trails",
    description: "Append-only records of actor, action, time, reason and outcome.",
    icon: FileSearch,
  },
  {
    title: "Secure authentication",
    description: "Password policy, session lifecycle, recovery and rate limiting.",
    icon: KeyRound,
  },
  {
    title: "Data protection",
    description: "Minimal personal data, server-side credentials and encrypted transport.",
    icon: DatabaseZap,
  },
  {
    title: "Transaction references",
    description: "Unique server-generated references that customers can verify.",
    icon: Hash,
  },
  {
    title: "Operational monitoring",
    description: "Exceptions, overdue items and pending approvals surfaced for follow-up.",
    icon: Activity,
  },
]

export function SecuritySection() {
  return (
    <Section aria-labelledby="security-heading" className="overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 -left-40 size-[32rem] rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.14),transparent_65%)]"
      />
      <div className="relative grid gap-12 lg:grid-cols-[0.85fr_1.4fr] lg:gap-16">
        <div className="lg:sticky lg:top-32 lg:self-start">
          <SectionHeading
            id="security-heading"
            eyebrow="Security & accountability"
            title={
              <>
                Built Around <span className="text-primary">Trust</span> and
                Accountability.
              </>
            }
            description="These controls are part of the system design and will be implemented and tested in the backend phases. This public page does not process sign-ins or banking data."
          />
          <Badge
            variant="outline"
            className="mt-8 h-7 gap-2 border-warning/40 px-3 text-warning"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
            Planned controls — not yet production-certified
          </Badge>
        </div>

        <ul className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
          {CONTROLS.map((control) => (
            <li
              key={control.title}
              className="group flex gap-4 bg-card p-6 transition-colors hover:bg-elevated/60"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-elevated text-primary ring-1 ring-border transition-colors group-hover:ring-primary/40">
                <control.icon aria-hidden="true" className="size-5" />
              </span>
              <div>
                <h3 className="text-base font-semibold">{control.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {control.description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  )
}
