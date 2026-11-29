import { collectorIdFor } from "@/components/collector/collector-portal"
import { ProfileView } from "@/components/dashboard/ProfileView"
import { collectorCustomerIds, getIndex } from "@/lib/banking-selectors"
import { formatDate } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

export function CollectorProfilePage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const collectorId = collectorIdFor(data, userId)
  const profile = collectorId ? getIndex(data).collectorsById.get(collectorId) : undefined
  return (
    <ProfileView
      extraDetails={[
        { label: "Collector reference", value: profile?.id ?? "Not linked" },
        { label: "Assigned area", value: profile?.area ?? "—" },
        { label: "Customers in your workload", value: collectorId ? collectorCustomerIds(data, collectorId).size : 0 },
        { label: "Collector since", value: profile ? formatDate(profile.joinedAt) : "—" },
      ]}
    />
  )
}
