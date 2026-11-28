import { ArrowRight, FlaskConical } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { ROLE_CONFIG } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { DEMO_ACCOUNTS, type DemoAccount } from "@/src/services/demo-auth.service"
import type { UserRole } from "@/src/types/auth.types"

type DemoAccountSelectorProps = {
  selectedRole: UserRole | null
  disabled?: boolean
  onSelect: (account: DemoAccount) => void
}

/**
 * Academic/development helper that fills in a fictional demo account.
 * Rendered only while DEMO_AUTH_ENABLED is true; it never assigns a role
 * itself — the role always comes from the account that signs in.
 */
export function DemoAccountSelector({ selectedRole, disabled, onSelect }: DemoAccountSelectorProps) {
  return (
    <section
      aria-labelledby="demo-accounts-heading"
      className="rounded-xl border border-dashed border-violet/40 bg-violet/6 p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="demo-accounts-heading"
          className="flex items-center gap-2 font-sans text-sm font-semibold text-foreground"
        >
          <FlaskConical aria-hidden="true" className="size-4 text-violet-soft" />
          Frontend Demonstration Accounts
        </h2>
        <Badge variant="outline" className="border-violet/45 text-violet-soft">
          Demo only
        </Badge>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Fictional accounts for academic review. Choosing one fills in its original demo
        credentials; then select Sign In.
      </p>

      <ul className="mt-3.5 grid gap-2 sm:grid-cols-2">
        {DEMO_ACCOUNTS.map((account) => {
          const role = ROLE_CONFIG[account.role]
          const selected = selectedRole === account.role
          const primary = role.accent === "primary"
          return (
            <li key={account.role}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                onClick={() => onSelect(account)}
                className={cn(
                  "group flex h-full w-full flex-col gap-2 rounded-lg border bg-card p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60",
                  selected
                    ? "border-primary/70 bg-primary/7"
                    : "border-border hover:border-input hover:bg-elevated"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-md ring-1",
                      primary
                        ? "bg-primary/10 text-primary ring-primary/25"
                        : "bg-violet/15 text-violet-soft ring-violet/30"
                    )}
                  >
                    <role.icon aria-hidden="true" className="size-4" />
                  </span>
                  <span className="text-sm font-semibold text-foreground">{role.label}</span>
                </span>
                <span className="text-xs break-all text-muted-foreground">{account.email}</span>
                <span className="text-xs leading-snug text-subtle-foreground">{role.description}</span>
                <span className="mt-auto inline-flex items-center gap-1 text-xs font-semibold text-primary">
                  {selected ? "Selected" : "Use demo account"}
                  <ArrowRight
                    aria-hidden="true"
                    className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                  />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
