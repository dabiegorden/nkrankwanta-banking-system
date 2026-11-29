import { Badge } from "@/components/ui/badge"
import type { LabelTone, Tone } from "@/lib/banking-labels"
import { cn } from "@/lib/utils"

const TONE_CLASSES: Record<Tone, string> = {
  success: "border-success/35 bg-success/10 text-success",
  warning: "border-warning/35 bg-warning/10 text-warning",
  danger: "border-destructive/40 bg-destructive/12 text-[#F87171]",
  info: "border-info/35 bg-info/10 text-info",
  violet: "border-violet/40 bg-violet/12 text-violet-soft",
  primary: "border-primary/40 bg-primary/10 text-primary",
  neutral: "border-border bg-elevated text-subtle-foreground",
}

const DOT_CLASSES: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-[#F87171]",
  info: "bg-info",
  violet: "bg-violet-soft",
  primary: "bg-primary",
  neutral: "bg-muted-foreground",
}

/**
 * Status pill. The label text always carries the meaning; colour and the
 * leading dot only reinforce it, so status is never conveyed by colour alone.
 */
export function StatusBadge({ status, className }: { status: LabelTone; className?: string }) {
  return (
    <Badge variant="outline" className={cn("h-6 gap-1.5 px-2 font-medium", TONE_CLASSES[status.tone], className)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", DOT_CLASSES[status.tone])} />
      {status.label}
    </Badge>
  )
}
