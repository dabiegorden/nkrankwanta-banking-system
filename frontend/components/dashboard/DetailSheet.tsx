import type { ReactNode } from "react"
import { FileQuestion } from "lucide-react"

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"

/**
 * Right-hand record panel. On phones it fills the screen width; on larger
 * screens it is a wide side sheet. Focus is trapped and restored by the sheet.
 */
export function DetailSheet({
  open,
  onClose,
  title,
  description,
  badges,
  actions,
  children,
  size = "default",
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  badges?: ReactNode
  actions?: ReactNode
  children: ReactNode
  size?: "default" | "lg"
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className={cn("w-full gap-0 overflow-hidden border-border bg-card p-0 data-[side=right]:w-full", size === "lg" ? "data-[side=right]:sm:max-w-3xl" : "data-[side=right]:sm:max-w-xl")}
      >
        <SheetHeader className="gap-2 border-b border-border px-5 pt-5 pb-4 pr-12">
          <SheetTitle className="font-heading text-lg leading-snug font-bold break-words">{title}</SheetTitle>
          {description && <SheetDescription className="text-sm text-muted-foreground">{description}</SheetDescription>}
          {badges && <div className="flex flex-wrap items-center gap-2">{badges}</div>}
          {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

/** Shown inside a DetailSheet when the requested record does not exist. */
export function RecordNotFound({ label }: { label: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestion aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{label} not found</EmptyTitle>
        <EmptyDescription>The record may have been removed by a demo data reset, or the link is incorrect.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
