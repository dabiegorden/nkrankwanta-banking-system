import { useContext, useState, useSyncExternalStore } from "react"
import { LogOut } from "lucide-react"
import { Link, NavLink, useLocation } from "react-router"

import { BrandMark } from "@/components/BrandLogo"
import { DemoDataContext, findNavItem, type NavItem, type PortalConfig } from "@/components/dashboard/portal"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { SignOutGuard } from "@/components/collector/SignOutGuard"
import { useNow } from "@/hooks/use-now"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useNavigationSummary } from "@/hooks/use-live-notifications"
import { IS_LIVE } from "@/src/services/app-mode"
import type { NavigationSummary } from "@/src/services/notifications.service"
import type { BankingDataset } from "@/src/types/banking.types"

/** Role-specific navigation built on the official shadcn sidebar. */
export function DashboardSidebar({ portal }: { portal: PortalConfig }) {
  const { pathname } = useLocation()
  const data = useContext(DemoDataContext)
  const now = useNow()
  const userId = useAuthStore((state) => state.user?.id ?? "")
  const { isMobile, setOpenMobile } = useSidebar()
  const [signingOut, setSigningOut] = useState(false)
  const activePath = findNavItem(portal, pathname)?.item.to
  // Live badges come only from the server; none are shown until it answers.
  const summary = useNavigationSummary(IS_LIVE).data ?? null

  function closeOnMobile() {
    if (isMobile) setOpenMobile(false)
  }

  async function handleSignOut(requestSignOut: () => Promise<void>) {
    setSigningOut(true)
    await requestSignOut()
    setSigningOut(false)
  }

  return (
    <Sidebar collapsible="icon" aria-label={`${portal.label} navigation`}>
      <SidebarHeader className="gap-3 px-3 pt-4">
        <Link
          to={portal.homePath}
          onClick={closeOnMobile}
          aria-label={`${portal.label} home`}
          className="flex items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:justify-center"
        >
          <BrandMark className="size-9 group-data-[collapsible=icon]:size-8" />
          <span className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate font-heading text-[0.95rem] font-bold tracking-tight">Nkrankwanta</span>
            <span className="truncate font-heading text-[0.95rem] font-bold tracking-tight">Community Bank</span>
            <span className="mt-0.5 truncate text-xs text-muted-foreground">Management System</span>
          </span>
        </Link>
        <div className="flex items-center gap-2.5 rounded-lg border border-sidebar-border bg-elevated px-3 py-2.5 text-sm font-semibold group-data-[collapsible=icon]:hidden">
          <portal.icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span className="truncate">{portal.label}</span>
        </div>
      </SidebarHeader>

      <SidebarContent className="pb-2">
        {portal.nav.map((group) => (
          <SidebarGroup key={group.label} className="py-1">
            <SidebarGroupLabel className="text-[0.68rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => (
                  <NavItemRow key={item.to} item={item} active={item.to === activePath} data={data} summary={summary} now={now} userId={userId} onNavigate={closeOnMobile} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="p-3">
        <SignOutGuard>
          {(requestSignOut) => (
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Sign Out"
                  onClick={() => void handleSignOut(requestSignOut)}
                  disabled={signingOut}
                  className="h-10 gap-3 border border-sidebar-border px-3 text-subtle-foreground hover:text-foreground"
                >
                  {signingOut ? <Spinner aria-hidden="true" /> : <LogOut aria-hidden="true" />}
                  <span>{signingOut ? "Signing out…" : "Sign Out"}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          )}
        </SignOutGuard>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

const noSubscription = () => () => {}

/** One navigation link with its optional live count badge. */
function NavItemRow({ item, active, data, summary, now, userId, onNavigate }: { item: NavItem; active: boolean; data: BankingDataset | null; summary: NavigationSummary | null; now: number; userId: string; onNavigate: () => void }) {
  const live = useSyncExternalStore(item.liveBadge?.subscribe ?? noSubscription, () => item.liveBadge?.getCount(userId) ?? 0)
  const dataCount = IS_LIVE ? (item.serverBadge && summary?.[item.serverBadge]) || null : ((data && item.badge?.(data, now, userId)) ?? null)
  const count = item.liveBadge ? live || null : dataCount
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={item.title}
        className={cn(
          "h-9 gap-3 px-3 text-[0.9rem] text-subtle-foreground hover:text-foreground",
          "data-active:bg-primary data-active:font-semibold data-active:text-primary-foreground data-active:shadow-[0_6px_18px_-8px_rgba(255,128,80,0.7)] data-active:hover:bg-primary-hover data-active:hover:text-primary-foreground",
          count !== null && "pr-10"
        )}
        render={<NavLink to={item.to} onClick={onNavigate} aria-current={active ? "page" : undefined} />}
      >
        <item.icon aria-hidden="true" />
        <span>{item.title}</span>
      </SidebarMenuButton>
      {count !== null && (
        <SidebarMenuBadge
          className={cn(
            "top-2 right-2 rounded-full px-1.5 font-semibold",
            active ? "bg-primary-foreground/15 text-primary-foreground" : "bg-primary/90 text-primary-foreground"
          )}
        >
          {count > 99 ? "99+" : count}
          <span className="sr-only"> {item.badgeLabel}</span>
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  )
}
