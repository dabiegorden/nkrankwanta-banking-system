import { Zap, type LucideIcon } from "lucide-react"
import { Link } from "react-router"

import { SectionCard } from "@/components/dashboard/SectionCard"
import { cn } from "@/lib/utils"

export type QuickAction = { label: string; to: string; icon: LucideIcon; accent: "primary" | "violet" }

/** Dashboard shortcut tiles. Each tile links to a page of the current portal. */
export function QuickActions({ actions }: { actions: readonly QuickAction[] }) {
  return (
    <SectionCard title="Quick Actions" icon={Zap}>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {actions.map((action) => (
          <li key={action.label}>
            <Link
              to={action.to}
              className={cn(
                "flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-xl border p-3 text-center text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                action.accent === "primary" ? "border-primary/30 bg-primary/8 hover:border-primary/60 hover:bg-primary/14" : "border-violet/30 bg-violet/10 hover:border-violet/60 hover:bg-violet/16"
              )}
            >
              <action.icon aria-hidden="true" className={cn("size-6", action.accent === "primary" ? "text-primary" : "text-violet-soft")} />
              {action.label}
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  )
}
