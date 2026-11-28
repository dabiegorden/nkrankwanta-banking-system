import { Check, KeyRound } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { PORTALS, type Portal } from "@/components/landing/landing-data"
import { Section, SectionHeading } from "@/components/landing/Section"
import { cn } from "@/lib/utils"

function PortalCard({ portal, index }: { portal: Portal; index: number }) {
  const primary = portal.accent === "primary"

  return (
    <li
      id={portal.id}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-input motion-reduce:hover:translate-y-0 sm:p-8"
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -top-32 -right-24 size-72 rounded-full opacity-60 transition-opacity duration-500 group-hover:opacity-100",
          primary
            ? "bg-[radial-gradient(circle,rgba(255,128,80,0.18),transparent_68%)]"
            : "bg-[radial-gradient(circle,rgba(128,100,255,0.22),transparent_68%)]"
        )}
      />
      <span
        aria-hidden="true"
        className={cn("absolute inset-x-0 top-0 h-0.5", primary ? "bg-primary" : "bg-violet")}
      />

      <div className="relative flex items-start justify-between gap-4">
        <span
          className={cn(
            "flex size-14 items-center justify-center rounded-xl ring-1",
            primary
              ? "bg-primary/10 text-primary ring-primary/25"
              : "bg-violet/15 text-violet-soft ring-violet/30"
          )}
        >
          <portal.icon aria-hidden="true" className="size-6" />
        </span>
        <span
          aria-hidden="true"
          className="font-heading text-4xl font-bold text-border tabular-nums transition-colors group-hover:text-input"
        >
          {String(index + 1).padStart(2, "0")}
        </span>
      </div>

      <h3 className="relative mt-6 text-2xl font-bold">
        {portal.title}
      </h3>
      <p className="relative mt-3 text-[0.95rem] leading-relaxed text-subtle-foreground">
        {portal.summary}
      </p>

      <ul className="relative mt-6 grid gap-x-5 gap-y-3 border-t border-border pt-6 sm:grid-cols-2">
        {portal.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2.5 text-sm text-subtle-foreground">
            <Check
              aria-hidden="true"
              className={cn("mt-0.5 size-4 shrink-0", primary ? "text-primary" : "text-violet-soft")}
            />
            {feature}
          </li>
        ))}
      </ul>
    </li>
  )
}

export function UserPortalsSection() {
  return (
    <Section id="portals" aria-labelledby="portals-heading">
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
        <SectionHeading
          id="portals-heading"
          eyebrow="User portals"
          title={
            <>
              One Platform.
              <br />
              <span className="text-primary">Four Dedicated Experiences.</span>
            </>
          }
        />
        <p className="max-w-md text-base leading-relaxed text-subtle-foreground">
          Each role sees only the tools and records it is authorized for. The
          portals are planned for upcoming implementation phases.
        </p>
      </div>

      <ul className="mt-14 grid gap-4 lg:grid-cols-2">
        {PORTALS.map((portal, index) => (
          <PortalCard key={portal.id} portal={portal} index={index} />
        ))}
      </ul>

      <div className="mt-6 flex flex-col items-start gap-4 rounded-xl border border-dashed border-border bg-surface p-5 sm:flex-row sm:items-center sm:p-6">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-elevated text-primary">
          <KeyRound aria-hidden="true" className="size-5" />
        </span>
        <p className="flex-1 text-sm leading-relaxed text-subtle-foreground">
          Access is issued through authorized administrative workflows. Visitors
          cannot choose or grant themselves a staff role, and hiding a menu item
          is never treated as a security control.
        </p>
        <Badge variant="outline" className="text-muted-foreground">
          Planned · later phases
        </Badge>
      </div>
    </Section>
  )
}
