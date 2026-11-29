import { useId, useState } from "react"
import { Database, FlaskConical, HardDrive, RotateCcw, Save, ServerOff, ShieldOff, SlidersHorizontal, Settings2 } from "lucide-react"

import { DemoNotice } from "@/components/auth/DemoNotice"
import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"
import { DetailList } from "@/components/dashboard/DetailList"
import { FormGrid, SelectField, TextField } from "@/components/dashboard/FormFields"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { useBankingAction } from "@/hooks/use-banking-action"
import { NOTIFICATION_CATEGORY } from "@/lib/banking-labels"
import { CURRENCY, formatDateTime, LOCALE, TIME_ZONE } from "@/lib/format"
import { bankingService } from "@/src/services/banking.service"
import { useBankingData, useBankingStore } from "@/src/stores/bankingStore"
import type { NotificationCategory, SystemSettings } from "@/src/types/banking.types"

export function SettingsPage() {
  const data = useBankingData()
  const resetDemoData = useBankingStore((s) => s.resetDemoData)
  const { pending, run } = useBankingAction()
  const [form, setForm] = useState<SystemSettings>(data.settings)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [resetOpen, setResetOpen] = useState(false)
  const dirty = JSON.stringify(form) !== JSON.stringify(data.settings)
  const set = <K extends keyof SystemSettings>(key: K, value: SystemSettings[K]) => setForm((f) => ({ ...f, [key]: value }))

  async function save() {
    const result = await run((s) => s.updateSettings(form), "Settings saved", { toastError: false })
    if (result.ok) {
      setErrors({})
      setForm(result.data)
    } else {
      setErrors(result.error.fields ?? {})
      toast.add({ title: "Settings not saved", description: result.error.message, type: "error" })
    }
  }

  const storage = bankingService.getStorageMode()
  const counts: [string, number][] = [
    ["Users", data.users.length],
    ["Customers", data.customers.length],
    ["Accounts", data.accounts.length],
    ["Loans", data.loans.length],
    ["Field assignments", data.assignments.length],
    ["Transactions", data.transactions.length],
    ["Receipts", data.receipts.length],
    ["Audit events", data.auditEvents.length],
  ]

  const saveBar = (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
      {dirty && <span className="mr-auto text-sm text-warning">Unsaved changes</span>}
      <Button variant="secondary" disabled={!dirty || pending} onClick={() => setForm(data.settings)}>
        Discard
      </Button>
      <Button disabled={!dirty || pending} onClick={() => void save()}>
        {pending ? <Spinner aria-hidden="true" /> : <Save aria-hidden="true" />} Save settings
      </Button>
    </div>
  )

  return (
    <>
      <PageHeader title="System Settings" description="Local display and preference settings for this demo, plus the honest status of the demo environment." />
      <Tabs defaultValue="general">
        <ScrollableTabsList>
          <TabsTrigger value="general">
            <Settings2 aria-hidden="true" /> General
          </TabsTrigger>
          <TabsTrigger value="preferences">
            <SlidersHorizontal aria-hidden="true" /> Preferences
          </TabsTrigger>
          <TabsTrigger value="demo">
            <FlaskConical aria-hidden="true" /> Demo environment
          </TabsTrigger>
        </ScrollableTabsList>

        <TabsContent value="general" className="mt-4">
          <SectionCard title="General" description="Names and formats used across the portal">
            <div className="flex flex-col gap-4">
              <FormGrid>
                <TextField label="Application name" required value={form.applicationName} maxLength={80} onChange={(e) => set("applicationName", e.target.value)} error={errors.applicationName} />
                <TextField label="Institution display name" required value={form.institutionDisplayName} maxLength={80} onChange={(e) => set("institutionDisplayName", e.target.value)} error={errors.institutionDisplayName} description="Shown on reports." />
                <SelectField
                  label="Date format"
                  value={form.dateFormat}
                  onChange={(e) => set("dateFormat", e.target.value as SystemSettings["dateFormat"])}
                  options={[
                    { value: "dd MMM yyyy", label: "28 Nov 2026" },
                    { value: "dd/MM/yyyy", label: "28/11/2026" },
                    { value: "yyyy-MM-dd", label: "2026-11-28" },
                  ]}
                />
                <SelectField
                  label="Default report period"
                  value={String(form.reportPeriodDays)}
                  onChange={(e) => set("reportPeriodDays", Number(e.target.value) as SystemSettings["reportPeriodDays"])}
                  options={[7, 30, 90, 180].map((d) => ({ value: String(d), label: `Last ${d} days` }))}
                  error={errors.reportPeriodDays}
                  description="Used by the dashboard and report builder."
                />
                <TextField label="Currency" value={`${CURRENCY} (Ghana cedi)`} disabled description="Fixed for this system." />
                <TextField label="Locale" value={LOCALE} disabled />
                <TextField label="Time zone" value={TIME_ZONE} disabled />
              </FormGrid>
              {saveBar}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="preferences" className="mt-4">
          <SectionCard title="Preferences" description="Applied immediately after saving">
            <div className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-semibold">In-app notification categories</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(Object.keys(NOTIFICATION_CATEGORY) as NotificationCategory[]).map((category) => (
                    <SwitchRow
                      key={category}
                      label={NOTIFICATION_CATEGORY[category]}
                      checked={form.notificationCategories[category]}
                      onChange={(checked) => set("notificationCategories", { ...form.notificationCategories, [category]: checked })}
                    />
                  ))}
                </div>
              </fieldset>
              <FormGrid>
                <SelectField label="Table density" value={form.tableDensity} onChange={(e) => set("tableDensity", e.target.value as SystemSettings["tableDensity"])} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
                <SelectField label="Rows per page" value={String(form.pageSize)} onChange={(e) => set("pageSize", Number(e.target.value) as SystemSettings["pageSize"])} options={["10", "20", "50"].map((v) => ({ value: v, label: v }))} error={errors.pageSize} />
              </FormGrid>
              <div className="grid gap-3 sm:grid-cols-2">
                <SwitchRow label="Start with the sidebar collapsed" description="Applies the next time the portal opens." checked={form.sidebarCollapsed} onChange={(v) => set("sidebarCollapsed", v)} />
                <SwitchRow label="Reduce animation" description="Also follows your device's reduced-motion setting." checked={form.reducedMotion} onChange={(v) => set("reducedMotion", v)} />
              </div>
              {saveBar}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="demo" className="mt-4 flex flex-col gap-6">
          <SectionCard title="Environment status" icon={FlaskConical}>
            <ul className="grid gap-3 sm:grid-cols-2">
              <StatusTile icon={FlaskConical} label="Demo mode" status={{ label: "Active", tone: "info" }} detail="Fictional records and demo sign-in only." />
              <StatusTile icon={HardDrive} label="Local persistence" status={storage === "browser" ? { label: "Browser storage", tone: "success" } : { label: "Memory only", tone: "warning" }} detail={storage === "browser" ? "Survives sign-out and role changes in this browser." : "Browser storage is unavailable; changes are lost on reload."} />
              <StatusTile icon={ServerOff} label="Backend API" status={{ label: "Not connected", tone: "neutral" }} detail="Express API arrives in the backend phase." />
              <StatusTile icon={Database} label="Database" status={{ label: "Not connected", tone: "neutral" }} detail="PostgreSQL (Neon) arrives in the backend phase." />
              <StatusTile icon={ShieldOff} label="Backups & encryption at rest" status={{ label: "Unavailable", tone: "neutral" }} detail="Requires the backend; nothing is backed up today." />
            </ul>
          </SectionCard>
          <SectionCard title="Seed data" icon={Database}>
            <DetailList
              items={[
                { label: "Seed number", value: data.meta.seed },
                { label: "Generated", value: formatDateTime(data.meta.generatedAt) },
                { label: "Schema version", value: data.meta.schemaVersion },
                { label: "Dates", value: "Relative to the generation day" },
                ...counts.map(([label, value]) => ({ label, value })),
              ]}
            />
          </SectionCard>
          <SectionCard title="Reset demo data" icon={RotateCcw}>
            <p className="text-sm leading-relaxed text-subtle-foreground">
              Replaces every demo record in this browser with the original seed, regenerated relative to today. All changes made during review — users, customers, assignments, notes, audit events and settings — are discarded. Sign-in credentials are not affected.
            </p>
            <Button variant="destructive" className="mt-4" onClick={() => setResetOpen(true)}>
              <RotateCcw aria-hidden="true" /> Reset demo data
            </Button>
          </SectionCard>
          <DemoNotice title="No fake infrastructure claims">This page reports only what exists in the frontend prototype. Server health, backups and encryption are not simulated.</DemoNotice>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title="Reset all demo data?"
        description="This cannot be undone. Type RESET to confirm."
        confirmLabel="Reset demo data"
        destructive
        reasonLabel="Confirmation"
        reasonDescription="Type RESET in capital letters."
        minReason={5}
        onConfirm={async (value) => {
          if (value !== "RESET") {
            toast.add({ title: "Reset not confirmed", description: "Type RESET exactly to confirm.", type: "error" })
            return false
          }
          const result = await resetDemoData()
          if (result.ok) {
            setForm(result.data.settings)
            toast.add({ title: "Demo data reset", description: "The original seed was restored.", type: "success" })
          } else toast.add({ title: "Reset failed", description: result.error.message, type: "error" })
          return result.ok
        }}
      />
    </>
  )
}

function SwitchRow({ label, description, checked, onChange }: { label: string; description?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface px-3.5 py-3">
      <label htmlFor={id} className="flex min-w-0 cursor-pointer flex-col">
        <span className="text-sm font-medium">{label}</span>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={(value) => onChange(value)} className="mt-0.5" />
    </div>
  )
}

function StatusTile({ icon: Icon, label, status, detail }: { icon: typeof Database; label: string; status: { label: string; tone: "success" | "warning" | "neutral" | "info" }; detail: string }) {
  return (
    <li className="flex gap-3 rounded-lg border border-border bg-surface p-3.5">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">{label}</span>
          <StatusBadge status={status} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      </div>
    </li>
  )
}
