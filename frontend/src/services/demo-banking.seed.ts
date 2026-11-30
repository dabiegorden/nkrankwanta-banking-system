/**
 * FICTIONAL DEMONSTRATION DATASET — NOT REAL BANKING DATA.
 *
 * Generates one internally consistent dataset shared by every portal. The
 * generator is deterministic: the same seed and anchor day always produce the
 * same records, and every date is relative to the anchor day so dashboard
 * filters stay meaningful. All names are fictional, all emails use the
 * reserved example.com domain, all phone numbers use a fictional range and
 * every identifier carries a DEMO prefix.
 */
import {
  addMonths,
  affectsBalance,
  buildRepaymentSchedule,
  DAY_MS,
  isReceiptEligible,
  monthlyInstalment,
  signedAmount,
  startOfDay,
} from "@/lib/banking-rules"
import { SERVICE_AREAS } from "@/lib/banking-labels"
import { formatDate, formatGhs } from "@/lib/format"
import type { UserRole } from "@/src/types/auth.types"
import type {
  AccountType,
  ApprovalRecord,
  AppNotification,
  AuditEvent,
  BankAccount,
  BankingDataset,
  CollectorProfile,
  Customer,
  CustomerStatus,
  EntityType,
  ExceptionCase,
  FieldAssignment,
  FieldVisit,
  Loan,
  LoanStatus,
  OfficerProfile,
  Receipt,
  ReconciliationBatch,
  StaffUser,
  SystemSettings,
  Transaction,
} from "@/src/types/banking.types"

export const DEMO_DATA_SEED = 20261127
export const DATASET_SCHEMA_VERSION = 3

export const DEFAULT_SETTINGS: SystemSettings = {
  applicationName: "Nkrankwanta Community Bank Management System",
  institutionDisplayName: "Nkrankwanta Community Bank (Demo)",
  dateFormat: "dd MMM yyyy",
  reportPeriodDays: 30,
  notificationCategories: {
    transaction: true,
    loan: true,
    customer: true,
    assignment: true,
    reconciliation: true,
    exception: true,
    system: true,
  },
  sidebarCollapsed: false,
  tableDensity: "comfortable",
  pageSize: 10,
  reducedMotion: false,
}

/** The four authenticated demo identities (see demo-auth.service.ts). */
export const DEMO_IDENTITY = {
  administrator: "demo-usr-admin",
  officer: "demo-usr-officer",
  collector: "demo-usr-collector",
  customer: "demo-usr-customer",
} as const


const MALE = ["Kwame", "Kofi", "Kwabena", "Kwaku", "Yaw", "Kwasi", "Kojo", "Kwadwo", "Fiifi", "Ebo", "Nana", "Kobina"]
const FEMALE = ["Ama", "Akosua", "Abena", "Akua", "Yaa", "Afua", "Adwoa", "Efua", "Esi", "Adjoa", "Araba", "Ekua", "Maame", "Afia"]
const SURNAMES = [
  "Mensah", "Owusu", "Asare", "Boateng", "Appiah", "Osei", "Agyeman", "Danso", "Amoah", "Ofori",
  "Darko", "Frimpong", "Antwi", "Gyamfi", "Adjei", "Sarpong", "Bonsu", "Kyei", "Ansah", "Acheampong",
  "Opoku", "Nkansah", "Baffour", "Asante", "Takyi", "Yeboah", "Tetteh", "Addo", "Badu", "Amponsah",
]
const OCCUPATIONS = [
  "Market trader", "Cocoa farmer", "Seamstress", "Carpenter", "Food vendor", "Teacher",
  "Hairdresser", "Driver", "Provision shop owner", "Mechanic", "Tailor", "Poultry farmer",
]
const LOAN_PURPOSES = [
  "Market stock purchase", "Farm inputs", "Sewing equipment", "Shop renovation",
  "School fees", "Poultry expansion", "Tools and equipment", "Transport working capital",
]

/* ------------------------------------------------------------ randomness -- */

function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rng = ReturnType<typeof mulberry32>

const int = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1))
const pick = <T,>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)]
const chance = (rng: Rng, p: number) => rng() < p
const cedis = (value: number) => value * 100
const pad = (n: number, width: number) => String(n).padStart(width, "0")

/* --------------------------------------------------------------- builder -- */

