import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { ChevronLeft, ChevronRight, CircleAlert, Download, MailCheck, RotateCw, Save, ScrollText, SlidersHorizontal } from "lucide-react"

import { describeEvent, EVENT_CATEGORIES } from "@/components/admin/security-event-labels"
import { DetailList } from "@/components/dashboard/DetailList"
import { CheckboxField, FormGrid, TextField } from "@/components/dashboard/FormFields"
import { LiveNotificationsPage } from "@/src/pages/LiveNotificationsPage"
import { LiveListStatus, LivePagination } from "@/components/dashboard/LiveListStatus"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { ScrollableTabsList } from "@/components/dashboard/ScrollableTabsList"
import { SectionCard } from "@/components/dashboard/SectionCard"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { DateFilter, SearchFilter, SelectFilter } from "@/components/dashboard/TableFilters"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { useApiAction } from "@/hooks/use-api-action"
import { useLiveList } from "@/hooks/use-live-list"
import { useReauthentication } from "@/hooks/use-reauthentication"
import type { LabelTone, Tone } from "@/lib/banking-labels"
import { formatDateTime } from "@/lib/format"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { isUserRole, ROLE_CONFIG } from "@/lib/roles"
import { notificationsService, type AuditQuery, type DeliveryStatus, type NotificationDelivery, type SystemSettings } from "@/src/services/notifications.service"
import { queryKeys } from "@/src/services/query-keys"

/* ----------------------------------------------------------- deliveries -- */

