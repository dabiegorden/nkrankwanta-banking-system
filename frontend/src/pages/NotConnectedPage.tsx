import { ArrowRight, PlugZap } from "lucide-react"
import { Link, useLocation } from "react-router"

import { PageHeader } from "@/components/dashboard/PageHeader"
import { findNavItem, usePortal } from "@/components/dashboard/portal"
import { buttonVariants } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { cn } from "@/lib/utils"

/** Modules with a live API in this phase, per role. */
const AVAILABLE: Record<string, { to: string; label: string }[]> = {
  administrator: [
    { to: "/admin/customers", label: "Customers" },
    { to: "/admin/accounts", label: "Accounts" },
    { to: "/admin/users", label: "User accounts" },
    { to: "/admin/audit-logs", label: "Security events" },
  ],
  bank_officer: [
    { to: "/officer/customers", label: "Customers" },
    { to: "/officer/accounts", label: "Accounts" },
    { to: "/officer/profile", label: "Profile & security" },
  ],
  collector: [
    { to: "/collector/customers", label: "Assigned customers" },
    { to: "/collector/profile", label: "Profile & security" },
  ],
  customer: [
    { to: "/customer/accounts", label: "My accounts" },
    { to: "/customer/profile", label: "Profile & security" },
  ],
}

/**
 * Shown for banking modules in live mode until their backend APIs exist.
 * Live sessions never see demonstration records presented as real data.
 */
export function NotConnectedPage() {
  const portal = usePortal()
  const { pathname } = useLocation()
  const title = findNavItem(portal, pathname)?.item.title ?? "Module"

  return (
    <>
      <PageHeader title={title} />
      <Empty className="rounded-xl border border-dashed border-border bg-card py-14">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <PlugZap aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Not connected yet</EmptyTitle>
          <EmptyDescription>
            {title} will show records from the bank&apos;s database once its service is connected in a later phase. No
            sample or placeholder figures are shown for real accounts.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex flex-wrap justify-center gap-2 sm:flex-row">
          {(AVAILABLE[portal.role] ?? []).map((link) => (
            <Link key={link.to} to={link.to} className={cn(buttonVariants({ variant: "secondary" }))}>
              {link.label}
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Link>
          ))}
        </EmptyContent>
      </Empty>
    </>
  )
}
