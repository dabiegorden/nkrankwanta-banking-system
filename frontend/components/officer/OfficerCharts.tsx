import { useMemo, useState } from "react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Label, Line, Pie, PieChart, XAxis, YAxis } from "recharts"

import { ChartDataTable } from "@/components/dashboard/DashboardCharts"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { LOAN_STATUS } from "@/lib/banking-labels"
import { affectsBalance } from "@/lib/banking-rules"
import { transactionTrend, verificationTrend } from "@/lib/banking-selectors"
import { formatGhs, formatGhsCompact, formatNumber } from "@/lib/format"
import type { BankingDataset, LoanStatus } from "@/src/types/banking.types"

/* --------------------------------------------------- verification trend -- */

const trendConfig = {
  approved: { label: "Approved", color: "var(--chart-1)" },
  rejected: { label: "Rejected", color: "var(--chart-2)" },
} satisfies ChartConfig

/** Verification decisions per day, by decision time. */
export function VerificationTrendChart({ data, now }: { data: BankingDataset; now: number }) {
  const [days, setDays] = useState(7)
  const points = useMemo(() => verificationTrend(data, now, days), [data, now, days])
  const totals = points.reduce((t, p) => ({ approved: t.approved + p.approved, rejected: t.rejected + p.rejected }), { approved: 0, rejected: 0 })
  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {formatNumber(totals.approved)} approved · {formatNumber(totals.rejected)} rejected
        </p>
        <label className="sr-only" htmlFor="verification-range">
          Verification trend range
        </label>
        <NativeSelect id="verification-range" size="sm" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
          <NativeSelectOption value="7">Last 7 days</NativeSelectOption>
          <NativeSelectOption value="14">Last 14 days</NativeSelectOption>
          <NativeSelectOption value="30">Last 30 days</NativeSelectOption>
        </NativeSelect>
      </div>
      <p className="sr-only">
        Daily verification decisions for the last {days} days: {totals.approved} approved and {totals.rejected} rejected.
      </p>
      <ChartContainer config={trendConfig} className="aspect-auto h-60 w-full">
        <AreaChart data={points} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
          <defs>
            <linearGradient id="verification-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.4} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
          <YAxis tickLine={false} axisLine={false} width={30} allowDecimals={false} />
          <ChartTooltip cursor={{ strokeDasharray: "4 4" }} content={<ChartTooltipContent indicator="line" />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Area dataKey="approved" type="monotone" stroke="var(--color-approved)" strokeWidth={2} fill="url(#verification-fill)" dot={{ r: 3, strokeWidth: 2, fill: "var(--card)" }} activeDot={{ r: 5 }} />
          <Line dataKey="rejected" type="monotone" stroke="var(--color-rejected)" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3, strokeWidth: 2, fill: "var(--card)" }} />
        </AreaChart>
      </ChartContainer>
      <ChartDataTable caption="Daily verification decisions" headers={["Day", "Submitted", "Approved", "Rejected"]} rows={points.map((p) => [p.label, p.submitted, p.approved, p.rejected])} />
    </div>
  )
}

/* ------------------------------------------------ verification overview -- */

const OUTCOMES = [
  { key: "approved", label: "Approved", fill: "var(--chart-2)" },
  { key: "pending", label: "Pending", fill: "var(--chart-1)" },
  { key: "rejected", label: "Rejected", fill: "var(--chart-3)" },
] as const

