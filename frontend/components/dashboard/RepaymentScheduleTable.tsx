import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { LabelTone } from "@/lib/banking-labels"
import { formatDate, formatGhs } from "@/lib/format"
import type { RepaymentInstallment } from "@/src/types/banking.types"

const INSTALMENT_STATUS: Record<RepaymentInstallment["status"], LabelTone> = {
  paid: { label: "Paid", tone: "success" },
  partial: { label: "Part paid", tone: "info" },
  due: { label: "Due soon", tone: "primary" },
  overdue: { label: "Overdue", tone: "warning" },
  upcoming: { label: "Upcoming", tone: "neutral" },
}

/**
 * Instalment table for a loan schedule. Paid amounts are split pro-rata into
 * principal and interest, as stated in the demo loan assumptions.
 */
export function RepaymentScheduleTable({ schedule, caption, projected = false }: { schedule: RepaymentInstallment[]; caption: string; projected?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader className="bg-surface">
          <TableRow className="hover:bg-transparent">
            <TableHead>#</TableHead>
            <TableHead>{projected ? "Projected due date" : "Due date"}</TableHead>
            <TableHead className="text-right">Principal</TableHead>
            <TableHead className="text-right">Interest</TableHead>
            <TableHead className="text-right">Instalment</TableHead>
            {!projected && <TableHead className="text-right">Paid (principal · interest)</TableHead>}
            {!projected && <TableHead>Status</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {schedule.map((i) => (
            <TableRow key={i.number}>
              <TableCell className="tabular-nums">{i.number}</TableCell>
              <TableCell className="tabular-nums">{formatDate(i.dueDate)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatGhs(i.principal)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatGhs(i.interest)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatGhs(i.total)}</TableCell>
              {!projected && (
                <TableCell className="text-right tabular-nums">
                  {formatGhs(i.paid)}
                  {i.paid > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {formatGhs(i.principalPaid)} · {formatGhs(i.interestPaid)}
                    </span>
                  )}
                </TableCell>
              )}
              {!projected && (
                <TableCell>
                  <StatusBadge status={INSTALMENT_STATUS[i.status]} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
