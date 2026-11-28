import { ArrowUp } from "lucide-react"

import { BrandLogo } from "@/components/BrandLogo"
import { Separator } from "@/components/ui/separator"
import { NAV_LINKS, PORTALS } from "@/components/landing/landing-data"
import { cn } from "@/lib/utils"

const CAPABILITIES = [
  "Customer management",
  "Digital field collections",
  "Transaction verification",
  "Loan management",
  "Audit trails",
  "Financial reporting",
] as const

const linkClass =
  "rounded-sm text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"

type FooterColumnProps = {
  title: string
  links: readonly { href: string; label: string }[]
}

function FooterColumn({ title, links }: FooterColumnProps) {
  return (
    <nav aria-label={title}>
      <h2 className="text-xs font-semibold tracking-[0.18em] text-foreground uppercase">
        {title}
      </h2>
      <ul className="mt-5 flex flex-col gap-3">
        {links.map((link) => (
          <li key={link.label}>
            <a href={link.href} className={linkClass}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function Footer() {
  const year = new Date().getFullYear()

  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto w-full max-w-7xl px-4 pt-16 pb-10 sm:px-6 lg:px-8">
        <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="max-w-sm">
            <BrandLogo showDescriptor />
            <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
              A unified platform for field collections, independent transaction
              verification, customer records, reporting and audit — built as an
              academic prototype for community banking operations.
            </p>
          </div>

          <FooterColumn
            title="Platform"
            links={NAV_LINKS.map((link) => ({ href: `#${link.id}`, label: link.label }))}
          />
          <FooterColumn
            title="Capabilities"
            links={CAPABILITIES.map((label) => ({ href: "#features", label }))}
          />
          <FooterColumn
            title="User portals"
            links={PORTALS.map((portal) => ({ href: `#${portal.id}`, label: portal.title }))}
          />
        </div>

        <Separator className="my-10" />

        <div className="flex flex-col gap-6 text-xs leading-relaxed text-muted-foreground md:flex-row md:items-start md:justify-between">
          <div className="flex max-w-3xl flex-col gap-2">
            <p>© {year} Nkrankwanta Community Bank Management System.</p>
            <p>
              Academic final-year project prototype, Catholic University of
              Ghana. Not an official banking service and not endorsed by any
              bank; all names, cards and figures shown are fictional
              demonstrations.
            </p>
          </div>
          <a href="#home" className={cn(linkClass, "inline-flex shrink-0 items-center gap-2 text-xs")}>
            <ArrowUp aria-hidden="true" className="size-3.5" />
            Back to top
          </a>
        </div>
      </div>
    </footer>
  )
}
