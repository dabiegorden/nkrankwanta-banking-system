import { useRef, useState, type MouseEvent } from "react"
import { ArrowUpRight, Menu } from "lucide-react"
import { Link } from "react-router"

import { BrandLogo } from "@/components/BrandLogo"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { NAV_LINKS, NAV_SECTION_IDS } from "@/components/landing/landing-data"
import { useActiveSection } from "@/hooks/use-active-section"
import { cn } from "@/lib/utils"

export function Navbar() {
  const activeId = useActiveSection(NAV_SECTION_IDS)
  const [menuOpen, setMenuOpen] = useState(false)
  const pendingTarget = useRef<string | null>(null)

  // Close the sheet first, then scroll once its scroll lock is released.
  function handleMobileLink(event: MouseEvent<HTMLAnchorElement>, id: string) {
    event.preventDefault()
    pendingTarget.current = id
    setMenuOpen(false)
  }

  function handleMenuClosed(open: boolean) {
    const id = pendingTarget.current
    if (open || !id) return
    pendingTarget.current = null
    document.getElementById(id)?.scrollIntoView()
    window.history.replaceState(null, "", `#${id}`)
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-(--header-height) w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <a
          href="#home"
          className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label="Nkrankwanta Community Bank — back to top"
        >
          <BrandLogo />
        </a>

        <nav aria-label="Primary" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV_LINKS.map((link) => {
              const active = activeId === link.id
              return (
                <li key={link.id}>
                  <a
                    href={`#${link.id}`}
                    aria-current={active ? "location" : undefined}
                    className={cn(
                      "rounded-sm px-3.5 py-2 text-xs font-semibold tracking-[0.12em] uppercase transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-subtle-foreground hover:text-foreground"
                    )}
                  >
                    {link.label}
                  </a>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="flex items-center gap-2">
          <Link
            to="/login"
            className={cn(buttonVariants({ size: "lg" }), "hidden px-4 sm:inline-flex")}
          >
            Access Portal
            <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
          </Link>

          <Sheet
            open={menuOpen}
            onOpenChange={setMenuOpen}
            onOpenChangeComplete={handleMenuClosed}
          >
            <SheetTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon-lg"
                  className="lg:hidden"
                  aria-label="Open navigation menu"
                />
              }
            >
              <Menu aria-hidden="true" />
            </SheetTrigger>
            <SheetContent
              side="right"
              className="w-[86%] gap-0 border-border bg-surface p-0 sm:max-w-sm"
            >
              <SheetHeader className="border-b border-border p-5 pr-14">
                <SheetTitle className="sr-only">Site navigation</SheetTitle>
                <BrandLogo showDescriptor />
                <SheetDescription className="sr-only">
                  Jump to a section of the page.
                </SheetDescription>
              </SheetHeader>

              <nav aria-label="Mobile" className="flex-1 overflow-y-auto p-3">
                <ul className="flex flex-col gap-1">
                  {NAV_LINKS.map((link) => {
                    const active = activeId === link.id
                    return (
                      <li key={link.id}>
                        <a
                          href={`#${link.id}`}
                          onClick={(event) => handleMobileLink(event, link.id)}
                          aria-current={active ? "location" : undefined}
                          className={cn(
                            "flex min-h-12 items-center gap-3 rounded-md px-4 text-base font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                            active
                              ? "bg-primary/10 text-primary"
                              : "text-subtle-foreground hover:bg-elevated hover:text-foreground"
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "h-5 w-0.5 rounded-full",
                              active ? "bg-primary" : "bg-transparent"
                            )}
                          />
                          {link.label}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </nav>

              <div className="border-t border-border p-5">
                <Link to="/login" className={cn(buttonVariants({ size: "xl" }), "w-full")}>
                  Access Portal
                  <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
                </Link>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
