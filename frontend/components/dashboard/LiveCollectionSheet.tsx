import { useQuery } from "@tanstack/react-query"
import { Printer } from "lucide-react"

import { AcknowledgmentDocument, AcknowledgmentPrintCopy } from "@/components/collector/AcknowledgmentDocument"
import { DetailList } from "@/components/dashboard/DetailList"
import { DetailSheet } from "@/components/dashboard/DetailSheet"
import { StatusBadge } from "@/components/dashboard/StatusBadge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { COLLECTION_METHOD, TRANSACTION_STATUS, TRANSACTION_TYPE } from "@/lib/banking-labels"
import { formatDateTime, formatGhs } from "@/lib/format"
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

/** Read-only collection panel for every role that may see the record. No approval controls exist in this phase. */
export function LiveCollectionSheet({ collectionId, onClose, showAcknowledgment = true }: { collectionId: string | null; onClose: () => void; showAcknowledgment?: boolean }) {
  const query = useQuery({ queryKey: queryKeys.field.collection(collectionId ?? ""), queryFn: () => unwrap(api.getCollection(collectionId!)), enabled: Boolean(collectionId) })
  const c = query.data?.collection
  return (
    <DetailSheet
      open={Boolean(collectionId)}
      onClose={onClose}
      title={c ? `Collection ${c.reference}` : "Collection"}
      description="Submitted for independent verification. Pending amounts are not credited and do not change any balance."
      badges={c && <StatusBadge status={TRANSACTION_STATUS[c.status]} />}
    >
      {query.isError && (
        <Alert variant="destructive">
          <AlertTitle>The collection could not be loaded</AlertTitle>
          <AlertDescription>{apiErrorOf(query.error).message}</AlertDescription>
        </Alert>
      )}
      {!c && !query.isError && <Skeleton role="status" aria-label="Loading collection" className="h-60 w-full" />}
      {c && (
        <div className="flex flex-col gap-5">
          <DetailList
            items={[
              { label: "Amount submitted", value: <span className="font-heading text-lg font-bold tabular-nums">{formatGhs(c.amountPesewas)}</span> },
              { label: "Status", value: TRANSACTION_STATUS[c.status].label },
              { label: "Customer", value: c.customerName ? `${c.customerName} (${c.customerReference})` : "—" },
              { label: "Account", value: c.accountNumberMasked },
              { label: "Type", value: TRANSACTION_TYPE[c.type] },
              { label: "Method", value: COLLECTION_METHOD[c.collectionMethod] },
              { label: "Collected (reported)", value: formatDateTime(Date.parse(c.collectedAt)) },
              { label: "Received by the bank", value: formatDateTime(Date.parse(c.submittedAt)) },
              { label: "Collector", value: c.collectorName ?? "—" },
              { label: "Field visit", value: [c.assignmentReference, c.visitReference].filter(Boolean).join(" · ") || "—" },
              ...(c.notes ? [{ label: "Notes", value: c.notes, wide: true }] : []),
            ]}
          />
          <p role="note" className="rounded-md border border-info/35 bg-info/10 px-3 py-2 text-sm">
            {c.message}
          </p>
          {showAcknowledgment && <LiveAcknowledgment collectionId={c.id} />}
        </div>
      )}
    </DetailSheet>
  )
}
