import type { ComponentProps } from "react"

import { TabsList } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

/**
 * Tab list that scrolls horizontally inside its own container on narrow
 * screens instead of widening the page.
 */
export function ScrollableTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return (
    <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1">
      <TabsList className={cn("w-max", className)} {...props} />
    </div>
  )
}
