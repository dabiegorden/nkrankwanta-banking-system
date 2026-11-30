import { ProfileView } from "@/components/dashboard/ProfileView"
import { CUSTOMER_STATUS } from "@/lib/banking-labels"
import { collectorName, customerIdFor, customerKycProgress, getIndex } from "@/lib/banking-selectors"
import { formatDate } from "@/lib/format"
import { useAuthStore } from "@/src/stores/authStore"
import { useBankingData } from "@/src/stores/bankingStore"

export function CustomerProfilePage() {
  const data = useBankingData()
  const userId = useAuthStore((s) => s.user?.id ?? "")
  const customerId = customerIdFor(data, userId)
  const customer = customerId ? getIndex(data).customersById.get(customerId) : undefined
  const kyc = customer ? customerKycProgress(customer) : null
  return (
    <ProfileView
      extraDetails={[
        { label: "Customer reference", value: customer?.id ?? "Not linked" },
        { label: "Customer record status", value: customer ? CUSTOMER_STATUS[customer.status].label : "—" },
        { label: "Registered with the bank", value: customer ? formatDate(customer.registeredAt) : "—" },
        { label: "KYC checklist", value: kyc ? `${kyc.done} of ${kyc.total} items recorded` : "—" },
        { label: "Phone on record (fictional)", value: customer?.phone ?? "—" },
        { label: "Assigned collector", value: customer?.assignedCollectorId ? collectorName(data, customer.assignedCollectorId) : "None" },
      ]}
    />
  )
}
