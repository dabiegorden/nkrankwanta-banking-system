import type { ReactNode } from "react"

import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"

export type QueueView<V extends string> = { value: V; label: string; count?: number }

/**
 * Work-queue views ("Assigned to me", "Unassigned", …). Every tab has its own
 * panel for assistive technology; only the active panel renders its content.
 */
export function QueueTabs<V extends string>({ views, value, onChange, children, label }: { views: QueueView<V>[]; value: V; onChange: (value: V) => void; children: ReactNode; label: string }) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as V)}>
      <ScrollableTabsList aria-label={label}>
        {views.map((view) => (
          <TabsTrigger key={view.value} value={view.value} className="gap-1.5 px-3">
            {view.label}
            {view.count !== undefined && <span className="rounded-full bg-background/60 px-1.5 text-xs tabular-nums">{view.count}</span>}
          </TabsTrigger>
        ))}
      </ScrollableTabsList>
      {views.map((view) => (
        <TabsContent key={view.value} value={view.value} className="mt-2 min-w-0">
          {view.value === value && children}
        </TabsContent>
      ))}
    </Tabs>
  )
}