/** Outcome mix of transactions submitted in the period, with the share already reviewed. */
export function VerificationOverviewChart({ data, from, to }: { data: BankingDataset; from: number; to: number }) {
  const slices = useMemo(() => {
    const counts = { approved: 0, pending: 0, rejected: 0 }
    for (const tx of data.transactions) {
      if (tx.createdAt < from || tx.createdAt > to) continue
      if (affectsBalance(tx.status)) counts.approved += 1
      else if (tx.status === "pending_verification") counts.pending += 1
      else counts.rejected += 1
    }
    return OUTCOMES.map((o) => ({ ...o, count: counts[o.key] }))
  }, [data, from, to])
  const total = slices.reduce((n, s) => n + s.count, 0)
  const reviewed = total ? Math.round(((total - slices[1].count) / total) * 100) : 0
  const config = Object.fromEntries(slices.map((s) => [s.key, { label: s.label, color: s.fill }])) satisfies ChartConfig

  if (total === 0) return <p className="py-16 text-center text-sm text-muted-foreground">No transactions submitted in this period.</p>
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row xl:flex-col 2xl:flex-row">
      <ChartContainer config={config} className="aspect-square h-44 shrink-0">
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent nameKey="key" hideLabel />} />
          <Pie data={slices} dataKey="count" nameKey="key" innerRadius={54} outerRadius={78} strokeWidth={2} stroke="var(--card)" paddingAngle={1}>
            {slices.map((s) => (
              <Cell key={s.key} fill={s.fill} />
            ))}
            <Label
              content={({ viewBox }) =>
                viewBox && "cx" in viewBox ? (
                  <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) - 6} className="fill-foreground font-heading text-2xl font-extrabold">
                      {reviewed}%
                    </tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 15} className="fill-muted-foreground text-xs">
                      Reviewed
                    </tspan>
                  </text>
                ) : null
              }
            />
          </Pie>
        </PieChart>
      </ChartContainer>
      <ul className="grid w-full min-w-0 gap-2 text-sm" aria-label="Verification outcomes">
        {slices.map((s) => (
          <li key={s.key} className="flex items-center gap-2.5">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: s.fill }} />
            <span className="min-w-0 flex-1 truncate text-subtle-foreground">{s.label}</span>
            <span className="font-semibold tabular-nums">{formatNumber(s.count)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ---------------------------------------------- collection performance -- */

const collectionConfig = { value: { label: "Approved collections", color: "var(--chart-1)" } } satisfies ChartConfig

/** Approved collection value per day or week. */
export function CollectionPerformanceChart({ data, now }: { data: BankingDataset; now: number }) {
  const [bucket, setBucket] = useState<"day" | "week">("day")
  const points = useMemo(() => transactionTrend(data, now, bucket, bucket === "day" ? 14 : 12), [data, now, bucket])
  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex justify-end">
        <label className="sr-only" htmlFor="collection-bucket">
          Collection grouping
        </label>
        <NativeSelect id="collection-bucket" size="sm" value={bucket} onChange={(e) => setBucket(e.target.value as "day" | "week")}>
          <NativeSelectOption value="day">Daily, last 14 days</NativeSelectOption>
          <NativeSelectOption value="week">Weekly, last 12 weeks</NativeSelectOption>
        </NativeSelect>
      </div>
      <ChartContainer config={collectionConfig} className="aspect-auto h-56 w-full">
        <BarChart data={points} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={10} />
          <YAxis tickLine={false} axisLine={false} width={60} tickFormatter={(v: number) => formatGhsCompact(v)} />
          <ChartTooltip cursor={{ fill: "var(--accent)", opacity: 0.4 }} content={<ChartTooltipContent formatter={(value) => `Approved: ${formatGhs(Number(value))}`} />} />
          <Bar dataKey="value" fill="var(--color-value)" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable caption="Approved collection value" headers={[bucket === "day" ? "Day" : "Week starting", "Approved value", "Approved entries"]} rows={points.map((p) => [p.label, formatGhs(p.value), p.approved])} />
    </div>
  )
}

/* --------------------------------------------------------- loan status -- */

const LOAN_ORDER: LoanStatus[] = ["pending_review", "approved", "disbursed", "active", "overdue", "completed", "rejected"]
const loanConfig = { count: { label: "Loans", color: "var(--chart-2)" } } satisfies ChartConfig

/** Loan applications by status (drafts excluded: they have not been submitted). */
export function LoanStatusChart({ data }: { data: BankingDataset }) {
  const rows = useMemo(() => LOAN_ORDER.map((status) => ({ status, label: LOAN_STATUS[status].label, count: data.loans.filter((l) => l.status === status).length })), [data.loans])
  return (
    <>
      <ChartContainer config={loanConfig} className="aspect-auto h-60 w-full">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 16 }} accessibilityLayer>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <YAxis dataKey="label" type="category" tickLine={false} axisLine={false} width={104} />
          <XAxis type="number" tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip cursor={{ fill: "var(--accent)", opacity: 0.4 }} content={<ChartTooltipContent hideLabel />} />
          <Bar dataKey="count" fill="var(--color-count)" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable caption="Loans by status" headers={["Status", "Loans"]} rows={rows.map((r) => [r.label, r.count])} />
    </>
  )
}
