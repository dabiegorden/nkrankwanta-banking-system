import { useState } from "react"
import { KeyRound, LogOut, Save, Settings2, ShieldCheck, TimerReset, UserRound } from "lucide-react"
import { Link } from "react-router"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { DetailList, type DetailItem } from "@/components/dashboard/DetailList"
import { FormGrid, TextField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { usePortal } from "@/components/dashboard/portal"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { useNow } from "@/hooks/use-now"
import { USER_STATUS } from "@/lib/banking-labels"
import { formatDateTime, formatDuration, initials } from "@/lib/format"
import { ROLE_CONFIG } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

/**
 * The signed-in user's own profile: identity from the staff directory,
 * editable display name and phone, session details and interface
 * preferences. Role, email and username are never self-editable.
 */
export function ProfileView({ extraDetails = [] }: { extraDetails?: DetailItem[] }) {
  const portal = usePortal()
  const data = useBankingData()
  const now = useNow()
  const authUser = useAuthStore((s) => s.user)
  const expiresAt = useAuthStore((s) => s.expiresAt)
  const remember = useAuthStore((s) => s.remember)
  const signOut = useAuthStore((s) => s.signOut)
  const { pending, run } = useBankingAction()
  const record = data.users.find((u) => u.id === authUser?.id)
  const [displayName, setDisplayName] = useState(record?.displayName ?? authUser?.displayName ?? "")
  const [phone, setPhone] = useState(record?.phone ?? "")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [signingOut, setSigningOut] = useState(false)

  if (!authUser || !record) return null
  // A customer's name and contact details are verified identity fields on their customer record.
  const isCustomer = portal.role === "customer"
  const dirty = displayName !== record.displayName || phone !== record.phone
  const myEvents = data.auditEvents.filter((e) => e.actorId === record.id).length
  const { settings } = data

  async function save() {
    const result = await run((s) => s.updateProfile({ displayName, phone }), "Profile updated", { toastError: false })
    if (result.ok) setErrors({})
    else setErrors(result.error.fields ?? { displayName: result.error.message })
  }

  return (
    <>
      <PageHeader title="My Profile" description="Your demo identity, session and profile details." />
      <div className="grid gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <section className="flex flex-col items-center gap-4 self-start rounded-xl border border-border bg-card p-6 text-center">
          <Avatar className="size-24 ring-2 ring-primary/50">
            <AvatarFallback className="bg-gradient-to-br from-primary to-violet text-2xl font-extrabold text-primary-foreground">{initials(record.displayName)}</AvatarFallback>
          </Avatar>
          <div>
            <h2 className="text-xl font-extrabold">{record.displayName}</h2>
            <p className="text-sm text-muted-foreground">@{record.username}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <StatusBadge status={{ label: ROLE_CONFIG[record.role].label, tone: "primary" }} />
            <StatusBadge status={USER_STATUS[record.status]} />
          </div>
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            disabled={signingOut}
            onClick={async () => {
              setSigningOut(true)
              await signOut()
            }}
          >
            {signingOut ? <Spinner aria-hidden="true" /> : <LogOut aria-hidden="true" />} Sign out
          </Button>
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard title="Account" icon={UserRound}>
            <DetailList
              items={[
                { label: "Email (sign-in identifier)", value: record.email },
                { label: "Username", value: `@${record.username}` },
                { label: "Role", value: ROLE_CONFIG[record.role].label },
                ...(isCustomer ? [] : [{ label: "Department", value: record.department }]),
                ...extraDetails,
                { label: isCustomer ? "Portal access status" : "Account status", value: USER_STATUS[record.status].label },
                { label: isCustomer ? "Portal access since" : "Member since", value: formatDateTime(record.createdAt) },
                ...(isCustomer ? [] : [{ label: "Your audited actions", value: myEvents }]),
              ]}
            />
            <p className="mt-3 text-xs text-muted-foreground">Email, username and role are managed through authorized provisioning and cannot be changed here. You cannot assign privileges to yourself.</p>
          </SectionCard>

          {isCustomer ? (
            <SectionCard title="Updating your details" icon={Save}>
              <p className="text-sm text-subtle-foreground">
                Your name, phone number and identity details are verified by the bank and cannot be changed from the portal. To update them, contact your branch or your assigned collector; authorized staff record the change and it is audited.
              </p>
            </SectionCard>
          ) : (
          <SectionCard title="Edit profile" icon={Save}>
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (dirty && !pending) void save()
              }}
            >
              <FormGrid>
                <TextField label="Display name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} error={errors.displayName} />
                <TextField label="Phone (fictional)" required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.phone} />
              </FormGrid>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!dirty || pending}
                  onClick={() => {
                    setDisplayName(record.displayName)
                    setPhone(record.phone)
                    setErrors({})
                  }}
                >
                  Discard
                </Button>
                <Button type="submit" disabled={!dirty || pending}>
                  {pending ? <Spinner aria-hidden="true" /> : <Save aria-hidden="true" />} Save profile
                </Button>
              </div>
            </form>
          </SectionCard>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Session" icon={TimerReset}>
              <DetailList
                className="sm:grid-cols-1"
                items={[
                  { label: "Session type", value: remember ? "Demo session, remembered on this device" : "Demo session, this tab only" },
                  { label: "Expires", value: expiresAt ? `${formatDateTime(expiresAt)} (in ${formatDuration(expiresAt - now)})` : "—" },
                ]}
              />
              <p className="mt-3 text-xs text-muted-foreground">Browser-held demo session; not trusted authorization. The server will manage real sessions.</p>
            </SectionCard>
            <SectionCard title="Interface preferences" icon={Settings2}>
              <DetailList
                className="sm:grid-cols-1"
                items={[
                  { label: "Date format", value: settings.dateFormat },
                  { label: "Table density · rows per page", value: `${settings.tableDensity === "compact" ? "Compact" : "Comfortable"} · ${settings.pageSize}` },
                  { label: "Reduced motion", value: settings.reducedMotion ? "On" : "Follows your device setting" },
                ]}
              />
              {portal.settingsPath ? (
                <Link to={portal.settingsPath} className={cn(buttonVariants({ variant: "secondary" }), "mt-3")}>
                  <ShieldCheck aria-hidden="true" /> Change in System Settings
                </Link>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">These preferences are set for the whole demo by an administrator in System Settings.</p>
              )}
            </SectionCard>
          </div>

          <SectionCard title="Password & security" icon={KeyRound}>
            <DemoNotice title="Password change deferred">
              The demo authentication service supports password recovery only. In-session password change will be provided by the backend. To try recovery, sign out and use “Forgot password” on the sign-in page.
            </DemoNotice>
          </SectionCard>
        </div>
      </div>
    </>
  )
}
