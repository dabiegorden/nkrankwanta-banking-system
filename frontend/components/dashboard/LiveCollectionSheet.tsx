import { useQuery } from "@tanstack/react-query"
import { Printer } from "lucide-react"

import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import { acknowledgmentDetails, fieldOperationsService as api, INSTITUTION } from "@/src/services/field-operations.service"
import { queryKeys } from "@/src/services/query-keys"

/** Acknowledgment for one submitted collection, with a print-only copy. Never a receipt. */
export function LiveAcknowledgment({ collectionId }: { collectionId: string }) {
  const query = useQuery({ queryKey: queryKeys.field.acknowledgment(collectionId), queryFn: () => unwrap(api.acknowledgment(collectionId)) })
  if (query.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>The acknowledgment could not be loaded</AlertTitle>
        <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
      </Alert>
    )
  if (!query.data) return <Skeleton role="status" aria-label="Loading acknowledgment" className="h-72 w-full" />
  const details = acknowledgmentDetails(query.data.acknowledgment)
  return (
    <div className="flex flex-col gap-3">
      <AcknowledgmentDocument details={details} institution={INSTITUTION} variant="live" />
      <AcknowledgmentPrintCopy details={details} institution={INSTITUTION} variant="live" />
      <Button variant="secondary" onClick={() => window.print()} className="self-start print:hidden">
        <Printer aria-hidden="true" /> Print acknowledgment
      </Button>
    </div>
  )
}
