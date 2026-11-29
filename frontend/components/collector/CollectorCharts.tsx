import { useMemo, useState } from "react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { ChartDataTable } from "@/components/dashboard/DashboardCharts"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { ASSIGNMENT_STATUS } from "@/lib/banking-labels"
import { affectsBalance, DAY_MS, startOfDay } from "@/lib/banking-rules"
import { assignmentStatus, collectionDay } from "@/lib/banking-selectors"
import { formatGhs, formatGhsCompact } from "@/lib/format"
import type { AssignmentStatus, BankingDataset } from "@/src/types/banking.types"

/* --------------------------------------------- submitted versus approved -- */

const submittedConfig = {
  submitted: { label: "Submitted", color: "var(--chart-2)" },
  approved: { label: "Approved", color: "var(--chart-1)" },
} satisfies ChartConfig

/**
 * Value submitted per collection day against the value later approved. The
 * gap is still pending or was rejected; only approved value is money posted.
 */
export function SubmittedApprovedChart({ data, now }: { data: BankingDataset; now: number }) {
  const [days, setDays] = useState(7)
  const points = useMemo(() => {
    const first = startOfDay(now) - (days - 1) * DAY_MS
    const fmt = new Intl.DateTimeFormat("en-GH", days <= 7 ? { weekday: "short" } : { day: "numeric", month: "short" })
    const rows = Array.from({ length: days }, (_, i) => ({ label: fmt.format(first + i * DAY_MS), submitted: 0, approved: 0 }))
    for (const tx of data.transactions) {
      if (tx.type === "reversal") continue
      const i = Math.floor((collectionDay(tx) - first) / DAY_MS)
      if (i < 0 || i >= days) continue
      rows[i].submitted += tx.amount
      if (affectsBalance(tx.status)) rows[i].approved += tx.amount
    }
    return rows
  }, [data, now, days])
  const totals = points.reduce((t, p) => ({ submitted: t.submitted + p.submitted, approved: t.approved + p.approved }), { submitted: 0, approved: 0 })

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {formatGhs(totals.submitted)} submitted · {formatGhs(totals.approved)} approved
        </p>
        <label className="sr-only" htmlFor="submitted-range">
          Submitted versus approved range
        </label>
        <NativeSelect id="submitted-range" size="sm" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
          <NativeSelectOption value="7">Last 7 days</NativeSelectOption>
          <NativeSelectOption value="14">Last 14 days</NativeSelectOption>
          <NativeSelectOption value="30">Last 30 days</NativeSelectOption>
        </NativeSelect>
      </div>
      <p className="sr-only">
        Collections submitted and approved per day for the last {days} days: {formatGhs(totals.submitted)} submitted, {formatGhs(totals.approved)} approved.
      </p>
      <ChartContainer config={submittedConfig} className="aspect-auto h-56 w-full">
        <BarChart data={points} margin={{ left: 0, right: 8, top: 8 }} barGap={2} accessibilityLayer>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
          <YAxis tickLine={false} axisLine={false} width={58} tickFormatter={(v: number) => formatGhsCompact(v)} />
          <ChartTooltip cursor={{ fill: "var(--accent)", opacity: 0.4 }} content={<ChartTooltipContent formatter={(value, name) => `${submittedConfig[name as keyof typeof submittedConfig]?.label ?? name}: ${formatGhs(Number(value))}`} />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="submitted" fill="var(--color-submitted)" radius={[4, 4, 0, 0]} />
          <Bar dataKey="approved" fill="var(--color-approved)" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable caption="Submitted versus approved collections" headers={["Day", "Submitted", "Approved"]} rows={points.map((p) => [p.label, formatGhs(p.submitted), formatGhs(p.approved)])} />
    </div>
  )
}

/* ------------------------------------------------ assignment completion -- */

const STATUS_ORDER: AssignmentStatus[] = ["completed", "submitted", "in_progress", "assigned", "overdue", "cancelled"]
const completionConfig = { count: { label: "Visits", color: "var(--chart-1)" } } satisfies ChartConfig

/** The collector's field visits scheduled in the period, by current status. */
export function AssignmentCompletionChart({ data, now, from }: { data: BankingDataset; now: number; from: number }) {
  const rows = useMemo(() => {
    const counts = new Map<AssignmentStatus, number>(STATUS_ORDER.map((s) => [s, 0]))
    for (const a of data.assignments) {
      if (a.scheduledFor < startOfDay(from) || a.scheduledFor > now + 7 * DAY_MS) continue
      const status = assignmentStatus(a, now)
      counts.set(status, (counts.get(status) ?? 0) + 1)
    }
    return STATUS_ORDER.map((status) => ({ status, label: ASSIGNMENT_STATUS[status].label, count: counts.get(status) ?? 0 }))
  }, [data, now, from])
  const due = rows.filter((r) => r.status !== "cancelled").reduce((n, r) => n + r.count, 0)
  const done = rows.filter((r) => r.status === "completed" || r.status === "submitted").reduce((n, r) => n + r.count, 0)

  if (rows.every((r) => r.count === 0)) return <p className="py-16 text-center text-sm text-muted-foreground">No field visits scheduled in this period.</p>
  return (
    <>
      <p className="mb-2 text-xs text-muted-foreground">
        {due ? `${Math.round((done / due) * 100)}% of ${due} visits submitted or completed` : "No visits due"} · completed visits have an approved collection
      </p>
      <ChartContainer config={completionConfig} className="aspect-auto h-56 w-full">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 16 }} accessibilityLayer>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <YAxis dataKey="label" type="category" tickLine={false} axisLine={false} width={88} />
          <XAxis type="number" tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip cursor={{ fill: "var(--accent)", opacity: 0.4 }} content={<ChartTooltipContent hideLabel />} />
          <Bar dataKey="count" fill="var(--color-count)" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable caption="Field visits by status" headers={["Status", "Visits"]} rows={rows.map((r) => [r.label, r.count])} />
    </>
  )
}
