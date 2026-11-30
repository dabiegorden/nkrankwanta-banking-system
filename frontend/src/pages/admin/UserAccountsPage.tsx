import { UserDirectory } from "@/components/admin/UserDirectory"

/** Live: every portal account, from the authentication database. */
export function UserAccountsPage() {
  return (
    <UserDirectory
      title="Users"
      description="Portal sign-in accounts for every role. Provision, review, suspend or archive access; every change is recorded in the security log."
    />
  )
}

/** Live: Bank Officer sign-in identities only (no performance or banking data yet). */
export function OfficerAccountsPage() {
  return (
    <UserDirectory
      role="bank_officer"
      title="Bank Officers"
      description="Bank Officer portal accounts. Branch details and workload metrics appear once officer records are connected."
    />
  )
}

/** Live: Collector sign-in identities only (no collections or assignments yet). */
export function CollectorAccountsPage() {
  return (
    <UserDirectory
      role="collector"
      title="Collectors"
      description="Collector portal accounts. Assigned customers and collection performance appear once field operations are connected."
    />
  )
}
