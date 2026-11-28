import { useState } from "react"
import { CircleCheckBig, Construction, Home, LogOut, TimerReset } from "lucide-react"
import { Link } from "react-router"

import { BrandLogo } from "@/components/BrandLogo"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { ROLE_CONFIG } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import type { UserRole } from "@/src/types/auth.types"

const timeFormatter = new Intl.DateTimeFormat("en-GH", { timeStyle: "short" })

/**
 * Temporary destination that confirms demo sign-in and role routing. Each
 * role's real dashboard replaces it in that role's own development phase.
 */
export function RolePortalPage({ role }: { role: UserRole }) {
  const config = ROLE_CONFIG[role]
  useDocumentTitle(`${config.label} Portal`)

  const user = useAuthStore((state) => state.user)
  const expiresAt = useAuthStore((state) => state.expiresAt)
  const signOut = useAuthStore((state) => state.signOut)
  const expireSession = useAuthStore((state) => state.expireSession)
  const [signingOut, setSigningOut] = useState(false)

  if (!user) return null

  async function handleSignOut() {
    setSigningOut(true)
    // Clearing the session makes the route guard return the user to sign-in.
    await signOut()
  }

  const details: { label: string; value: string }[] = [
    { label: "Role", value: config.label },
    { label: "Username", value: user.username },
    user.department
      ? { label: "Department", value: user.department }
      : { label: role === "collector" ? "Collector reference" : "Customer reference", value: user.reference ?? "—" },
    { label: "Account status", value: user.status === "active" ? "Active" : user.status },
    { label: "Session expires", value: expiresAt ? timeFormatter.format(expiresAt) : "—" },
  ]

  const primary = config.accent === "primary"

  return (
    <div className="relative isolate flex min-h-svh flex-col overflow-hidden bg-background">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-48 -left-40 size-[34rem] rounded-full bg-[radial-gradient(circle,rgba(255,128,80,0.14),transparent_65%)]" />
        <div className="absolute -right-48 bottom-[-14rem] size-[38rem] rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.14),transparent_65%)]" />
      </div>

      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>
      <header className="border-b border-border/70 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-(--header-height) w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <BrandLogo />
          <Badge variant="outline" className="hidden h-6 px-2.5 text-subtle-foreground sm:inline-flex">
            {config.label}
          </Badge>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="flex flex-1 items-start justify-center px-4 py-10 outline-none sm:px-6 sm:py-16"
      >
        <div className="w-full max-w-3xl rounded-2xl border border-border bg-card p-6 sm:p-10">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="h-6 gap-1.5 border-success/35 bg-success/10 px-2.5 text-success">
              <CircleCheckBig aria-hidden="true" />
              Demo sign-in successful
            </Badge>
            <Badge variant="outline" className="h-6 border-violet/45 px-2.5 text-violet-soft">
              Frontend demonstration
            </Badge>
          </div>

          <div className="mt-7 flex items-start gap-4">
            <span
              className={cn(
                "flex size-14 shrink-0 items-center justify-center rounded-xl ring-1",
                primary
                  ? "bg-primary/10 text-primary ring-primary/25"
                  : "bg-violet/15 text-violet-soft ring-violet/30"
              )}
            >
              <config.icon aria-hidden="true" className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-[0.16em] text-subtle-foreground uppercase">
                {config.label} portal
              </p>
              <h1 className="mt-1.5 text-2xl leading-tight font-extrabold break-words sm:text-4xl">
                Welcome, {user.displayName}
              </h1>
            </div>
          </div>

          <p className="mt-5 text-base leading-relaxed text-subtle-foreground">
            You are signed in to the {config.label} demonstration portal. {config.description}
          </p>

          <dl className="mt-7 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
            {details.map((item) => (
              <div key={item.label} className="flex flex-col gap-1 bg-surface px-4 py-3.5 sm:odd:last:col-span-2">
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="text-sm font-semibold text-foreground tabular-nums">{item.value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 flex gap-3 rounded-xl border border-primary/30 bg-primary/6 p-4">
            <Construction aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
            <div className="text-sm leading-relaxed">
              <p className="font-semibold text-foreground">
                Dashboard status: planned for Phase {config.dashboardPhase}
              </p>
              <p className="mt-1 text-subtle-foreground">
                The complete {config.label} dashboard will be available in Phase{" "}
                {config.dashboardPhase}. This screen only confirms demo sign-in and role-based
                routing.
              </p>
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button size="xl" onClick={handleSignOut} disabled={signingOut} className="sm:w-auto">
              {signingOut ? <Spinner aria-hidden="true" /> : <LogOut aria-hidden="true" />}
              {signingOut ? "Signing out…" : "Sign Out"}
            </Button>
            <Link to="/" className={cn(buttonVariants({ variant: "secondary", size: "xl" }))}>
              <Home data-icon="inline-start" aria-hidden="true" />
              Return to Homepage
            </Link>
            <Button
              variant="ghost"
              size="xl"
              onClick={expireSession}
              disabled={signingOut}
              className="text-subtle-foreground sm:ml-auto"
            >
              <TimerReset aria-hidden="true" />
              Simulate session expiry
            </Button>
          </div>

          <p className="mt-8 border-t border-border pt-5 text-xs leading-relaxed text-muted-foreground">
            All names and references are fictional demonstration records. This demo session is
            stored only in your browser and is not trusted authorization; production
            permissions will be enforced by the server.
          </p>
        </div>
      </main>
    </div>
  )
}
