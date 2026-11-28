import { BadgeCheck, Route, UserCog, UserRound, type LucideIcon } from "lucide-react"

export type NavLink = {
  id: string
  label: string
}

/** In-page sections reachable from the site navigation (order matters). */
export const NAV_LINKS: readonly NavLink[] = [
  { id: "home", label: "Home" },
  { id: "about", label: "About" },
  { id: "features", label: "Features" },
  { id: "how-it-works", label: "How it works" },
  { id: "portals", label: "User portals" },
]

export const NAV_SECTION_IDS: readonly string[] = NAV_LINKS.map((link) => link.id)

export type PortalAccent = "primary" | "violet"

export type Portal = {
  id: string
  title: string
  shortTitle: string
  icon: LucideIcon
  accent: PortalAccent
  summary: string
  features: readonly string[]
}

/** The four role-specific portals planned for later phases. */
export const PORTALS: readonly Portal[] = [
  {
    id: "portal-administrator",
    title: "Administrator Portal",
    shortTitle: "Administrator",
    icon: UserCog,
    accent: "primary",
    summary:
      "Oversight of users, records and operations across the bank, within the same approval controls as everyone else.",
    features: [
      "Manage users and permissions",
      "Manage collectors",
      "Manage customers",
      "View transactions",
      "Manage accounts and loans",
      "Monitor operational activities",
      "Generate reports",
      "Review audit logs",
    ],
  },
  {
    id: "portal-bank-officer",
    title: "Bank Officer Portal",
    shortTitle: "Bank Officer",
    icon: BadgeCheck,
    accent: "violet",
    summary:
      "Independent review of submitted transactions, account oversight and reconciliation of field collections.",
    features: [
      "Verify and approve transactions",
      "View customer accounts",
      "Monitor collectors",
      "Review loan applications",
      "Reconcile collections",
      "Generate transaction reports",
      "Manage operational exceptions",
    ],
  },
  {
    id: "portal-collector",
    title: "Collector Portal",
    shortTitle: "Collector",
    icon: Route,
    accent: "primary",
    summary:
      "A mobile-first workspace for field visits and collections, designed to keep working when connectivity drops.",
    features: [
      "Secure login",
      "Search assigned customers",
      "View field assignments",
      "Record customer visits",
      "Enter collections and transactions",
      "Server-generated transaction references",
      "View collection history",
      "Access receipts",
      "Monitor synchronization status",
    ],
  },
  {
    id: "portal-customer",
    title: "Customer Portal",
    shortTitle: "Customer",
    icon: UserRound,
    accent: "violet",
    summary:
      "A simple, read-focused view that lets customers confirm their own records and report discrepancies.",
    features: [
      "View personal account information",
      "View transaction history",
      "Verify personal transactions",
      "View receipts",
      "View transaction references",
      "Review transaction status",
    ],
  },
]
