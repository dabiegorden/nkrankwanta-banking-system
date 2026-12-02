import { apiRequest } from "@/src/services/api-client"

/** Sign-in devices recognised by the server (one per browser, via an HttpOnly cookie). */
export interface SignInDevice {
  id: string
  label: string
  deviceType: "desktop" | "mobile" | "tablet" | "unknown"
  os: string | null
  browser: string | null
  firstIp: string | null
  lastIp: string | null
  status: "active" | "blocked"
  blockedAt: string | null
  blockReason: string | null
  firstSeenAt: string
  lastSeenAt: string
  activeSessions: number
  current: boolean
}

type DeviceList = { devices: SignInDevice[] }
type DeviceAction = "block" | "unblock"

export const securityService = {
  /** Confirms the current authenticator code for sensitive actions (no sign-out needed). */
  stepUp: (code: string) => apiRequest<{ verifiedAt: string }>("/me/step-up", { method: "POST", body: { code } }),

  myDevices: () => apiRequest<DeviceList>("/me/devices"),
  setMyDevice: (deviceId: string, action: DeviceAction) =>
    apiRequest<DeviceList & { revokedSessions: number }>(`/me/devices/${encodeURIComponent(deviceId)}/${action}`, { method: "POST", body: {} }),

  userDevices: (userId: string) => apiRequest<DeviceList>(`/admin/users/${encodeURIComponent(userId)}/devices`),
  setUserDevice: (userId: string, deviceId: string, action: DeviceAction, reason?: string) =>
    apiRequest<DeviceList & { revokedSessions: number }>(
      `/admin/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}/${action}`,
      { method: "POST", body: reason ? { reason } : {} }
    ),
}
