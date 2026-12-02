import { useQuery } from "@tanstack/react-query"
import { Check, CircleAlert, Minus, ShieldCheck } from "lucide-react"

import { PageHeader } from "@/components/dashboard/PageHeader"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ROLE_CONFIG, USER_ROLES } from "@/lib/roles"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { adminUsersService } from "@/src/services/admin-users.service"
import { queryKeys } from "@/src/services/query-keys"
import type { UserRole } from "@/src/types/auth.types"

type Permission = { id: string; label: string; roles: UserRole[] }

/**
 * Read-only matrix of the permissions the server enforces today. There are
 * no toggles: roles and permissions are not configurable from the browser.
 */
export function EnforcedPermissionsPage() {
  // Server-enforced permissions change only with a deployment: cache for the session.
  const query = useQuery({ queryKey: queryKeys.permissions, queryFn: () => unwrap(adminUsersService.permissions()), staleTime: Infinity })
  const permissions: Permission[] | null = query.data?.permissions ?? null
  const error = query.isError ? apiErrorOf(query.error).message : null

  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        description="The four portal roles and the permissions the server currently enforces. Banking permissions are added as each module's API is connected."
      />
      <SectionCard title="Enforced permissions" icon={ShieldCheck} description="Read-only. Every check runs on the server using the role stored in the database.">
        {error && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!permissions && !error && <Skeleton className="h-64 w-full" />}
        {permissions && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Permission</TableHead>
                  {USER_ROLES.map((role) => (
                    <TableHead key={role} className="text-center">
                      {ROLE_CONFIG[role].label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {permissions.map((permission) => (
                  <TableRow key={permission.id}>
                    <TableCell className="min-w-56">{permission.label}</TableCell>
                    {USER_ROLES.map((role) => {
                      const allowed = permission.roles.includes(role)
                      return (
                        <TableCell key={role} className="text-center">
                          {allowed ? (
                            <Check aria-hidden="true" className="mx-auto size-4 text-success" />
                          ) : (
                            <Minus aria-hidden="true" className="mx-auto size-4 text-muted-foreground" />
                          )}
                          <span className="sr-only">{allowed ? "Allowed" : "Not allowed"}</span>
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
    </>
  )
}
