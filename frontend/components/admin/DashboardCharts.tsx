import { useMemo, useState, type ReactNode } from "react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Label, Pie, PieChart, XAxis, YAxis } from "recharts"

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  collectorPerformance,
  transactionTrend,
  typeDistribution,
} from "@/lib/banking-selectors"
import { formatGhs, formatGhsCompact, formatNumber } from "@/lib/format"
import type { BankingDataset, TransactionType } from "@/src/types/banking.types"

/* ------------------------------------------------------------- shared -- */

/** Tooltip row that formats pesewas values as GHS. */
function moneyRow(value: unknown, name: unknown, item: { color?: string }, config: ChartConfig) {
  const key = String(name)
  return (
    <div className="flex w-full items-center gap-2">
      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[2px]" style={{ background: item.color }} />
      <span className="text-muted-foreground">{config[key]?.label ?? key}</span>
      <span className="ml-auto font-mono font-medium text-foreground tabular-nums">{formatGhs(Number(value))}</span>
    </div>
  )
}

/** Collapsible accessible table of the values behind a chart. */
export function ChartDataTable({ caption, headers, rows }: { caption: string; headers: string[]; rows: ReactNode[][] }) {
  return (
    <details className="group mt-2 text-xs print:hidden">
      <summary className="w-fit cursor-pointer rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        View data table
      </summary>
      <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-border">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-surface text-muted-foreground">
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col" className="px-2.5 py-1.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-border">
                {row.map((cell, j) => (
                  <td key={j} className="px-2.5 py-1.5 tabular-nums">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/* ------------------------------------------------- transaction trend -- */

const trendConfig = {
  total: { label: "Transactions", color: "var(--chart-1)" },
  value: { label: "Approved collections", color: "var(--chart-1)" },
} satisfies ChartConfig

type TrendMeasure = "total" | "value"

export function TransactionTrendChart({ data, now }: { data: BankingDataset; now: number }) {
  const [months, setMonths] = useState(6)
  const [measure, setMeasure] = useState<TrendMeasure>("total")
  const points = useMemo(
    () => transactionTrend(data, now, "month", months).map((p) => ({ ...p, total: p.approved + p.pending + p.rejected })),
    [data, now, months]
  )
  const latest = points.at(-1)

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="trend-measure">
          Trend measure
        </label>
        <NativeSelect id="trend-measure" size="sm" value={measure} onChange={(e) => setMeasure(e.target.value as TrendMeasure)}>
          <NativeSelectOption value="total">Transaction count</NativeSelectOption>
          <NativeSelectOption value="value">Approved collection value</NativeSelectOption>
        </NativeSelect>
        <label className="sr-only" htmlFor="trend-range">
          Trend range
        </label>
        <NativeSelect id="trend-range" size="sm" value={String(months)} onChange={(e) => setMonths(Number(e.target.value))}>
          <NativeSelectOption value="3">Last 3 months</NativeSelectOption>
          <NativeSelectOption value="6">Last 6 months</NativeSelectOption>
          <NativeSelectOption value="12">Last 12 months</NativeSelectOption>
        </NativeSelect>
      </div>
      <p className="sr-only">
        {measure === "total" ? "Monthly transaction counts" : "Monthly approved collection value"} for the last {months} months. Current month:{" "}
        {latest ? (measure === "total" ? `${latest.total} transactions` : formatGhs(latest.value)) : "no data"}.
      </p>
      <ChartContainer config={trendConfig} className="aspect-auto h-60 w-full">
        <AreaChart data={points} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
          <defs>
            <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.45} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={measure === "value" ? 64 : 36}
            tickFormatter={(v: number) => (measure === "value" ? formatGhsCompact(v) : formatNumber(v))}
            allowDecimals={false}
          />
          <ChartTooltip
            cursor={{ strokeDasharray: "4 4" }}
            content={
              <ChartTooltipContent
                indicator="line"
                formatter={measure === "value" ? (value, name, item) => moneyRow(value, name, item, trendConfig) : undefined}
              />
            }
          />
          <Area
            dataKey={measure}
            type="monotone"
            stroke={`var(--color-${measure})`}
            strokeWidth={2}
            fill="url(#trend-fill)"
            dot={{ r: 4, strokeWidth: 2, fill: "var(--card)" }}
            activeDot={{ r: 5 }}
          />
        </AreaChart>
      </ChartContainer>
      <ChartDataTable
        caption="Monthly transactions"
        headers={["Month", "Approved", "Pending", "Rejected", "Approved collection value"]}
        rows={points.map((p) => [p.label, p.approved, p.pending, p.rejected, formatGhs(p.value)])}
      />
    </div>
  )
}

/* -------------------------------------------------------- distribution -- */

const TYPE_COLORS: Record<TransactionType, string> = {
  field_collection: "var(--chart-1)",
  deposit: "var(--chart-2)",
  loan_repayment: "var(--chart-3)",
  loan_disbursement: "var(--chart-4)",
  withdrawal: "var(--chart-4)",
  adjustment: "var(--chart-5)",
  reversal: "var(--chart-5)",
}

export function TypeDistributionChart({ data, from, to }: { data: BankingDataset; from: number; to: number }) {
  const slices = useMemo(() => {
    const raw = typeDistribution(data, from, to)
    // Adjustments, reversals and disbursements are rare; fold them into one "Other" slice.
    const rare = (type: TransactionType) => type === "adjustment" || type === "reversal" || type === "loan_disbursement"
    const main = raw.filter((s) => !rare(s.type))
    const other = raw.filter((s) => rare(s.type))
    const merged = other.length
      ? [...main, { type: "adjustment" as const, label: "Adjustments, reversals & disbursements", count: other.reduce((n, s) => n + s.count, 0), value: other.reduce((n, s) => n + s.value, 0) }]
      : main
    return merged.map((s) => ({ ...s, key: s.type, fill: TYPE_COLORS[s.type] }))
  }, [data, from, to])
  const total = slices.reduce((n, s) => n + s.count, 0)
  const config = Object.fromEntries(slices.map((s) => [s.key, { label: s.label, color: s.fill }])) satisfies ChartConfig

  if (total === 0) {
    return <p className="py-16 text-center text-sm text-muted-foreground">No transactions in this period.</p>
  }

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col 2xl:flex-row">
      <ChartContainer config={config} className="aspect-square h-48 shrink-0">
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent nameKey="key" hideLabel />} />
          <Pie data={slices} dataKey="count" nameKey="key" innerRadius={58} outerRadius={84} strokeWidth={2} stroke="var(--card)" paddingAngle={1}>
            {slices.map((s) => (
              <Cell key={s.key} fill={s.fill} />
            ))}
            <Label
              content={({ viewBox }) =>
                viewBox && "cx" in viewBox ? (
                  <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) - 6} className="fill-foreground font-heading text-2xl font-extrabold">
                      {formatNumber(total)}
                    </tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 16} className="fill-muted-foreground text-xs">
                      Transactions
                    </tspan>
                  </text>
                ) : null
              }
            />
          </Pie>
        </PieChart>
      </ChartContainer>
      <ul className="grid w-full min-w-0 gap-2 text-sm" aria-label="Transaction distribution by type">
        {slices.map((s) => (
          <li key={s.key} className="flex items-center gap-2.5">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: s.fill }} />
            <span className="min-w-0 flex-1 truncate text-subtle-foreground">{s.label}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{s.count}</span>
            <span className="w-11 text-right font-semibold tabular-nums">{Math.round((s.count / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ----------------------------------------------- collector performance -- */

const performanceConfig = {
  approved: { label: "Approved", color: "var(--chart-1)" },
  pending: { label: "Pending verification", color: "var(--chart-2)" },
} satisfies ChartConfig

export function CollectorPerformanceChart({ data, from, to }: { data: BankingDataset; from: number; to: number }) {
  const rows = useMemo(
    () =>
      collectorPerformance(data, from, to)
        .filter((r) => r.count > 0)
        .slice(0, 6)
        .map((r) => ({ ...r, short: r.name.split(" ")[0] + " " + (r.name.split(" ")[1]?.[0] ?? "") + "." })),
    [data, from, to]
  )
  if (rows.length === 0) return <p className="py-16 text-center text-sm text-muted-foreground">No collector activity in this period.</p>

  return (
    <>
      <ChartContainer config={performanceConfig} className="aspect-auto h-64 w-full">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 12 }} barCategoryGap={8} accessibilityLayer>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <YAxis dataKey="short" type="category" tickLine={false} axisLine={false} width={78} />
          <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(v: number) => formatGhsCompact(v)} />
          <ChartTooltip
            cursor={{ fill: "var(--accent)", opacity: 0.4 }}
            content={<ChartTooltipContent labelKey="name" labelFormatter={(_, payload) => payload?.[0]?.payload?.name} formatter={(value, name, item) => moneyRow(value, name, item, performanceConfig)} />}
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="approved" stackId="a" fill="var(--color-approved)" radius={[4, 0, 0, 4]} stroke="var(--card)" strokeWidth={1} />
          <Bar dataKey="pending" stackId="a" fill="var(--color-pending)" radius={[0, 4, 4, 0]} stroke="var(--card)" strokeWidth={1} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable
        caption="Collector performance"
        headers={["Collector", "Entries", "Approved", "Pending"]}
        rows={rows.map((r) => [r.name, r.count, formatGhs(r.approved), formatGhs(r.pending)])}
      />
    </>
  )
}

/* -------------------------------------------- approved versus pending -- */

const approvedPendingConfig = {
  approved: { label: "Approved", color: "var(--chart-1)" },
  pending: { label: "Pending", color: "var(--chart-2)" },
} satisfies ChartConfig

export function ApprovedPendingChart({ data, now, periodDays }: { data: BankingDataset; now: number; periodDays: number }) {
  const bucket = periodDays <= 7 ? "day" : periodDays <= 90 ? "week" : "month"
  const count = bucket === "day" ? periodDays : bucket === "week" ? Math.ceil(periodDays / 7) : Math.ceil(periodDays / 30)
  const points = useMemo(() => transactionTrend(data, now, bucket, count), [data, now, bucket, count])

  return (
    <>
      <p className="sr-only">
        Approved versus pending transaction counts per {bucket}. Totals: {points.reduce((n, p) => n + p.approved, 0)} approved,{" "}
        {points.reduce((n, p) => n + p.pending, 0)} pending.
      </p>
      <ChartContainer config={approvedPendingConfig} className="aspect-auto h-60 w-full">
        <BarChart data={points} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
          <YAxis tickLine={false} axisLine={false} width={30} allowDecimals={false} />
          <ChartTooltip cursor={{ fill: "var(--accent)", opacity: 0.4 }} content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="approved" stackId="s" fill="var(--color-approved)" stroke="var(--card)" strokeWidth={1} />
          <Bar dataKey="pending" stackId="s" fill="var(--color-pending)" radius={[4, 4, 0, 0]} stroke="var(--card)" strokeWidth={1} />
        </BarChart>
      </ChartContainer>
      <ChartDataTable
        caption="Approved versus pending transactions"
        headers={[bucket === "day" ? "Day" : bucket === "week" ? "Week starting" : "Month", "Approved", "Pending", "Rejected"]}
        rows={points.map((p) => [p.label, p.approved, p.pending, p.rejected])}
      />
    </>
  )
}
