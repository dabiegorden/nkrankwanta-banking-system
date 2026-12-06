import { FlaskConical } from "lucide-react"
import { Link, useLocation } from "react-router"

import { GlobalSearch } from "@/components/dashboard/GlobalSearch"
import { LiveGlobalSearch } from "@/components/dashboard/LiveGlobalSearch"
import { IS_DEMO } from "@/src/services/app-mode"
import { LiveNotificationBell } from "@/components/dashboard/LiveNotifications"
import { NotificationBell } from "@/components/dashboard/NotificationBell"
import { findNavItem, type PortalConfig } from "@/components/dashboard/portal"
import { UserMenu } from "@/components/dashboard/UserMenu"
import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export function DashboardHeader({ portal }: { portal: PortalConfig }) {
  const { pathname } = useLocation()
  const current = findNavItem(portal, pathname)

  return (
    <header
      data-dashboard-header=""
      className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-md sm:gap-3 sm:px-5 print:hidden"
    >
      <SidebarTrigger className="size-9 shrink-0" />
      <Separator orientation="vertical" className="hidden h-6 md:block" />
      <Breadcrumb className="hidden min-w-0 xl:block">
        <BreadcrumbList className="flex-nowrap">
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link to={portal.homePath} />}>{portal.label.replace(" Portal", "")}</BreadcrumbLink>
          </BreadcrumbItem>
          {current && current.item.to !== portal.homePath && (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="hidden 2xl:inline-flex">{current.group.label}</BreadcrumbItem>
              <BreadcrumbSeparator className="hidden 2xl:block" />
              <BreadcrumbItem>
                <BreadcrumbPage className="truncate">{current.item.title}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          )}
          {current?.item.to === portal.homePath && (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Dashboard</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          )}
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex min-w-0 flex-1 justify-center px-1 xl:px-4">
        {/* Demo: the demo dataset. Live: server list endpoints, scoped to the signed-in role. */}
        {IS_DEMO ? <GlobalSearch portal={portal} /> : <LiveGlobalSearch portal={portal} />}
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {IS_DEMO && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Badge variant="outline" className="hidden h-7 gap-1.5 border-violet/45 bg-violet/10 px-2.5 text-violet-soft md:inline-flex" tabIndex={0} />
            }
          >
            <FlaskConical aria-hidden="true" />
            Demo mode
          </TooltipTrigger>
          <TooltipContent>Fictional records stored in this browser. No backend or database is connected.</TooltipContent>
        </Tooltip>
        )}
        {IS_DEMO ? <NotificationBell portal={portal} /> : <LiveNotificationBell portal={portal} />}
        <UserMenu portal={portal} />
      </div>
    </header>
  )
}
