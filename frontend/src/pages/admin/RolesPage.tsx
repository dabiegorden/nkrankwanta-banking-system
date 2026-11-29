import { KeyRound, Lock, Scale } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Tone } from "@/lib/banking-labels"
import { LEVEL_LABELS, PERMISSION_LABELS, PERMISSION_MATRIX, PERMISSIONS, ROLE_DESCRIPTIONS, type PermissionLevel } from "@/lib/permissions"
import { ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { useBankingData } from "@/src/stores/bankingStore"

const LEVEL_TONE: Record<PermissionLevel, Tone> = {
  none: "neutral",
  own: "info",
  view: "info",
  record: "violet",
  review: "primary",
  oversee: "warning",
  manage: "success",
}

export function RolesPage() {
  const data = useBankingData()

  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        description="The four portal roles and what each may do. This matrix is read-only: it is the same table the demo service checks before every action."
      />

      <section aria-label="Roles" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {USER_ROLES.map((role) => {
          const config = ROLE_CONFIG[role]
          const users = data.users.filter((u) => u.role === role)
          return (
            <article key={role} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center gap-3">
                <span className={cn("flex size-10 items-center justify-center rounded-full ring-1", config.accent === "primary" ? "bg-primary/12 text-primary ring-primary/25" : "bg-violet/15 text-violet-soft ring-violet/30")}>
                  <config.icon aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold">{config.label}</h2>
                  <p className="text-xs text-muted-foreground">
                    {users.length} users · {users.filter((u) => u.status === "active").length} active
                  </p>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-subtle-foreground">{ROLE_DESCRIPTIONS[role]}</p>
            </article>
          )
        })}
      </section>

      <SectionCard title="Permission matrix" description="Access level per module and role" icon={KeyRound} contentClassName="px-0 sm:px-0">
        <Table>
          <TableCaption className="sr-only">Permission level for each module and role</TableCaption>
          <TableHeader className="bg-surface">
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="pl-4 sm:pl-5">Module</TableHead>
              {USER_ROLES.map((role) => (
                <TableHead key={role} scope="col">
                  {ROLE_CONFIG[role].label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PERMISSIONS.map((permission) => (
              <TableRow key={permission}>
                <TableHead scope="row" className="h-auto py-3 pl-4 align-top font-normal sm:pl-5">
                  <span className="block font-semibold text-foreground">{PERMISSION_LABELS[permission].label}</span>
                  <span className="block text-xs whitespace-normal text-muted-foreground">{PERMISSION_LABELS[permission].description}</span>
                </TableHead>
                {USER_ROLES.map((role) => {
                  const level = PERMISSION_MATRIX[role][permission]
                  return (
                    <TableCell key={role} className="py-3">
                      <StatusBadge status={{ label: LEVEL_LABELS[level].label, tone: LEVEL_TONE[level] }} />
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Access levels" icon={Lock}>
          <dl className="grid gap-3">
            {(Object.keys(LEVEL_LABELS) as PermissionLevel[]).map((level) => (
              <div key={level} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
                <dt className="sm:w-36 sm:shrink-0">
                  <StatusBadge status={{ label: LEVEL_LABELS[level].label, tone: LEVEL_TONE[level] }} />
                </dt>
                <dd className="text-sm text-subtle-foreground">{LEVEL_LABELS[level].description}</dd>
              </div>
            ))}
          </dl>
        </SectionCard>
        <SectionCard title="Separation of duties" icon={Scale}>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed text-subtle-foreground">
            <li>The maker and the checker of any transaction, loan or reconciliation must be different users — including administrators.</li>
            <li>Administrators oversee approvals (assign reviewers, escalate, add notes) but cannot approve or reject financial items.</li>
            <li>Approved financial records are never edited; corrections are made through linked, independently approved reversals.</li>
            <li>Users cannot suspend or archive themselves, and the last active administrator cannot be removed.</li>
            <li>Role changes and sign-in accounts are provisioned by the backend; staff cannot assign roles to themselves.</li>
          </ul>
          <DemoNotice className="mt-4" title="Demonstration enforcement">
            These rules are enforced by the browser demo service for review purposes only. The backend will enforce them server-side.
          </DemoNotice>
        </SectionCard>
      </div>
    </>
  )
}
