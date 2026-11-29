import { ConfirmDialog } from "@/components/dashboard/ConfirmDialog"

export type StatusChangeRequest = {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  /** Whether a reason must be recorded (always required when restricting access). */
  requireReason?: boolean
  run: (reason: string) => Promise<boolean>
}

/** Confirms an activate / suspend / archive style change with an audited reason. */
export function StatusChangeDialog({ request, onClose }: { request: StatusChangeRequest | null; onClose: () => void }) {
  return (
    <ConfirmDialog
      open={request !== null}
      onOpenChange={(open) => !open && onClose()}
      title={request?.title ?? ""}
      description={request?.description ?? ""}
      confirmLabel={request?.confirmLabel ?? "Confirm"}
      destructive={request?.destructive}
      reasonLabel={request?.requireReason === false ? undefined : "Reason"}
      onConfirm={(reason) => request?.run(reason) ?? Promise.resolve(false)}
    />
  )
}
