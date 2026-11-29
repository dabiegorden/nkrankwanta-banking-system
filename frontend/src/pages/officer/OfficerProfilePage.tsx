import { ProfileView } from "@/components/dashboard/ProfileView"
import { getIndex } from "@/lib/banking-selectors"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

export function OfficerProfilePage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const officer = getIndex(data).officerByUserId.get(userId)
  return (
    <ProfileView
      extraDetails={[
        { label: "Officer reference", value: officer?.id ?? "Not linked" },
        { label: "Branch", value: officer?.branch ?? "—" },
      ]}
    />
  )
}