const DELIVERY_STATUS: Record<DeliveryStatus, LabelTone> = {
  pending: { label: "Queued", tone: "neutral" },
  processing: { label: "Sending", tone: "info" },
  accepted: { label: "Accepted by provider", tone: "success" },
  retry_scheduled: { label: "Retry scheduled", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  unknown: { label: "Outcome unknown", tone: "violet" },
  skipped: { label: "Not sent", tone: "neutral" },
}

const FAILURE: Record<string, string> = {
  rate_limited: "Provider rate limit",
  timeout: "Provider timed out",
  network_error: "Network error",
  connect_failed: "Could not connect",
  provider_error: "Provider error",
  provider_credentials: "Provider credentials rejected",
  rejected: "Rejected by provider",
  idempotency_conflict: "Idempotency conflict",
  attempts_exhausted: "Attempts exhausted",
  no_recipient: "No verified recipient",
  no_verified_phone: "No verified phone number",
  disabled_by_setting: "Disabled in settings",
  sms_disabled: "SMS provider not configured",
  local_duplicate: "Already sent",
  lease_expired: "Interrupted while sending",
}

/** Email/SMS delivery records with safe, audited manual retry. Recipients are masked by the server. */
function DeliveryManagement() {
  const [status, setStatus] = useState("")
  const [channel, setChannel] = useState("")
  const retry = useApiAction([["deliveries"], queryKeys.notifications.all])
  const { handleError } = useReauthentication()
  const list = useLiveList(
    (p) => queryKeys.deliveries({ ...p, status, channel }),
    (p) => notificationsService.deliveries({ page: p.page, pageSize: 25, search: p.search, status: status || undefined, channel: channel || undefined }),
    (d) => d.deliveries,
    `${status}|${channel}`
  )

  async function retryOne(d: NotificationDelivery) {
    const result = await retry.run(() => notificationsService.retryDelivery(d.id))
    if (result.ok) toast.add({ title: "Delivery retried", description: DELIVERY_STATUS[result.data.delivery.status].label, type: "success" })
    else if (!handleError(result.error)) toast.add({ title: "Not retried", description: result.error.message, type: "error" })
  }

  const counts = list.state.kind === "ready" ? list.state.counts : {}
  return (
    <section aria-label="Email and SMS delivery" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <p className="text-sm text-subtle-foreground">
        &ldquo;Accepted&rdquo; means the provider accepted the message, not that it reached the recipient. An SMS whose outcome is unknown is never resent automatically, to avoid duplicate
        messages. Retrying never changes financial records.
      </p>
      <div className="flex flex-wrap gap-2 text-xs">
        {(Object.keys(DELIVERY_STATUS) as DeliveryStatus[]).map((s) => (
          <StatusBadge key={s} status={{ ...DELIVERY_STATUS[s], label: `${DELIVERY_STATUS[s].label}: ${counts[s] ?? 0}` }} />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <SearchFilter label="Search" value={list.search} onChange={list.setSearch} placeholder="Event or template" />
        <SelectFilter label="Status" value={status} onChange={setStatus} options={(Object.keys(DELIVERY_STATUS) as DeliveryStatus[]).map((s) => ({ value: s, label: DELIVERY_STATUS[s].label }))} allLabel="All statuses" />
        <SelectFilter
          label="Channel"
          value={channel}
          onChange={setChannel}
          options={[
            { value: "email", label: "Email" },
            { value: "sms", label: "SMS" },
          ]}
          allLabel="All channels"
        />
      </div>
      <LiveListStatus state={list.state} noun="deliveries" icon={MailCheck} emptyDescription="No delivery records match these filters." onRetry={list.reload} />
      {list.state.kind === "ready" && list.state.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Attempts</TableHead>
                  <TableHead className="hidden lg:table-cell">Next attempt</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.state.items.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(Date.parse(d.createdAt))}</TableCell>
                    <TableCell>
                      <span className="flex flex-col leading-tight">
                        <span>
                          {d.channel === "sms" ? "SMS" : "Email"} · {d.template}
                        </span>
                        <span className="text-xs text-muted-foreground">{d.recipientType}</span>
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{d.recipientRef ?? "—"}</TableCell>
                    <TableCell>
                      <span className="flex flex-col gap-1">
                        <StatusBadge status={DELIVERY_STATUS[d.status]} />
                        {d.failureCategory && <span className="text-xs text-muted-foreground">{FAILURE[d.failureCategory] ?? d.failureCategory}</span>}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {d.attempts}/{d.maxAttempts}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums lg:table-cell">{d.status === "retry_scheduled" && d.nextAttemptAt ? formatDateTime(Date.parse(d.nextAttemptAt)) : "—"}</TableCell>
                    <TableCell className="text-right">
                      {d.retryable && (
                        <Button size="sm" variant="secondary" onClick={() => void retryOne(d)} disabled={retry.isPending}>
                          <RotateCw aria-hidden="true" />
                          Retry
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LivePagination total={list.state.total} page={list.page} pageSize={25} noun="deliveries" onPage={list.setPage} />
        </>
      )}
    </section>
  )
}

/** Administrator notifications: personal inbox plus email/SMS delivery management. */
export function LiveAdminNotificationsPage() {
  return (
    <Tabs defaultValue="inbox" className="flex flex-col gap-4">
      <ScrollableTabsList>
        <TabsTrigger value="inbox">My notifications</TabsTrigger>
        <TabsTrigger value="delivery">Email &amp; SMS delivery</TabsTrigger>
      </ScrollableTabsList>
      <TabsContent value="inbox" className="flex flex-col gap-5">
        <LiveNotificationsPage />
      </TabsContent>
      <TabsContent value="delivery" className="flex flex-col gap-5">
        <DeliveryManagement />
      </TabsContent>
    </Tabs>
  )
}

/* ------------------------------------------------------------ audit log -- */

/** Audited records the Administrator can open (?view=<id>); other entity types stay plain text. */
const AUDIT_RECORD_ROUTE: Partial<Record<string, string>> = {
  customer: "/admin/customers",
  bank_transaction: "/admin/transactions",
  loan: "/admin/loans",
  field_assignment: "/admin/assignments",
  reconciliation_batch: "/admin/reconciliation",
  operational_exception: "/admin/exceptions",
}

const RESULT_TONES: Record<string, Tone> = { success: "success", accepted: "info", failure: "danger", denied: "warning", skipped: "neutral" }
const AUDIT_PAGE = 25

const summarize = (metadata: Record<string, unknown>) =>
  Object.entries(metadata)
    .map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
    .join(" · ")

function AuditLog({ category }: { category: "banking" | "authentication" }) {
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [role, setRole] = useState("")
  const [result, setResult] = useState("")
  const [action, setAction] = useState("")
  const [reference, setReference] = useState("")
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)
  const filters = { category, from: from || undefined, to: to || undefined, role: role || undefined, result: result || undefined, action: action.trim().toLowerCase() || undefined, reference: reference.trim().length >= 2 ? reference.trim() : undefined }
  const params: AuditQuery = { ...filters, page, pageSize: AUDIT_PAGE }
  const query = useQuery({
    queryKey: queryKeys.auditEvents(params),
    queryFn: () => unwrap(notificationsService.auditEvents(params)),
    placeholderData: keepPreviousData,
    staleTime: 0,
  })
  const set = (setter: (v: string) => void) => (v: string) => {
    setter(v)
    setPage(1)
  }

  async function exportCsv() {
    setExporting(true)
    const outcome = await notificationsService.exportAudit(filters)
    setExporting(false)
    toast.add(outcome.ok ? { title: "Audit log exported", description: outcome.data.fileName, type: "success" } : { title: "Export not completed", description: outcome.error.message, type: "error" })
  }

  const events = query.data?.events ?? []
  return (
    <section aria-label={`${category} audit events`} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <DateFilter label="From" value={from} onChange={set(setFrom)} />
        <DateFilter label="To" value={to} onChange={set(setTo)} />
        <SelectFilter label="Actor role" value={role} onChange={set(setRole)} options={Object.entries(ROLE_CONFIG).map(([value, c]) => ({ value, label: c.label }))} allLabel="All roles" />
        <SelectFilter label="Result" value={result} onChange={set(setResult)} options={["success", "denied", "failure", "accepted", "skipped"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} allLabel="All results" />
        {category === "banking" ? (
          <SearchFilter label="Action starts with" value={action} onChange={set(setAction)} placeholder="e.g. transaction." />
        ) : (
          <SelectFilter label="Event type" value={action} onChange={set(setAction)} options={EVENT_CATEGORIES} allLabel="All events" />
        )}
        <SearchFilter label={category === "banking" ? "Record ID or reference" : "User ID"} value={reference} onChange={set(setReference)} placeholder="Exact value" />
      </div>
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => void exportCsv()} disabled={exporting}>
          <Download aria-hidden="true" />
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      </div>
      {query.isPending && (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Loading audit events…</span>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      )}
      {query.isError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Audit events could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
          <AlertAction>
            <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      )}
      {query.data && events.length === 0 && (
        <Empty className="py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No matching events</EmptyTitle>
            <EmptyDescription>Try a wider date range or different filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {events.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead className="hidden md:table-cell">Record</TableHead>
                  <TableHead className="hidden lg:table-cell">Details</TableHead>
                  <TableHead className="hidden xl:table-cell">Correlation ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.map((e) => {
                  const details = summarize(e.metadata)
                  return (
                    <TableRow key={`${e.category}-${e.id}`}>
                      <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(Date.parse(e.occurredAt))}</TableCell>
                      <TableCell className={category === "banking" ? "font-mono text-xs" : undefined}>{category === "banking" ? e.action : describeEvent(e.action)}</TableCell>
                      <TableCell>
                        <StatusBadge status={{ label: e.result, tone: RESULT_TONES[e.result] ?? "neutral" }} />
                      </TableCell>
                      <TableCell>
                        {e.actorName ? (
                          <span className="flex flex-col leading-tight">
                            <span>{e.actorName}</span>
                            <span className="text-xs text-muted-foreground">{isUserRole(e.actorRole) ? ROLE_CONFIG[e.actorRole].label : ""}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{e.actorId ? "Unknown user" : "Anonymous"}</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-xs md:table-cell">
                        <span className="flex flex-col leading-tight">
                          <span>{e.entityType}</span>
                          {e.entityId && AUDIT_RECORD_ROUTE[e.entityType] ? (
                            <Link to={`${AUDIT_RECORD_ROUTE[e.entityType]}?view=${encodeURIComponent(e.entityId)}`} className="max-w-40 truncate font-mono text-primary underline-offset-4 hover:underline" title={e.entityId}>
                              {e.entityId}
                            </Link>
                          ) : (
                            <span className="max-w-40 truncate font-mono text-muted-foreground" title={e.entityId ?? undefined}>
                              {e.entityId ?? "—"}
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="hidden max-w-80 truncate text-xs text-muted-foreground lg:table-cell" title={details}>
                        {details || "—"}
                      </TableCell>
                      <TableCell className="hidden max-w-40 truncate font-mono text-xs text-muted-foreground xl:table-cell">{e.correlationId ?? "—"}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          <nav aria-label="Pagination" className="flex items-center justify-end gap-2">
            <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft aria-hidden="true" />
              Newer
            </Button>
            <Button size="sm" variant="secondary" disabled={!query.data?.hasMore} onClick={() => setPage(page + 1)}>
              Older
              <ChevronRight aria-hidden="true" />
            </Button>
          </nav>
        </>
      )}
    </section>
  )
}

/** Unified read-only audit viewer over the append-only banking and authentication logs. */
export function LiveAuditLogsPage() {
  return (
    <>
      <PageHeader
        title="Audit Logs"
        description="Append-only records of banking actions and authentication events, newest first. Entries cannot be edited or deleted; sensitive values are never shown. Exports are themselves audited."
      />
      <Tabs defaultValue="banking" className="flex flex-col gap-4">
        <ScrollableTabsList>
          <TabsTrigger value="banking">Banking</TabsTrigger>
          <TabsTrigger value="authentication">Authentication</TabsTrigger>
        </ScrollableTabsList>
        <TabsContent value="banking">
          <AuditLog category="banking" />
        </TabsContent>
        <TabsContent value="authentication">
          <AuditLog category="authentication" />
        </TabsContent>
      </Tabs>
    </>
  )
}

/* -------------------------------------------------------------- settings -- */

const onOff = (on: boolean): LabelTone => (on ? { label: "Enabled", tone: "success" } : { label: "Disabled", tone: "neutral" })

function SettingsForm({ initial, onSaved }: { initial: SystemSettings; onSaved: () => void }) {
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const save = useApiAction([queryKeys.settings, queryKeys.reports.all])
  const { handleError } = useReauthentication()
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const update = <G extends keyof SystemSettings>(group: G, patch: Partial<SystemSettings[G]>) => setForm((f) => ({ ...f, [group]: { ...f[group], ...patch } }))
  const num = (value: string) => (value === "" ? 0 : Number(value))

  async function submit() {
    const result = await save.run(() => notificationsService.updateSettings(form))
    if (result.ok) {
      setErrors({})
      toast.add({ title: "Settings saved", type: "success" })
      onSaved()
    } else if (!handleError(result.error)) {
      setErrors(result.error.fields ?? {})
      toast.add({ title: "Settings not saved", description: result.error.message, type: "error" })
    }
  }

  const err = (group: string, key: string) => errors[`${group}.${key}`] ?? errors[group]
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <SectionCard title="Reports" icon={SlidersHorizontal}>
        <FormGrid>
          <TextField
            label="Default report period (days)"
            type="number"
            min={1}
            max={366}
            value={String(form.reports.defaultPeriodDays)}
            onChange={(e) => update("reports", { defaultPeriodDays: num(e.target.value) })}
            error={err("reports", "defaultPeriodDays")}
            description="Used when a report is run without dates. 1–366."
          />
        </FormGrid>
      </SectionCard>
      <SectionCard title="Banking notification delivery" icon={MailCheck}>
        <div className="flex flex-col gap-3">
          <CheckboxField label="Send banking emails" description="In-app notifications are always recorded." checked={form.delivery.bankingEmail} onCheckedChange={(v) => update("delivery", { bankingEmail: v })} />
          <CheckboxField label="Send banking SMS" description="Only to verified phone numbers, and only when an SMS provider is configured." checked={form.delivery.bankingSms} onCheckedChange={(v) => update("delivery", { bankingSms: v })} />
        </div>
      </SectionCard>
      <SectionCard title="Scheduled reminders" icon={ScrollText}>
        <div className="flex flex-col gap-3">
          <CheckboxField label="Upcoming instalment reminders to customers" checked={form.reminders.upcomingInstallment} onCheckedChange={(v) => update("reminders", { upcomingInstallment: v })} />
          <FormGrid>
            <TextField
              label="Days before the due date"
              type="number"
              min={1}
              max={14}
              value={String(form.reminders.upcomingDaysAhead)}
              onChange={(e) => update("reminders", { upcomingDaysAhead: num(e.target.value) })}
              error={err("reminders", "upcomingDaysAhead")}
            />
          </FormGrid>
          <CheckboxField label="Overdue instalment notices to customers (once per instalment)" checked={form.reminders.overdueInstallment} onCheckedChange={(v) => update("reminders", { overdueInstallment: v })} />
          <CheckboxField label="Cash declaration reminders to Collectors" checked={form.reminders.cashDeclaration} onCheckedChange={(v) => update("reminders", { cashDeclaration: v })} />
          <FormGrid>
            <TextField
              label="Look-back for undeclared days"
              type="number"
              min={1}
              max={14}
              value={String(form.reminders.cashDeclarationLookbackDays)}
              onChange={(e) => update("reminders", { cashDeclarationLookbackDays: num(e.target.value) })}
              error={err("reminders", "cashDeclarationLookbackDays")}
            />
          </FormGrid>
          <CheckboxField label="Daily pending-review summary to Bank Officers" checked={form.reminders.pendingReviews} onCheckedChange={(v) => update("reminders", { pendingReviews: v })} />
        </div>
      </SectionCard>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" disabled={!dirty || save.isPending} onClick={() => setForm(initial)}>
          Discard changes
        </Button>
        <Button type="submit" disabled={!dirty || save.isPending}>
          <Save aria-hidden="true" />
          {save.isPending ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </form>
  )
}

/** Only settings the server enforces. Security policy (2FA, sessions, passwords) is fixed in server configuration. */
export function LiveSettingsPage() {
  const query = useQuery({ queryKey: queryKeys.settings, queryFn: () => unwrap(notificationsService.settings()), staleTime: 0 })
  const env = query.data?.environment
  return (
    <>
      <PageHeader title="Settings" description="Operational settings enforced by the server. Changes require a recent sign-in and are audited. Security policies are fixed in server configuration and cannot be changed here." />
      {query.isPending && <Skeleton className="h-64 w-full" />}
      {query.isError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Settings could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {env && (
        <SectionCard title="Server status (read-only)" icon={SlidersHorizontal}>
          <DetailList
            items={[
              { label: "SMS provider", value: <StatusBadge status={onOff(env.smsProviderEnabled)} /> },
              { label: "Delivery retry worker", value: <StatusBadge status={onOff(env.deliveryWorkerEnabled)} /> },
              { label: "Reminder scheduler", value: <StatusBadge status={onOff(env.remindersWorkerEnabled)} /> },
              { label: "Maximum automatic delivery attempts", value: env.maxDeliveryAttempts },
              { label: "Reporting time zone", value: env.timeZone },
            ]}
          />
        </SectionCard>
      )}
      {query.data && <SettingsForm key={JSON.stringify(query.data.settings)} initial={query.data.settings} onSaved={() => void query.refetch()} />}
    </>
  )
}

