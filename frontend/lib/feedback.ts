import { toast } from "@/components/ui/toast"
import type { BankingResult } from "@/src/types/banking.types"

/**
 * Shows a toast for a service result. Success is only announced when the
 * service actually accepted the change; failures show the service message.
 */
export function announceResult<T>(result: BankingResult<T>, success: { title: string; description?: string }): boolean {
  if (result.ok) {
    toast.add({ title: success.title, description: success.description, type: "success" })
    return true
  }
  toast.add({ title: "Action not completed", description: result.error.message, type: "error" })
  return false
}
