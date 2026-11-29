import { useState } from "react"

import { FormDialog } from "@/components/dashboard/FormDialog"
import { SelectField } from "@/components/dashboard/FormFields"
import { useBankingAction } from "@/hooks/use-banking-action"
import { activeOfficerUsers, officerStats, userName } from "@/lib/banking-selectors"
import { useBankingData } from "@/src/stores/bankingStore"
import type { ApprovalItemType } from "@/src/types/banking.types"

export type ReviewTarget = { itemType: ApprovalItemType; id: string; makerId: string; reviewerId: string | null }

/**
 * Assigns an independent bank officer to review an item. The maker is never
 * offered (maker-checker separation); the service enforces the same rule.
 */
export function AssignReviewerDialog({ target, onClose }: { target: ReviewTarget | null; onClose: () => void }) {
  return target ? <ReviewerForm target={target} onClose={onClose} /> : null
}

function ReviewerForm({ target, onClose }: { target: ReviewTarget; onClose: () => void }) {
  const data = useBankingData()
  const { pending, run } = useBankingAction()
  const [reviewerId, setReviewerId] = useState(target.reviewerId ?? "")
  const [error, setError] = useState<string | null>(null)
  const officers = activeOfficerUsers(data).filter((u) => u.id !== target.makerId)

  async function submit() {
    if (!reviewerId) {
      setError("Select a bank officer.")
      return
    }
    const result = await run((s) => s.assignReviewer(target.itemType, target.id, reviewerId), `${userName(data, reviewerId)} assigned to review ${target.id}`, { toastError: false })
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${target.reviewerId ? "Reassign" : "Assign"} reviewer for ${target.id}`}
      description={`Submitted by ${userName(data, target.makerId)}, who cannot review it. The reviewer decides in the Bank Officer portal; administrators cannot approve.`}
      submitLabel={target.reviewerId ? "Reassign reviewer" : "Assign reviewer"}
      pending={pending}
      error={error}
      onSubmit={submit}
    >
      <SelectField
        label="Reviewing officer"
        required
        value={reviewerId}
        onChange={(e) => setReviewerId(e.target.value)}
        placeholder="Select an active bank officer"
        options={officers.map((u) => ({ value: u.id, label: `${u.displayName} · ${officerStats(data, u.id).workload} open reviews` }))}
      />
    </FormDialog>
  )
}
