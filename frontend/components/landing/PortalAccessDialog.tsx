import type { ComponentProps, ReactNode } from "react"
import { LockKeyhole } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { PORTALS } from "@/components/landing/landing-data"
import { cn } from "@/lib/utils"

type PortalAccessDialogProps = Pick<
  ComponentProps<typeof Button>,
  "variant" | "size" | "className"
> & {
  children: ReactNode
}

/**
 * "Access Portal" entry point. Portal authentication arrives in a later phase,
 * so the trigger explains that instead of routing to a page that does not exist.
 */
export function PortalAccessDialog({
  children,
  variant,
  size,
  className,
}: PortalAccessDialogProps) {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button variant={variant} size={size} className={className} />}
      >
        {children}
      </DialogTrigger>
      <DialogContent className="gap-6 overflow-hidden border border-border bg-card p-6 ring-0 sm:max-w-lg">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-16 size-56 rounded-full bg-primary/20 blur-3xl"
        />
        <DialogHeader className="relative gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
              <LockKeyhole className="size-5" aria-hidden="true" />
            </span>
            <Badge variant="outline" className="border-primary/40 text-primary">
              Phase 1 · Public preview
            </Badge>
          </div>
          <DialogTitle className="text-xl leading-snug font-bold">
            Portal sign-in is not available yet
          </DialogTitle>
          <DialogDescription className="text-[0.95rem] leading-relaxed text-subtle-foreground">
            This implementation phase covers the public introduction to the
            system only. Secure sign-in for the four role portals will be
            introduced in a later phase.
          </DialogDescription>
        </DialogHeader>

        <ul className="relative grid grid-cols-2 gap-2" aria-label="Planned portals">
          {PORTALS.map((portal) => (
            <li
              key={portal.id}
              className="flex items-center gap-2.5 rounded-md border border-border bg-elevated px-3 py-2.5 text-sm"
            >
              <portal.icon
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0",
                  portal.accent === "primary" ? "text-primary" : "text-violet-soft"
                )}
              />
              {portal.shortTitle}
            </li>
          ))}
        </ul>

        <p className="relative text-sm leading-relaxed text-muted-foreground">
          When sign-in is introduced, accounts will be issued by authorized bank
          administrators. Staff roles cannot be self-selected or self-registered.
        </p>

        <DialogFooter className="relative -mx-6 -mb-6 border-border bg-surface px-6 py-4">
          <DialogClose render={<Button size="lg" className="px-5" />}>
            Understood
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