export function generateDemoDataset(now: number = Date.now(), seed: number = DEMO_DATA_SEED): BankingDataset {
  const rng = mulberry32(seed)
  const today = startOfDay(now)
  /** A business-hours timestamp `daysAgo` days before the anchor day, never in the future. */
  const at = (daysAgo: number, minuteOfDay = int(rng, 7 * 60 + 30, 17 * 60 + 30)) => {
    const value = today - daysAgo * DAY_MS + minuteOfDay * 60_000
    return value > now ? now - int(rng, 4, 70) * 60_000 : value
  }
  /** Derived event times (offsets from earlier events) must never fall after the anchor time. */
  const past = (timestamp: number) => Math.min(timestamp, now - 5 * 60_000)
  let correlation = 0
  const corr = () => `corr-${pad(++correlation, 6)}`

  /* -------------------------------------------------------------- users -- */
  const users: StaffUser[] = []
  const usedUsernames = new Set<string>()
  const addUser = (
    id: string,
    displayName: string,
    role: UserRole,
    department: string,
    options: { username?: string; email?: string; status?: StaffUser["status"]; createdDaysAgo?: number } = {}
  ) => {
    const base = displayName.toLowerCase().replace(/[^a-z ]/g, "").split(" ").join(".")
    let username = options.username ?? base
    for (let n = 2; usedUsernames.has(username); n += 1) username = `${base}${n}`
    usedUsernames.add(username)
    const created = at(options.createdDaysAgo ?? int(rng, 200, 420))
    const user: StaffUser = {
      id,
      displayName,
      username,
      email: options.email ?? `${username}@example.com`,
      phone: `+233 20 000 ${pad(users.length + 1, 4)}`,
      role,
      department,
      status: options.status ?? "active",
      createdAt: created,
      lastActiveAt: options.status === "archived" ? null : at(int(rng, 0, 6)),
    }
    users.push(user)
    return user
  }

  addUser(DEMO_IDENTITY.administrator, "Demo Administrator", "administrator", "Administration", {
    username: "admin",
    email: "admin@example.com",
    createdDaysAgo: 420,
  })
  addUser("demo-usr-002", "Efua Ansah", "administrator", "IT & Systems Administration", { createdDaysAgo: 380 })

  const officers: OfficerProfile[] = []
  const officerSeeds: [string, string, string, string?][] = [
    [DEMO_IDENTITY.officer, "Kwame Asare", "Banking Operations", "officer"],
    ["demo-usr-004", "Abena Frimpong", "Credit & Loans"],
    ["demo-usr-005", "Yaw Boateng", "Banking Operations"],
    ["demo-usr-006", "Akua Danso", "Reconciliation & Control"],
    ["demo-usr-007", "Kojo Ofori", "Customer Service"],
  ]
  officerSeeds.forEach(([id, name, dept, username], index) => {
    const user = addUser(id, name, "bank_officer", dept, {
      username,
      email: username ? "officer@example.com" : undefined,
      createdDaysAgo: 400 - index * 30,
    })
    officers.push({
      id: `DEMO-OFF-${pad(index + 1, 3)}`,
      userId: user.id,
      branch: index % 2 === 0 ? "Nkrankwanta Main Branch (Demo)" : "Market Agency (Demo)",
      joinedAt: user.createdAt,
    })
  })

  const collectors: CollectorProfile[] = []
  const collectorNames = [
    "Kofi Mensah", "Kwabena Osei", "Akosua Appiah", "Yaw Agyeman", "Afua Amoah", "Kwasi Darko",
    "Adwoa Antwi", "Fiifi Gyamfi", "Esi Sarpong", "Kwaku Bonsu", "Ebo Kyei", "Yaa Acheampong",
  ]
  collectorNames.forEach((name, index) => {
    const isDemo = index === 0
    const user = addUser(isDemo ? DEMO_IDENTITY.collector : `demo-usr-${pad(8 + index, 3)}`, name, "collector", "Field Operations", {
      username: isDemo ? "collector" : undefined,
      email: isDemo ? "collector@example.com" : undefined,
      status: index === 10 ? "suspended" : "active",
      createdDaysAgo: index === 11 ? 45 : 390 - index * 12,
    })
    collectors.push({
      id: `DEMO-COL-${pad(index + 1, 3)}`,
      userId: user.id,
      area: SERVICE_AREAS[index % SERVICE_AREAS.length],
      joinedAt: user.createdAt,
    })
  })
  const activeCollectors = collectors.filter((c) => users.find((u) => u.id === c.userId)?.status === "active")
  const activeOfficerUserIds = officers.map((o) => o.userId)
  const collectorForArea = (area: string, salt: number) => {
    const matches = activeCollectors.filter((c) => c.area === area)
    return matches.length ? matches[salt % matches.length] : activeCollectors[salt % activeCollectors.length]
  }
  const collectorUser = (collectorId: string) => collectors.find((c) => c.id === collectorId)!.userId

  /* ---------------------------------------------------------- customers -- */
  const customers: Customer[] = []
  for (let i = 1; i <= 120; i += 1) {
    const isDemo = i === 1
    const female = isDemo || chance(rng, 0.55)
    const first = isDemo ? "Ama" : pick(rng, female ? FEMALE : MALE)
    const last = isDemo ? "Owusu" : pick(rng, SURNAMES)
    const area = isDemo ? SERVICE_AREAS[0] : SERVICE_AREAS[i % SERVICE_AREAS.length]
    const collector = isDemo ? collectors[0] : collectorForArea(area, i)
    const registeredDaysAgo = i > 108 ? int(rng, 1, 28) : int(rng, 40, 400)
    const status: CustomerStatus = i % 31 === 0 ? "suspended" : i % 14 === 0 || i > 116 ? "pending_kyc" : "active"
    const kycComplete = status !== "pending_kyc"
    customers.push({
      id: `DEMO-CUS-${pad(i, 3)}`,
      fullName: `${first} ${last}`,
      phone: `+233 24 000 ${pad(i, 4)}`,
      email: isDemo ? "customer@example.com" : chance(rng, 0.5) ? `${first}.${last}${i}@example.com`.toLowerCase() : null,
      area,
      address: `House ${int(rng, 2, 180)}, ${area} (fictional)`,
      occupation: pick(rng, OCCUPATIONS),
      assignedCollectorId: collector.id,
      userId: null,
      kyc: {
        idDocumentRecorded: kycComplete || chance(rng, 0.4),
        addressConfirmed: kycComplete || chance(rng, 0.5),
        photoOnFile: kycComplete,
        nextOfKinRecorded: kycComplete || chance(rng, 0.3),
      },
      idDocumentReference: kycComplete ? `DEMO-ID-${pad(i * 7919, 6)}` : null,
      status,
      registeredAt: at(registeredDaysAgo),
      registeredBy: chance(rng, 0.7) ? DEMO_IDENTITY.administrator : "demo-usr-002",
    })
  }

  // Twenty customers hold portal sign-in identities; the first is the demo customer.
  customers.slice(0, 20).forEach((customer, index) => {
    const isDemo = index === 0
    const user = addUser(isDemo ? DEMO_IDENTITY.customer : `demo-usr-${pad(20 + index, 3)}`, customer.fullName, "customer", "Customer portal", {
      username: isDemo ? "customer" : undefined,
      email: isDemo ? "customer@example.com" : undefined,
      status: index === 13 ? "suspended" : index === 17 ? "archived" : "active",
      createdDaysAgo: Math.max(1, Math.round((now - customer.registeredAt) / DAY_MS) - 2),
    })
    customer.userId = user.id
  })

  /* ----------------------------------------------------------- accounts -- */
  const accounts: BankAccount[] = []
  const addAccount = (customer: Customer, type: AccountType, offsetDays: number) => {
    const n = accounts.length + 1
    const openedAt = past(customer.registeredAt + offsetDays * DAY_MS)
    const old = now - openedAt > 180 * DAY_MS
    accounts.push({
      id: `DEMO-ACC-${pad(n, 4)}`,
      accountNumber: `NKB-DEMO-${100000 + n}`,
      customerId: customer.id,
      type,
      nickname: type === "susu" ? "Daily susu" : type === "savings" ? "Savings" : "Business current",
      status: customer.status === "suspended" ? "suspended" : n % 37 === 0 ? "dormant" : "active",
      openedAt,
      openedBy: customer.registeredBy,
      openingBalance: old ? cedis(int(rng, 10, 600) * 5) : 0,
    })
  }
  customers.forEach((customer, index) => {
    const type: AccountType = index === 0 ? "savings" : index % 10 < 6 ? "susu" : index % 10 < 9 ? "savings" : "current"
    addAccount(customer, type, 0)
  })
  customers.forEach((customer, index) => {
    if (index === 0 || index % 4 === 1) {
      if (accounts.length < 150) addAccount(customer, index === 0 ? "susu" : "savings", int(rng, 3, 30))
    }
  })
  const primaryAccount = (customerId: string) => accounts.find((a) => a.customerId === customerId && a.status === "active")

  /* -------------------------------------------------------------- loans -- */
  const loans: Loan[] = []
  const loanPlan: LoanStatus[] = [
    ...Array<LoanStatus>(18).fill("active"),
    ...Array<LoanStatus>(6).fill("overdue"),
    ...Array<LoanStatus>(4).fill("completed"),
    ...Array<LoanStatus>(2).fill("disbursed"),
    ...Array<LoanStatus>(2).fill("approved"),
    ...Array<LoanStatus>(6).fill("pending_review"),
    ...Array<LoanStatus>(4).fill("rejected"),
    ...Array<LoanStatus>(3).fill("draft"),
  ]
  const loanCustomers = customers.filter((c) => c.status === "active" && primaryAccount(c.id))
  loanPlan.forEach((status, index) => {
    const customer = loanCustomers[(index * 2 + (index === 0 ? 0 : 1)) % loanCustomers.length]
    const account = primaryAccount(customer.id)!
    const termMonths = status === "completed" ? pick(rng, [3, 6]) : pick(rng, [6, 9, 12])
    const appliedDaysAgo =
      status === "completed" ? int(rng, 250, 320)
      : status === "active" ? int(rng, 60, 200)
      : status === "overdue" ? int(rng, 120, 220)
      : status === "disbursed" ? int(rng, 10, 25)
      : status === "approved" ? int(rng, 3, 8)
      : status === "rejected" ? int(rng, 15, 90)
      : int(rng, 0, 4)
    const appliedAt = at(appliedDaysAgo)
    const decided = !["draft", "pending_review"].includes(status)
    const decidedAt = decided ? past(appliedAt + int(rng, 2, 5) * DAY_MS) : null
    const disbursed = ["active", "overdue", "completed", "disbursed"].includes(status)
    const decidedBy = decided ? activeOfficerUserIds[index % 2 === 0 ? 1 : 0] : null
    loans.push({
      id: `DEMO-LN-${pad(index + 1, 4)}`,
      customerId: customer.id,
      accountId: account.id,
      purpose: pick(rng, LOAN_PURPOSES),
      principal: cedis(int(rng, 2, 40) * 500),
      annualRateBps: pick(rng, [2400, 2700, 3000]),
      termMonths,
      status,
      appliedAt,
      recordedBy: chance(rng, 0.6) ? DEMO_IDENTITY.administrator : "demo-usr-002",
      assignedReviewerId: status === "pending_review" && index % 2 === 0 ? activeOfficerUserIds[1] : null,
      escalated: false,
      decidedAt,
      decidedBy,
      disbursedAt: disbursed && decidedAt ? past(decidedAt + 2 * DAY_MS) : null,
      decisionReason:
        status === "rejected" ? "Affordability assessment not met under demo criteria." : decided ? "Demo appraisal complete." : null,
      reviewNotes: [],
    })
  })

  /* ------------------------------------------------------- transactions -- */
  type Draft = Omit<Transaction, "id" | "collectedAt" | "collectionMethod" | "clientSubmissionId" | "correctionOf"> & { key: number }
  const drafts: Draft[] = []
  const balances = new Map(accounts.map((a) => [a.id, a.openingBalance]))
  let draftKey = 0

  const reviewFor = (createdAt: number, daysAgo: number, maker: string, rejectRate = 0.06) => {
    const reviewers = activeOfficerUserIds.filter((id) => id !== maker)
    const pending = daysAgo <= 2 ? chance(rng, 0.75) : daysAgo <= 5 ? chance(rng, 0.3) : false
    if (pending) {
      return {
        status: "pending_verification" as const,
        reviewedBy: null,
        reviewedAt: null,
        reviewReason: null,
        assignedReviewerId: chance(rng, 0.5) ? pick(rng, reviewers) : null,
      }
    }
    const rejected = chance(rng, rejectRate)
    const reviewedAt = Math.min(createdAt + int(rng, 2, 26) * 60 * 60_000, now - 60_000)
    return {
      status: rejected ? ("rejected" as const) : ("approved" as const),
      reviewedBy: pick(rng, reviewers),
      reviewedAt,
      reviewReason: rejected
        ? pick(rng, ["Amount does not match collection slip.", "Customer could not confirm the collection.", "Entered against the wrong account."])
        : null,
      assignedReviewerId: null,
    }
  }

  const pushDraft = (draft: Omit<Draft, "key">) => {
    const full = { ...draft, key: draftKey++ }
    drafts.push(full)
    if (affectsBalance(full.status) && full.loanId === null) {
      balances.set(full.accountId, (balances.get(full.accountId) ?? 0) + signedAmount(full))
    }
    return full
  }

  const base = {
    loanId: null,
    collectorId: null,
    assignmentId: null,
    batchId: null,
    escalated: false,
    reversalOf: null,
    reversedBy: null,
  }

  // Loan repayments land on (or just before) each instalment due date.
  const repaymentsByDay = new Map<number, Loan[]>()
  for (const loan of loans) {
    if (!loan.disbursedAt) continue
    for (let n = 1; n <= loan.termMonths; n += 1) {
      const due = addMonths(loan.disbursedAt, n)
      const daysAgo = Math.floor((today - startOfDay(due)) / DAY_MS) + int(rng, 0, 3)
      if (daysAgo < 0) break
      const skip = loan.status === "overdue" && n >= Math.max(1, Math.floor((now - loan.disbursedAt) / (30 * DAY_MS)) - 1)
      if (skip) continue
      const list = repaymentsByDay.get(daysAgo) ?? []
      list.push(loan)
      repaymentsByDay.set(daysAgo, list)
    }
  }

  const fieldCustomers = customers.filter((c) => c.status !== "suspended")
  for (let daysAgo = 340; daysAgo >= 0; daysAgo -= 1) {
    const weekday = new Date(today - daysAgo * DAY_MS).getDay()
    const working = weekday !== 0

    for (const loan of repaymentsByDay.get(daysAgo) ?? []) {
      const customer = customers.find((c) => c.id === loan.customerId)!
      const collectorId = customer.assignedCollectorId
      const maker = collectorId && chance(rng, 0.7) ? collectorUser(collectorId) : activeOfficerUserIds[2]
      const createdAt = at(daysAgo)
      pushDraft({
        ...base,
        type: "loan_repayment",
        direction: "credit",
        amount: monthlyInstalment(loan),
        accountId: loan.accountId,
        customerId: loan.customerId,
        loanId: loan.id,
        collectorId: maker === activeOfficerUserIds[2] ? null : collectorId,
        channel: maker === activeOfficerUserIds[2] ? "branch" : "field",
        initiatedBy: maker,
        createdAt,
        notes: `Instalment payment for ${loan.id}.`,
        // Scheduled instalments are not randomly rejected, so loan statuses stay consistent.
        ...reviewFor(createdAt, daysAgo, maker, 0),
      })
    }

    if (!working || daysAgo > 180) continue
    const growth = 0.55 + 0.9 * (1 - daysAgo / 180)

    // Field collections: a few collectors work each day, each visiting 1–4 customers.
    const workingCollectors = activeCollectors.filter(() => chance(rng, 0.07 * growth + 0.03))
    if (daysAgo <= 1 && !workingCollectors.includes(activeCollectors[0])) workingCollectors.unshift(activeCollectors[0])
    for (const collector of workingCollectors) {
      const own = fieldCustomers.filter((c) => c.assignedCollectorId === collector.id && now - c.registeredAt > (daysAgo + 1) * DAY_MS)
      if (!own.length) continue
      const visits = int(rng, 1, 4)
      for (let v = 0; v < visits; v += 1) {
        const customer = pick(rng, own)
        const account = accounts.find((a) => a.customerId === customer.id && a.status !== "suspended" && a.openedAt < today - daysAgo * DAY_MS)
        if (!account) continue
        const createdAt = at(daysAgo)
        const maker = collector.userId
        pushDraft({
          ...base,
          type: "field_collection",
          direction: "credit",
          amount: cedis(int(rng, 4, 160) * 5),
          accountId: account.id,
          customerId: customer.id,
          collectorId: collector.id,
          channel: "field",
          initiatedBy: maker,
          createdAt,
          notes: pick(rng, ["Daily susu contribution.", "Weekly savings collected at shop.", "Collected at market stall.", "Customer paid in cash at home."]),
          ...reviewFor(createdAt, daysAgo, maker),
        })
      }
    }

    // Branch deposits and withdrawals, recorded by one officer and verified by another.
    if (chance(rng, 0.62 * growth)) {
      const customer = pick(rng, fieldCustomers)
      const account = accounts.find((a) => a.customerId === customer.id && a.status === "active" && a.openedAt < today - daysAgo * DAY_MS)
      if (account) {
        const maker = pick(rng, activeOfficerUserIds)
        const createdAt = at(daysAgo)
        pushDraft({
          ...base,
          type: "deposit",
          direction: "credit",
          amount: cedis(int(rng, 10, 500) * 10),
          accountId: account.id,
          customerId: customer.id,
          channel: "branch",
          initiatedBy: maker,
          createdAt,
          notes: "Cash deposit at branch counter.",
          ...reviewFor(createdAt, daysAgo, maker),
        })
      }
    }
    if (chance(rng, 0.3 * growth)) {
      const candidates = accounts.filter((a) => a.status === "active" && (balances.get(a.id) ?? 0) > cedis(300))
      if (candidates.length) {
        const account = pick(rng, candidates)
        const maker = pick(rng, activeOfficerUserIds)
        const createdAt = at(daysAgo)
        const available = balances.get(account.id) ?? 0
        pushDraft({
          ...base,
          type: "withdrawal",
          direction: "debit",
          amount: Math.max(cedis(20), Math.floor(available / 100 / 10 / int(rng, 2, 5)) * 1000),
          accountId: account.id,
          customerId: account.customerId,
          channel: "branch",
          initiatedBy: maker,
          createdAt,
          notes: "Customer withdrawal at branch counter.",
          ...reviewFor(createdAt, daysAgo, maker),
        })
      }
    }
  }

  // Suspected duplicates: re-entries of three recent pending collections.
  const recentPending = drafts.filter((d) => d.type === "field_collection" && d.status === "pending_verification").slice(-3)
  const duplicateKeys: number[] = []
  for (const original of recentPending) {
    const copy = pushDraft({
      ...original,
      createdAt: Math.min(original.createdAt + int(rng, 3, 9) * 60_000, now - 60_000),
      notes: `${original.notes} (entered again)`,
      assignedReviewerId: null,
    })
    duplicateKeys.push(original.key, copy.key)
  }

  // Approved adjustments: made by an administrator, verified by an officer.
  for (const daysAgo of [150, 96, 41, 12]) {
    const account = pick(rng, accounts.filter((a) => a.status === "active"))
    const createdAt = at(daysAgo)
    pushDraft({
      ...base,
      type: "adjustment",
      direction: "credit",
      amount: cedis(int(rng, 2, 30)),
      accountId: account.id,
      customerId: account.customerId,
      channel: "system",
      initiatedBy: DEMO_IDENTITY.administrator,
      createdAt,
      status: "approved",
      assignedReviewerId: null,
      reviewedBy: activeOfficerUserIds[3],
      reviewedAt: createdAt + 5 * 60 * 60_000,
      reviewReason: null,
      notes: "Correction of a short-posted collection (demo adjustment).",
    })
  }

  // Linked reversals: the original is preserved and a compensating entry is posted.
  const reversible = drafts.filter(
    (d) => d.status === "approved" && d.loanId === null && (d.type === "deposit" || d.type === "field_collection") && d.createdAt < now - 20 * DAY_MS
  )
  for (let r = 0; r < 4 && reversible.length; r += 1) {
    const original = reversible.splice(int(rng, 0, reversible.length - 1), 1)[0]
    if ((balances.get(original.accountId) ?? 0) < original.amount) continue
    const createdAt = original.createdAt + int(rng, 1, 3) * DAY_MS
    const reversal = pushDraft({
      ...base,
      type: "reversal",
      direction: "debit",
      amount: original.amount,
      accountId: original.accountId,
      customerId: original.customerId,
      collectorId: original.collectorId,
      channel: "system",
      initiatedBy: r % 2 === 0 ? DEMO_IDENTITY.administrator : "demo-usr-002",
      createdAt,
      status: "approved",
      assignedReviewerId: null,
      reviewedBy: activeOfficerUserIds[r % 2 === 0 ? 0 : 3],
      reviewedAt: createdAt + 3 * 60 * 60_000,
      reviewReason: null,
      reversalOf: String(original.key),
      notes: "Duplicate posting confirmed by customer statement review.",
    })
    original.status = "reversed"
    original.reversedBy = String(reversal.key)
  }

  // One approved loan already has a disbursement recorded by the officer who approved it,
  // awaiting verification by a different officer (maker-checker on the posting itself).
  const awaitingDisbursement = loans.find((l) => l.status === "approved" && l.decidedBy && l.decidedBy !== DEMO_IDENTITY.officer)
  if (awaitingDisbursement?.decidedAt) {
    pushDraft({
      ...base,
      type: "loan_disbursement",
      direction: "credit",
      amount: awaitingDisbursement.principal,
      accountId: awaitingDisbursement.accountId,
      customerId: awaitingDisbursement.customerId,
      loanId: awaitingDisbursement.id,
      channel: "branch",
      initiatedBy: awaitingDisbursement.decidedBy!,
      createdAt: Math.min(Math.max(awaitingDisbursement.decidedAt + 30 * 60_000, now - 3 * 60 * 60_000), now - 60_000),
      status: "pending_verification",
      assignedReviewerId: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewReason: null,
      notes: `Disbursement of approved loan ${awaitingDisbursement.id} (demo).`,
    })
  }

  // Final ordering and identifiers.
  drafts.sort((a, b) => a.createdAt - b.createdAt)
  const idByKey = new Map<number, string>()
  drafts.forEach((draft, index) => idByKey.set(draft.key, `DEMO-TXN-${pad(index + 1, 6)}`))
  const mapKey = (value: string | null) => (value === null ? null : idByKey.get(Number(value)) ?? null)
  const transactions: Transaction[] = drafts.map(({ key, ...rest }) => ({
    ...rest,
    id: idByKey.get(key)!,
    reversalOf: mapKey(rest.reversalOf),
    reversedBy: mapKey(rest.reversedBy),
    // Seeded field entries were collected in cash and submitted straight away.
    collectedAt: rest.channel === "field" ? rest.createdAt : null,
    collectionMethod: rest.channel === "field" ? ("cash" as const) : null,
    clientSubmissionId: null,
    correctionOf: null,
  }))
  const txById = new Map(transactions.map((t) => [t.id, t]))
  const duplicateIds = duplicateKeys.map((key) => idByKey.get(key)!)

  /* ----------------------------------------------------- reconciliation -- */
  const reconciliations: ReconciliationBatch[] = []
  const batchGroups = new Map<string, Transaction[]>()
  for (const tx of transactions) {
    if (tx.type !== "field_collection" || !tx.collectorId || now - tx.createdAt > 30 * DAY_MS) continue
    const key = `${startOfDay(tx.createdAt)}|${tx.collectorId}`
    batchGroups.set(key, [...(batchGroups.get(key) ?? []), tx])
  }
  ;[...batchGroups.entries()]
    .sort(([a], [b]) => Number(a.split("|")[0]) - Number(b.split("|")[0]))
    .forEach(([key, list], index) => {
      const [day, collectorId] = key.split("|")
      const id = `DEMO-REC-${pad(index + 1, 4)}`
      list.forEach((tx) => (tx.batchId = id))
      const approved = list.filter((t) => affectsBalance(t.status)).reduce((sum, t) => sum + t.amount, 0)
      const all = list.reduce((sum, t) => sum + t.amount, 0)
      const hasPending = list.some((t) => t.status === "pending_verification")
      const hasRejected = list.some((t) => t.status === "rejected")
      const shortfall = !hasPending && !hasRejected && index % 9 === 4 ? cedis(int(rng, 1, 8) * 5) : 0
      const declared = (hasRejected ? all : approved + (hasPending ? all - approved : 0)) - shortfall
      const daysOld = Math.floor((today - Number(day)) / DAY_MS)
      const mismatch = !hasPending && declared !== approved
      const status: ReconciliationBatch["status"] = hasPending
        ? "pending"
        : !mismatch
          ? "matched"
          : daysOld > 14
            ? "resolved"
            : index % 2 === 0
              ? "under_review"
              : "discrepancy"
      const reviewerId = status === "under_review" || status === "resolved" ? activeOfficerUserIds[3] : null
      const submittedAt = Number(day) + 18 * 60 * 60_000
      reconciliations.push({
        id,
        collectorId,
        businessDate: Number(day),
        declaredTotal: declared,
        transactionIds: list.map((t) => t.id),
        reviewerId,
        status,
        escalated: false,
        submittedAt: Math.min(submittedAt, now - 30 * 60_000),
        notes:
          status === "resolved"
            ? [{ id: `${id}-N1`, authorId: activeOfficerUserIds[3], at: past(submittedAt + DAY_MS), text: "Difference traced to a rejected collection; cash returned to customer and acknowledged (demo)." }]
            : [],
      })
    })

  /* --------------------------------------------------------- assignments -- */
  const assignments: FieldAssignment[] = []
  const addAssignment = (partial: Omit<FieldAssignment, "id" | "area" | "createdAt" | "createdBy" | "updatedAt" | "cancellationReason" | "notes"> & { createdAt?: number; cancellationReason?: string }) => {
    const customer = customers.find((c) => c.id === partial.customerId)!
    const createdAt = partial.createdAt ?? Math.min(partial.scheduledFor - int(rng, 1, 4) * DAY_MS, now - DAY_MS)
    const assignment: FieldAssignment = {
      ...partial,
      id: `DEMO-FA-${pad(assignments.length + 1, 4)}`,
      area: customer.area,
      createdAt,
      createdBy: chance(rng, 0.7) ? DEMO_IDENTITY.administrator : "demo-usr-002",
      updatedAt: createdAt,
      cancellationReason: partial.cancellationReason ?? null,
      notes: [],
    }
    assignments.push(assignment)
    return assignment
  }
  const purposeFor = (tx: Transaction) => (tx.type === "loan_repayment" ? "loan_repayment" : "deposit_collection")
  const recentFieldTx = transactions
    .filter((t) => (t.type === "field_collection" || (t.type === "loan_repayment" && t.collectorId)) && now - t.createdAt < 20 * DAY_MS && !duplicateIds.includes(t.id))
    .slice(-31)
  for (const tx of recentFieldTx) {
    const assignment = addAssignment({
      collectorId: tx.collectorId!,
      customerId: tx.customerId,
      purpose: purposeFor(tx),
      expectedAmount: Math.round(tx.amount / 500) * 500 || tx.amount,
      scheduledFor: startOfDay(tx.createdAt) + 8 * 60 * 60_000,
      priority: pick(rng, ["normal", "normal", "high", "low"] as const),
      status: tx.status === "pending_verification" ? "submitted" : "completed",
      instructions: "Collect scheduled contribution and confirm amount with the customer.",
      transactionIds: [tx.id],
    })
    tx.assignmentId = assignment.id
  }
  const scheduleFor = (count: number, status: FieldAssignment["status"], dayOffsets: () => number, extra: { cancellationReason?: string } = {}) => {
    for (let n = 0; n < count; n += 1) {
      const collector = n === 0 ? activeCollectors[0] : pick(rng, activeCollectors)
      const own = customers.filter((c) => c.assignedCollectorId === collector.id && c.status === "active")
      if (!own.length) continue
      const customer = pick(rng, own)
      const scheduledFor = today + dayOffsets() * DAY_MS + int(rng, 8, 15) * 60 * 60_000
      const hasLoan = loans.some((l) => l.customerId === customer.id && ["active", "overdue"].includes(l.status))
      addAssignment({
        collectorId: collector.id,
        customerId: customer.id,
        purpose: hasLoan && chance(rng, 0.5) ? "loan_repayment" : customer.kyc.photoOnFile ? "deposit_collection" : "kyc_follow_up",
        expectedAmount: cedis(int(rng, 4, 60) * 10),
        scheduledFor,
        priority: pick(rng, ["low", "normal", "normal", "high", "urgent"] as const),
        status,
        instructions: pick(rng, [
          "Visit before noon; customer closes shop early on market days.",
          "Confirm next-of-kin details during the visit.",
          "Customer requested a receipt reference by phone.",
          "Collect contribution and remind customer of upcoming instalment.",
        ]),
        transactionIds: [],
        ...extra,
      })
    }
  }
  scheduleFor(17, "assigned", () => int(rng, 0, 7))
  scheduleFor(4, "in_progress", () => 0)
  scheduleFor(6, "assigned", () => -int(rng, 2, 6))
  scheduleFor(4, "cancelled", () => -int(rng, 1, 10), { cancellationReason: "Customer travelling; visit rescheduled by administrator." })
  assignments.sort((a, b) => a.createdAt - b.createdAt).forEach((a, index) => {
    const id = `DEMO-FA-${pad(index + 1, 4)}`
    for (const txId of a.transactionIds) {
      const tx = txById.get(txId)
      if (tx) tx.assignmentId = id
    }
    a.id = id
  })

  /* ---------------------------------------------- approvals and receipts -- */
  const approvals: ApprovalRecord[] = []
  const receipts: Receipt[] = []
  for (const tx of transactions) {
    if (tx.reviewedBy && tx.reviewedAt) {
      approvals.push({
        id: "",
        itemType: "transaction",
        itemId: tx.id,
        action: tx.status === "rejected" ? "rejected" : "approved",
        actorId: tx.reviewedBy,
        at: tx.reviewedAt,
        reason: tx.reviewReason,
      })
    }
    if (tx.assignedReviewerId) {
      approvals.push({ id: "", itemType: "transaction", itemId: tx.id, action: "reviewer_assigned", actorId: DEMO_IDENTITY.administrator, at: Math.min(tx.createdAt + 20 * 60_000, now), reason: null })
    }
    if (isReceiptEligible(tx) && tx.reviewedAt) {
      receipts.push({ id: "", transactionId: tx.id, issuedAt: tx.reviewedAt })
    }
  }
  for (const loan of loans) {
    if (loan.decidedAt && loan.decidedBy) {
      approvals.push({
        id: "",
        itemType: "loan",
        itemId: loan.id,
        action: loan.status === "rejected" ? "rejected" : "approved",
        actorId: loan.decidedBy,
        at: loan.decidedAt,
        reason: loan.decisionReason,
      })
    }
  }
  approvals.sort((a, b) => a.at - b.at).forEach((a, i) => (a.id = `DEMO-APR-${pad(i + 1, 6)}`))
  receipts.sort((a, b) => a.issuedAt - b.issuedAt).forEach((r, i) => (r.id = `DEMO-RCT-${pad(i + 1, 6)}`))

  /* --------------------------------------------------------- exceptions -- */
  const exceptions: ExceptionCase[] = []
  const addException = (e: Omit<ExceptionCase, "id" | "notes" | "history" | "resolution"> & Partial<Pick<ExceptionCase, "notes" | "resolution">>) => {
    exceptions.push({
      notes: [],
      resolution: null,
      ...e,
      id: "",
      history: [{ at: e.createdAt, actorId: "system", action: "Opened", detail: "Raised automatically by demo validation rules." }],
    })
  }
  for (let d = 0; d < duplicateIds.length; d += 2) {
    const [first, second] = [txById.get(duplicateIds[d])!, txById.get(duplicateIds[d + 1])!]
    addException({
      type: "duplicate_suspected",
      severity: d === 0 ? "critical" : "high",
      status: "open",
      title: `Possible duplicate collection ${second.id}`,
      description: `${second.id} matches ${first.id}: same customer, account and amount within minutes.`,
      entityType: "transaction",
      entityId: second.id,
      financial: true,
      assignedTo: null,
      createdAt: past(second.createdAt + 60_000),
    })
  }
  for (const batch of reconciliations.filter((b) => b.status === "discrepancy" || b.status === "under_review" || b.status === "resolved")) {
    addException({
      type: "reconciliation_discrepancy",
      severity: batch.status === "resolved" ? "medium" : "high",
      status: batch.status === "resolved" ? "resolved" : batch.status === "under_review" ? "investigating" : "open",
      title: `Reconciliation difference in ${batch.id}`,
      description: "Declared cash does not equal approved postings for this collection batch.",
      entityType: "reconciliation",
      entityId: batch.id,
      financial: true,
      assignedTo: batch.reviewerId,
      createdAt: past(batch.submittedAt + 60 * 60_000),
      resolution: batch.status === "resolved" ? "Resolved through officer review of the batch." : null,
    })
  }
  for (const customer of customers.filter((c) => c.status === "pending_kyc").slice(0, 5)) {
    addException({
      type: "missing_data",
      severity: "low",
      status: "open",
      title: `Incomplete KYC checklist for ${customer.id}`,
      description: "One or more illustrative KYC checklist items are not yet recorded.",
      entityType: "customer",
      entityId: customer.id,
      financial: false,
      assignedTo: null,
      createdAt: past(customer.registeredAt + DAY_MS),
    })
  }
  for (const assignment of assignments.filter((a) => a.status === "assigned" && a.scheduledFor < today)) {
    addException({
      type: "overdue_assignment",
      severity: "medium",
      status: "open",
      title: `Field visit ${assignment.id} not started`,
      description: "The scheduled visit date has passed without the collector starting the visit.",
      entityType: "assignment",
      entityId: assignment.id,
      financial: false,
      assignedTo: null,
      createdAt: past(assignment.scheduledFor + DAY_MS),
    })
  }
  const stalePending = transactions.filter((t) => t.status === "pending_verification" && now - t.createdAt > DAY_MS)
  for (const tx of stalePending.slice(0, 3)) {
    addException({
      type: "overdue_approval",
      severity: "medium",
      status: "open",
      title: `${tx.id} awaiting verification over 24 hours`,
      description: "The submission has not been independently verified within the expected time.",
      entityType: "transaction",
      entityId: tx.id,
      financial: true,
      assignedTo: null,
      createdAt: past(tx.createdAt + DAY_MS),
    })
  }
  for (const tx of transactions.filter((t) => t.status === "rejected").slice(-2)) {
    addException({
      type: "validation_failure",
      severity: "low",
      status: "investigating",
      title: `Rejected entry ${tx.id} needs collector follow-up`,
      description: `Rejected during verification: ${tx.reviewReason ?? "no reason recorded"}`,
      entityType: "transaction",
      entityId: tx.id,
      financial: false,
      assignedTo: DEMO_IDENTITY.administrator,
      createdAt: past((tx.reviewedAt ?? tx.createdAt) + 30 * 60_000),
    })
  }
  exceptions.sort((a, b) => a.createdAt - b.createdAt).forEach((e, i) => (e.id = `DEMO-EXC-${pad(i + 1, 4)}`))

  /* -------------------------------------------------------------- audit -- */
  const userById = new Map(users.map((u) => [u.id, u]))
  const auditEvents: AuditEvent[] = []
  const audit = (
    atTime: number,
    actorId: string,
    action: string,
    entityType: EntityType,
    entityId: string,
    description: string,
    after: Record<string, string> | null = null,
    before: Record<string, string> | null = null
  ) => {
    const actor = userById.get(actorId)
    auditEvents.push({
      id: "",
      at: atTime,
      actorId,
      actorName: actor?.displayName ?? "System",
      actorRole: actor?.role ?? "system",
      action,
      entityType,
      entityId,
      description,
      before,
      after,
      result: "success",
      correlationId: corr(),
    })
  }
  for (const user of users.filter((u) => now - u.createdAt < 120 * DAY_MS)) {
    audit(user.createdAt, DEMO_IDENTITY.administrator, "user.created", "user", user.id, `Created ${user.role.replace("_", " ")} record ${user.displayName}.`, { role: user.role, status: "active" })
  }
  for (const customer of customers.filter((c) => now - c.registeredAt < 120 * DAY_MS)) {
    audit(customer.registeredAt, customer.registeredBy, "customer.registered", "customer", customer.id, `Registered customer ${customer.fullName}.`, { status: customer.status })
  }
  for (const account of accounts.filter((a) => now - a.openedAt < 120 * DAY_MS)) {
    audit(account.openedAt, account.openedBy, "account.created", "account", account.id, `Opened ${account.type} account ${account.accountNumber}.`, { status: account.status })
  }
  for (const loan of loans) {
    audit(loan.appliedAt, loan.recordedBy, loan.status === "draft" ? "loan.draft_saved" : "loan.application_recorded", "loan", loan.id, `Recorded loan application ${loan.id}.`, { status: loan.status === "draft" ? "draft" : "pending_review" })
    if (loan.decidedAt && loan.decidedBy) {
      audit(loan.decidedAt, loan.decidedBy, loan.status === "rejected" ? "loan.rejected" : "loan.approved", "loan", loan.id, `${loan.status === "rejected" ? "Rejected" : "Approved"} loan ${loan.id}.`, { status: loan.status === "rejected" ? "rejected" : "approved" }, { status: "pending_review" })
    }
  }
  for (const tx of transactions.filter((t) => now - t.createdAt < 45 * DAY_MS)) {
    audit(tx.createdAt, tx.initiatedBy, "transaction.submitted", "transaction", tx.id, `Submitted ${tx.type.replace("_", " ")} ${tx.id}.`, { status: "pending_verification", amount: String(tx.amount) })
    if (tx.reviewedBy && tx.reviewedAt) {
      audit(tx.reviewedAt, tx.reviewedBy, tx.status === "rejected" ? "transaction.rejected" : "transaction.approved", "transaction", tx.id, `${tx.status === "rejected" ? "Rejected" : "Approved"} ${tx.id}.`, { status: tx.status === "rejected" ? "rejected" : "approved" }, { status: "pending_verification" })
    }
  }
  for (const assignment of assignments) {
    audit(assignment.createdAt, assignment.createdBy, "assignment.created", "assignment", assignment.id, `Created field assignment ${assignment.id}.`, { status: "assigned" })
  }
  auditEvents.sort((a, b) => a.at - b.at).forEach((e, i) => (e.id = `DEMO-AUD-${pad(i + 1, 6)}`))

  /* ------------------------------------------------------ notifications -- */
  const notifications: AppNotification[] = []
  const notify = (n: Omit<AppNotification, "id" | "readBy" | "audience" | "recipientId"> & { read?: boolean; audience?: UserRole[]; recipientId?: string }) => {
    notifications.push({
      id: "",
      category: n.category,
      title: n.title,
      message: n.message,
      createdAt: n.createdAt,
      link: n.link,
      audience: n.audience ?? ["administrator"],
      recipientId: n.recipientId ?? null,
      readBy: n.read ? [DEMO_IDENTITY.administrator] : [],
    })
  }
  const pendingTx = transactions.filter((t) => t.status === "pending_verification")
  for (const tx of pendingTx.slice(-5)) {
    notify({ category: "transaction", title: "Transaction awaiting verification", message: `${tx.id} was submitted and is pending independent verification.`, createdAt: tx.createdAt, link: `/admin/transactions?view=${tx.id}`, audience: ["administrator", "bank_officer"] })
  }
  for (const loan of loans.filter((l) => l.status === "pending_review").slice(-3)) {
    notify({ category: "loan", title: "Loan application pending review", message: `${loan.id} is waiting for an officer review.`, createdAt: loan.appliedAt, link: `/admin/loans?view=${loan.id}`, read: loan.appliedAt < now - 2 * DAY_MS, audience: ["administrator", "bank_officer"] })
  }
  // Reviews routed to a specific officer are announced to that officer only.
  for (const tx of pendingTx.filter((t) => t.assignedReviewerId)) {
    notify({ category: "transaction", title: "Transaction review assigned to you", message: `${tx.id} (${tx.type.replace("_", " ")}) was assigned to you for independent verification.`, createdAt: Math.min(tx.createdAt + 20 * 60_000, now), link: `/admin/transactions?view=${tx.id}`, audience: ["bank_officer"], recipientId: tx.assignedReviewerId! })
  }
  for (const loan of loans.filter((l) => l.status === "pending_review" && l.assignedReviewerId)) {
    notify({ category: "loan", title: "Loan review assigned to you", message: `${loan.id} was assigned to you for appraisal and decision.`, createdAt: Math.min(loan.appliedAt + 30 * 60_000, now), link: `/admin/loans?view=${loan.id}`, audience: ["bank_officer"], recipientId: loan.assignedReviewerId! })
  }
  for (const customer of customers.filter((c) => now - c.registeredAt < 10 * DAY_MS)) {
    notify({ category: "customer", title: "New customer registered", message: `${customer.fullName} (${customer.id}) was registered.`, createdAt: customer.registeredAt, link: `/admin/customers?view=${customer.id}`, read: true })
  }
  for (const exception of exceptions.filter((e) => e.status !== "resolved").slice(-6)) {
    notify({ category: exception.type === "overdue_assignment" ? "assignment" : exception.type === "reconciliation_discrepancy" ? "reconciliation" : "exception", title: exception.title, message: exception.description, createdAt: exception.createdAt, link: `/admin/exceptions?view=${exception.id}`, read: exception.severity === "low", audience: ["administrator", "bank_officer"] })
  }
  notify({ category: "system", title: "Demo dataset generated", message: "Fictional demonstration records were generated in this browser.", createdAt: now - 60_000, link: "/admin/settings", read: false })

  // Collector notifications are addressed to the individual collector, never broadcast.
  const collectorNote = (userId: string, n: Pick<AppNotification, "category" | "title" | "message" | "createdAt" | "link">) =>
    notifications.push({ ...n, id: "", audience: ["collector"], recipientId: userId, readBy: n.createdAt < now - 2 * DAY_MS ? [userId] : [] })
  for (const a of assignments.filter((x) => (x.status === "assigned" || x.status === "in_progress") && x.scheduledFor >= today - 7 * DAY_MS)) {
    collectorNote(collectorUser(a.collectorId), { category: "assignment", title: "Field visit assigned", message: `${a.id}: visit ${customers.find((c) => c.id === a.customerId)!.fullName} in ${a.area}.`, createdAt: a.createdAt, link: `/admin/assignments?view=${a.id}` })
  }
  for (const tx of transactions.filter((t) => t.reviewedAt && t.collectorId && t.initiatedBy === collectorUser(t.collectorId) && now - t.reviewedAt < 7 * DAY_MS)) {
    const rejected = tx.status === "rejected"
    collectorNote(tx.initiatedBy, { category: "transaction", title: rejected ? "Submission rejected" : "Submission approved", message: `${tx.id} (${formatGhs(tx.amount)}) was ${rejected ? `rejected: ${tx.reviewReason ?? "no reason recorded"}` : "approved"}.`, createdAt: tx.reviewedAt!, link: `/admin/transactions?view=${tx.id}` })
  }

  // Customer notifications are personal to a portal customer and never name staff or internal reasons.
  const portalUserOf = new Map(customers.filter((c) => c.userId).map((c) => [c.id, c.userId!]))
  const customerNote = (customerId: string, n: Pick<AppNotification, "category" | "title" | "message" | "createdAt" | "link">) => {
    const userId = portalUserOf.get(customerId)
    if (userId) notifications.push({ ...n, id: "", audience: ["customer"], recipientId: userId, readBy: n.createdAt < now - 3 * DAY_MS ? [userId] : [] })
  }
  const receiptOf = new Map(receipts.map((r) => [r.transactionId, r]))
  // Each portal customer keeps notices for their three latest reviewed entries even when older than 14 days.
  const latestReviewed = new Set(
    [...portalUserOf.keys()].flatMap((customerId) =>
      transactions
        .filter((t) => t.customerId === customerId && t.reviewedAt && t.type !== "reversal" && t.type !== "loan_disbursement")
        .sort((x, y) => y.reviewedAt! - x.reviewedAt!)
        .slice(0, 3)
        .map((t) => t.id)
    )
  )
  for (const tx of transactions) {
    if (!portalUserOf.has(tx.customerId) || tx.type === "reversal" || tx.type === "loan_disbursement") continue
    const amount = formatGhs(tx.amount)
    if (tx.status === "pending_verification" && tx.channel === "field") {
      customerNote(tx.customerId, { category: "transaction", title: "Collection recorded", message: `${tx.id} (${amount}) was recorded by your collector and is awaiting independent verification by the bank. It is not part of your approved balance yet.`, createdAt: tx.createdAt, link: `/admin/transactions?view=${tx.id}` })
    }
    if (!tx.reviewedAt || (now - tx.reviewedAt > 14 * DAY_MS && !latestReviewed.has(tx.id))) continue
    if (tx.status === "rejected") {
      customerNote(tx.customerId, { category: "transaction", title: "Transaction not approved", message: `${tx.id} (${amount}) was not approved after independent review. Your balance was not affected.`, createdAt: tx.reviewedAt, link: `/admin/transactions?view=${tx.id}` })
      continue
    }
    customerNote(tx.customerId, tx.type === "loan_repayment"
      ? { category: "loan", title: "Loan repayment approved", message: `Your repayment ${tx.id} of ${amount} for ${tx.loanId} was independently approved and applied to your loan.`, createdAt: tx.reviewedAt, link: `/admin/transactions?view=${tx.id}` }
      : { category: "transaction", title: "Transaction approved", message: `${tx.id} (${amount}) was independently approved and is now included in your approved balance.`, createdAt: tx.reviewedAt, link: `/admin/transactions?view=${tx.id}` })
    const receipt = receiptOf.get(tx.id)
    if (receipt) customerNote(tx.customerId, { category: "transaction", title: "Receipt available", message: `Receipt ${receipt.id} for ${tx.id} (${amount}) is ready to view and print.`, createdAt: receipt.issuedAt, link: `/admin/receipts?view=${receipt.id}` })
  }
  for (const tx of transactions.filter((t) => t.type === "reversal" && t.reversalOf && portalUserOf.has(t.customerId) && t.reviewedAt)) {
    customerNote(tx.customerId, { category: "transaction", title: "Transaction reversed", message: `${tx.reversalOf} was reversed by ${tx.id} (${formatGhs(tx.amount)}). The original record and receipt are kept for your history.`, createdAt: tx.reviewedAt!, link: `/admin/transactions?view=${tx.reversalOf}` })
  }
  for (const loan of loans.filter((l) => portalUserOf.has(l.customerId) && l.decidedAt && now - l.decidedAt < 60 * DAY_MS)) {
    const approved = loan.status !== "rejected"
    customerNote(loan.customerId, { category: "loan", title: approved ? "Loan application approved" : "Loan application not approved", message: approved ? `Your loan application ${loan.id} for ${formatGhs(loan.principal)} was approved. Funds are released only after the disbursement is separately verified.` : `Your loan application ${loan.id} was not approved. Please contact the bank for details.`, createdAt: loan.decidedAt!, link: `/admin/loans?view=${loan.id}` })
  }
  // Upcoming instalments within the next 14 days, from the same schedule rules the portals use.
  for (const loan of loans.filter((l) => portalUserOf.has(l.customerId) && (l.status === "active" || l.status === "overdue" || l.status === "disbursed"))) {
    const repaid = transactions.filter((t) => t.loanId === loan.id && t.type !== "loan_disbursement" && affectsBalance(t.status)).reduce((n, t) => n + signedAmount(t), 0)
    const next = buildRepaymentSchedule(loan, repaid, now).find((i) => i.paid < i.total && i.dueDate >= now && i.dueDate - now <= 14 * DAY_MS)
    if (next) customerNote(loan.customerId, { category: "loan", title: "Upcoming loan instalment", message: `Instalment ${next.number} of ${formatGhs(next.total - next.paid)} for ${loan.id} is due on ${formatDate(next.dueDate)}.`, createdAt: past(today + 8 * 60 * 60_000), link: `/admin/loans?view=${loan.id}` })
  }

  /* -------------------------------------------------------------- visits -- */
  // Every seeded collection made on a field visit has its visit record.
  const visits: FieldVisit[] = []
  for (const a of assignments) {
    for (const txId of a.transactionIds) {
      const tx = txById.get(txId)
      if (!tx) continue
      visits.push({
        id: "",
        collectorId: a.collectorId,
        customerId: a.customerId,
        assignmentId: a.id,
        purpose: a.purpose,
        outcome: "collection_received",
        visitedAt: tx.collectedAt ?? tx.createdAt,
        recordedAt: tx.createdAt,
        recordedBy: tx.initiatedBy,
        transactionId: tx.id,
        notes: tx.notes,
        followUpOn: null,
        evidence: "notes_only",
        evidenceNote: "",
        location: null,
        clientSubmissionId: null,
      })
    }
  }
  visits.sort((a, b) => a.visitedAt - b.visitedAt).forEach((v, i) => (v.id = `DEMO-VIS-${pad(i + 1, 4)}`))

  notifications.sort((a, b) => a.createdAt - b.createdAt).forEach((n, i) => (n.id = `DEMO-NTF-${pad(i + 1, 4)}`))

  return {
    meta: { schemaVersion: DATASET_SCHEMA_VERSION, seed, generatedAt: now },
    users,
    collectors,
    officers,
    customers,
    accounts,
    loans,
    assignments,
    visits,
    transactions,
    approvals,
    receipts,
    reconciliations,
    exceptions,
    auditEvents,
    notifications,
    settings: { ...DEFAULT_SETTINGS, notificationCategories: { ...DEFAULT_SETTINGS.notificationCategories } },
  }
}
