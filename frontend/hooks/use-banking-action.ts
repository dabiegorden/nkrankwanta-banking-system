import { useCallback, useState } from "react"

import { toast } from "@/components/ui/toast"
import { useBankingStore } from "@/src/stores/bankingStore"
import type { BankingResult, BankingService } from "@/src/types/banking.types"

/**
 * Runs a banking service operation with a pending flag and feedback.
 * Success toasts appear only after the service accepted the change. Forms
 * that show errors inline can turn the error toast off.
 */
export function useBankingAction() {
  const mutate = useBankingStore((state) => state.mutate)
  const [pending, setPending] = useState(false)

  const run = useCallback(
    async <T,>(
      operation: (service: BankingService) => Promise<BankingResult<T>>,
      success: string | { title: string; description?: string },
      options: { toastError?: boolean } = {}
    ): Promise<BankingResult<T>> => {
      setPending(true)
      try {
        const result = await mutate(operation)
        if (result.ok) {
          const message = typeof success === "string" ? { title: success } : success
          toast.add({ ...message, type: "success" })
        } else if (options.toastError !== false) {
          toast.add({ title: "Action not completed", description: result.error.message, type: "error" })
        }
        return result
      } finally {
        setPending(false)
      }
    },
    [mutate]
  )

  return { pending, run }
}
