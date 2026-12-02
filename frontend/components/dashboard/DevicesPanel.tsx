import { useState } from "react"
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query"
import { Laptop, MonitorSmartphone, Smartphone, Tablet } from "lucide-react"

import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { formatDateTime } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiResult } from "@/src/services/api-client"
import type { SignInDevice } from "@/src/services/security.service"

const ICONS = { desktop: Laptop, mobile: Smartphone, tablet: Tablet, unknown: MonitorSmartphone }

/**
 * Sign-in devices with block / unblock. Blocking revokes the device's
 * sessions and stops it signing in again. Used for the signed-in user's own
 * devices (profile) and by Administrators for another user.
 */
export function DevicesPanel({
  queryKey,
  load,
  setStatus,
  allowUnblock,
}: {
  queryKey: QueryKey
  load: () => Promise<ApiResult<{ devices: SignInDevice[] }>>
  setStatus: (device: SignInDevice, action: "block" | "unblock", reason: string) => Promise<ApiResult<{ devices: SignInDevice[]; revokedSessions: number }>>
  allowUnblock: boolean
}) {
  const [target, setTarget] = useState<{ device: SignInDevice; action: "block" | "unblock" } | null>(null)
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey, queryFn: () => unwrap(load()) })
  const devices = query.data?.devices ?? (query.isError ? "error" : null)
  const change = useMutation({
    mutationFn: ({ device, action, reason }: { device: SignInDevice; action: "block" | "unblock"; reason: string }) => unwrap(setStatus(device, action, reason)),
    // The server returns the updated list; write it straight into the cache.
    onSuccess: (data) => queryClient.setQueryData(queryKey, { devices: data.devices }),
  })

  if (devices === null) return <Skeleton className="h-24 w-full" />
  if (devices === "error") return <p className="text-sm text-muted-foreground">Devices could not be loaded.</p>
  if (!devices.length) return <p className="text-sm text-muted-foreground">No devices recorded yet. Devices are recorded at the next sign-in.</p>

  return (
    <>
      <ul className="flex flex-col divide-y divide-border">
        {devices.map((d) => {
          const Icon = ICONS[d.deviceType]
          return (
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="flex min-w-0 gap-3">
                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    {d.label}
                    {d.current && <span className="ml-2 text-xs text-primary">This device</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Last used {formatDateTime(Date.parse(d.lastSeenAt))}
                    {d.lastIp ? ` · IP ${d.lastIp}` : ""} · first seen {formatDateTime(Date.parse(d.firstSeenAt))}
                  </p>
                  {d.status === "blocked" && d.blockReason && <p className="text-xs text-warning">Blocked: {d.blockReason}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={d.status === "blocked" ? { label: "Blocked", tone: "danger" } : { label: d.activeSessions ? "Signed in" : "Known", tone: d.activeSessions ? "success" : "neutral" }} />
                {d.status === "active" && !d.current && (
                  <Button size="sm" variant="destructive" onClick={() => setTarget({ device: d, action: "block" })}>
                    Block
                  </Button>
                )}
                {d.status === "blocked" && allowUnblock && (
                  <Button size="sm" variant="secondary" onClick={() => setTarget({ device: d, action: "unblock" })}>
                    Unblock
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={target?.action === "block" ? `Block ${target.device.label}?` : `Unblock ${target?.device.label ?? "device"}?`}
        description={
          target?.action === "block"
            ? "The device is signed out immediately and cannot sign in to this account again until it is unblocked."
            : "The device will be able to sign in again with the password and authenticator code."
        }
        confirmLabel={target?.action === "block" ? "Block device" : "Unblock"}
        destructive={target?.action === "block"}
        reasonLabel={target?.action === "block" ? "Reason (optional)" : undefined}
        minReason={0}
        onConfirm={async (reason) => {
          if (!target) return false
          try {
            const data = await change.mutateAsync({ ...target, reason })
            toast.add({ title: target.action === "block" ? `Device blocked${data.revokedSessions ? ` · ${data.revokedSessions} session(s) ended` : ""}` : "Device unblocked", type: "success" })
            return true
          } catch (failure) {
            // A step-up request opens the code dialog; other errors are shown here.
            const apiError = apiErrorOf(failure)
            if (apiError.code !== "REAUTHENTICATION_REQUIRED") toast.add({ title: "Device not changed", description: apiError.message, type: "error" })
            return false
          }
        }}
      />
    </>
  )
}
