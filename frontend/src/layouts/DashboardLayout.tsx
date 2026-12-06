import { useEffect } from "react"
import { CircleAlert, RotateCw, ShieldOff } from "lucide-react"
import { Outlet, useNavigation } from "react-router"

import { DashboardHeader } from "@/components/dashboard/DashboardHeader"
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar"
import { DemoDataContext, PortalContext, type PortalConfig } from "@/components/dashboard/portal"
import { StepUpDialog } from "@/components/auth/StepUpDialog"
import { BrandMark } from "@/components/BrandLogo"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Toaster } from "@/components/ui/toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { setDatePattern } from "@/lib/format"
import { IS_DEMO } from "@/src/services/app-mode"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingStore } from "@/src/stores/bankingStore"

/** Live sessions have no banking dataset yet: the shell renders with default preferences. */
const LIVE_SETTINGS = { sidebarCollapsed: false, reducedMotion: false }

/**
 * Shared shell for every role portal: sidebar, header with search,
 * notifications and account menu, and the routed page. In demo mode it waits
 * for the banking data before rendering pages and shows a clear error state
 * when it is unavailable. Live sessions never load demonstration records.
 */
export function DashboardLayout({ portal }: { portal: PortalConfig }) {
  return IS_DEMO ? <DemoDashboardLayout portal={portal} /> : <DashboardShell portal={portal} settings={LIVE_SETTINGS} />
}

function DemoDashboardLayout({ portal }: { portal: PortalConfig }) {
  const status = useBankingStore((state) => state.status)
  const error = useBankingStore((state) => state.error)
  const data = useBankingStore((state) => state.data)
  const settings = data?.settings
  const load = useBankingStore((state) => state.load)
  const userId = useAuthStore((state) => state.user?.id)
  // The directory record, not the browser session, decides whether this user may act.
  const staffStatus = useBankingStore((state) => state.data?.users.find((u) => u.id === userId)?.status)

  // Records are scoped to the signed-in user, so a different user always loads their own snapshot.
  useEffect(() => {
    void load()
  }, [load, userId])

  if (status !== "ready" || !settings) {
    return <LoadingOrError error={status === "error" ? error : null} onRetry={() => void load({ force: true })} />
  }

  // Display preference only; applied before pages format any dates.
  setDatePattern(settings.dateFormat)

  return (
    <DemoDataContext.Provider value={data}>
      <DashboardShell portal={portal} settings={settings} staffStatus={staffStatus} />
    </DemoDataContext.Provider>
  )
}

function DashboardShell({
  portal,
  settings,
  staffStatus,
}: {
  portal: PortalConfig
  settings: { sidebarCollapsed: boolean; reducedMotion: boolean }
  staffStatus?: string
}) {
  const navigation = useNavigation()
  return (
    <PortalContext.Provider value={portal}>
      <Toaster>
        <a
          href="#main-content"
          className="sr-only z-[60] rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to main content
        </a>
        <TooltipProvider>
          <SidebarProvider defaultOpen={!settings.sidebarCollapsed} data-reduced-motion={settings.reducedMotion || undefined}>
            <DashboardSidebar portal={portal} />
            <SidebarInset id="main-content" tabIndex={-1} className="min-w-0 outline-none">
              <div
                aria-hidden="true"
                className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-gradient-to-r from-primary to-violet transition-opacity ${navigation.state === "loading" ? "animate-pulse opacity-100" : "opacity-0"}`}
              />
              <DashboardHeader portal={portal} />
              <div className="relative isolate flex min-w-0 flex-1 flex-col">
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-[radial-gradient(ellipse_at_top,rgba(255,128,80,0.07),transparent_65%)]" />
                <div className="mx-auto flex w-full max-w-[100rem] min-w-0 flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
                  {staffStatus && staffStatus !== "active" && (
                    <Alert variant="destructive" role="alert">
                      <ShieldOff aria-hidden="true" />
                      <AlertTitle>Your staff record is {staffStatus}</AlertTitle>
                      <AlertDescription>You can view records, but every action that changes them will be refused and recorded in the audit trail.</AlertDescription>
                    </Alert>
                  )}
                  <Outlet />
                </div>
              </div>
            </SidebarInset>
          </SidebarProvider>
        </TooltipProvider>
        {!IS_DEMO && <StepUpDialog />}
      </Toaster>
    </PortalContext.Provider>
  )
}

function LoadingOrError({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (error) {
    return (
      <main className="flex min-h-svh items-center justify-center bg-background p-4">
        <div className="w-full max-w-md">
          <BrandMark className="mb-6 size-11" />
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Banking records are unavailable</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
          <Button className="mt-4" size="lg" onClick={onRetry}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
        </div>
      </main>
    )
  }
  return (
    <div className="flex min-h-svh bg-background" role="status" aria-live="polite">
      <span className="sr-only">Loading banking records…</span>
      <div className="hidden w-64 shrink-0 flex-col gap-3 border-r border-border bg-sidebar p-4 md:flex">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-10 w-full" />
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
      <div className="flex flex-1 flex-col gap-6 p-6">
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-40 w-full" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    </div>
  )
}
