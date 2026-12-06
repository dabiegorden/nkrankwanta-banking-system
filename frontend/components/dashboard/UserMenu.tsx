import { useContext } from "react"
import { ChevronDown, LogOut, Settings, UserRound } from "lucide-react"
import { useNavigate } from "react-router"

import { SignOutGuard } from "@/components/collector/SignOutGuard"
import { DemoDataContext, type PortalConfig } from "@/components/dashboard/portal"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { initials } from "@/lib/format"
import { ROLE_CONFIG } from "@/lib/roles"
import { useAuthStore } from "@/src/stores/authStore"
import { IS_DEMO } from "@/src/services/app-mode"

/** Signed-in identity with profile, settings and sign-out actions. */
export function UserMenu({ portal }: { portal: PortalConfig }) {
  const authUser = useAuthStore((state) => state.user)
  const data = useContext(DemoDataContext)
  const navigate = useNavigate()
  if (!authUser) return null

  // Display details come from the directory record so profile edits show here.
  const record = data?.users.find((u) => u.id === authUser.id)
  const name = record?.displayName ?? authUser.displayName
  const roleLabel = ROLE_CONFIG[authUser.role].label

  return (
    <SignOutGuard>
      {(requestSignOut) => (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" className="h-11 gap-2.5 rounded-lg px-1.5 sm:px-2" aria-label={`Account menu for ${name}`} />}>
            <Avatar className="size-9 ring-1 ring-primary/40">
              <AvatarFallback className="bg-gradient-to-br from-primary/80 to-violet/80 text-sm font-bold text-primary-foreground">
                {initials(name)}
              </AvatarFallback>
            </Avatar>
            <span className="hidden min-w-0 flex-col items-start leading-tight lg:flex">
              <span className="max-w-36 truncate text-sm font-semibold">{name}</span>
              <span className="text-xs text-muted-foreground">{roleLabel}</span>
            </span>
            <ChevronDown aria-hidden="true" className="hidden text-muted-foreground lg:block" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex flex-col gap-0.5 px-2 py-2">
                <span className="truncate text-sm font-semibold text-foreground">{name}</span>
                <span className="truncate text-xs font-normal">{authUser.email}</span>
                <span className="text-xs font-normal">{roleLabel} · {IS_DEMO ? "Demo session" : "Secure session"}</span>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => navigate(portal.profilePath)}>
                <UserRound aria-hidden="true" />
                My profile
              </DropdownMenuItem>
              {portal.settingsPath && IS_DEMO && (
                <DropdownMenuItem onClick={() => navigate(portal.settingsPath!)}>
                  <Settings aria-hidden="true" />
                  System settings
                </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onClick={() => void requestSignOut()}>
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
      )}
    </SignOutGuard>
  )
}
