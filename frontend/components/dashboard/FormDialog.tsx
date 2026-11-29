import type { FormEvent, ReactNode } from "react"
import { CircleAlert } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/**
 * Modal form shell: accessible title/description, scrollable body on small
 * screens, a form-level error and a submit button that shows progress.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  pendingLabel = "Saving…",
  pending,
  error,
  onSubmit,
  children,
  size = "default",
  submitVariant = "default",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  submitLabel: string
  pendingLabel?: string
  pending: boolean
  error?: string | null
  onSubmit: () => void
  children: ReactNode
  size?: "default" | "lg"
  submitVariant?: "default" | "destructive"
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pending) onSubmit()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className={cn("max-h-[calc(100svh-2rem)] gap-0 overflow-hidden p-0", size === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg")}>
        <form onSubmit={handleSubmit} noValidate className="flex max-h-[calc(100svh-2rem)] flex-col">
          <DialogHeader className="border-b border-border px-5 pt-5 pb-4">
            <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            {error && (
              <Alert variant="destructive" role="alert">
                <CircleAlert aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {children}
          </div>
          <DialogFooter className="m-0 rounded-none px-5 py-4">
            <Button type="button" variant="secondary" size="lg" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" size="lg" variant={submitVariant} disabled={pending}>
              {pending && <Spinner aria-hidden="true" />}
              {pending ? pendingLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
