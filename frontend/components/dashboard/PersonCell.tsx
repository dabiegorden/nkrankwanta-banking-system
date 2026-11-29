import type { ReactNode } from "react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { initials } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Avatar initials with a name and optional secondary line. */
export function PersonCell({ name, detail, accent = "primary" }: { name: ReactNode; detail?: ReactNode; accent?: "primary" | "violet" }) {
  const text = typeof name === "string" ? name : ""
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar className="size-8 shrink-0">
        <AvatarFallback className={cn("text-[0.7rem] font-bold", accent === "primary" ? "bg-primary/15 text-primary" : "bg-violet/18 text-violet-soft")}>
          {initials(text) || "?"}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <div className="truncate font-medium">{name}</div>
        {detail && <div className="truncate text-xs text-muted-foreground">{detail}</div>}
      </div>
    </div>
  )
}
