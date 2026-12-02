import { useEffect, useMemo, useRef } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ImageUp, ImageOff } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { formatDateTime } from "@/lib/format"
import { ACCEPTED_IMAGE_TYPES, prepareKycImage } from "@/lib/image-prep"
import { apiErrorOf, unwrap } from "@/lib/query-client"
import type { ApiError } from "@/src/services/api-client"
import { customerAccountsService as api, DOCUMENT_LABELS, type DocumentKind, type KycDocument } from "@/src/services/customer-accounts.service"
import { queryKeys } from "@/src/services/query-keys"

const KINDS: DocumentKind[] = ["id_front", "id_back", "passport_photo"]

/**
 * Loads a protected image once per document (documents never change; a
 * replacement is a new document). Identity images are dropped from memory a
 * minute after they are no longer displayed. Returns undefined while
 * loading and null when unavailable.
 */
function useImage(customerId: string, document?: KycDocument) {
  const query = useQuery({
    queryKey: queryKeys.customers.documentImage(customerId, document?.id ?? ""),
    queryFn: async () => {
      const blob = await api.documentImage(customerId, document?.id ?? "")
      if (!blob) throw new Error("Image unavailable")
      return blob
    },
    enabled: Boolean(document),
    staleTime: Infinity,
    gcTime: 60_000,
  })
  const url = useMemo(() => (query.data ? URL.createObjectURL(query.data) : null), [query.data])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  if (!document) return undefined
  return url ?? (query.isError ? null : undefined)
}

function DocumentSlot({
  customerId,
  kind,
  document,
  canUpload,
  onUploaded,
  onError,
}: {
  customerId: string
  kind: DocumentKind
  document?: KycDocument
  canUpload: boolean
  onUploaded: () => void
  onError: (error: ApiError) => boolean
}) {
  const url = useImage(customerId, document)
  const input = useRef<HTMLInputElement>(null)
  const label = DOCUMENT_LABELS[kind]
  const upload = useMutation({
    // Prepared (cropped / resized) in the browser, then validated again by the server.
    mutationFn: async (file: File) => unwrap(api.uploadDocument(customerId, kind, await prepareKycImage(file, kind))),
    onSuccess: () => {
      toast.add({ title: `${label} uploaded`, type: "success" })
      onUploaded()
    },
    onError: (failure) => {
      const apiError = apiErrorOf(failure)
      if (!onError(apiError)) toast.add({ title: `${label} not uploaded`, description: apiError.message, type: "error" })
    },
    onSettled: () => {
      if (input.current) input.current.value = ""
    },
  })
  const busy = upload.isPending

  return (
    <figure className="flex flex-col gap-2">
      <div className={`flex items-center justify-center overflow-hidden rounded-lg border border-border bg-elevated ${kind === "passport_photo" ? "aspect-[35/45]" : "aspect-[85.6/54]"}`}>
        {document ? (
          url === undefined ? (
            <Skeleton className="size-full" />
          ) : url ? (
            <a href={url} target="_blank" rel="noreferrer" className="size-full" aria-label={`Open ${label} full size`}>
              <img src={url} alt={label} className="size-full object-cover" />
            </a>
          ) : (
            <span className="p-2 text-center text-xs text-muted-foreground">Image unavailable</span>
          )
        ) : (
          <ImageOff aria-hidden="true" className="size-6 text-muted-foreground" />
        )}
      </div>
      <figcaption className="text-xs">
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">
          {document ? `${document.uploadedByName ?? "Staff"} · ${formatDateTime(Date.parse(document.uploadedAt))}` : "Not uploaded"}
        </span>
      </figcaption>
      {canUpload && (
        <>
          <input
            ref={input}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            capture={kind === "passport_photo" ? "user" : "environment"}
            className="sr-only"
            id={`kyc-${kind}`}
            onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
            disabled={busy}
          />
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Spinner aria-hidden="true" /> : <ImageUp aria-hidden="true" />}
            {document ? "Replace" : "Upload"}
          </Button>
        </>
      )}
    </figure>
  )
}

/**
 * Ghana Card (front and back) and passport photograph for one customer.
 * Bank Officers upload (camera or file); Administrators and Officers view.
 * Images are fetched through the API with the session; nothing is public.
 */
export function KycDocuments({
  customerId,
  documents,
  canUpload,
  onUploaded,
  onError,
}: {
  customerId: string
  documents: KycDocument[]
  canUpload: boolean
  onUploaded: () => void
  onError: (error: ApiError) => boolean
}) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {KINDS.map((kind) => (
        <DocumentSlot
          key={kind}
          customerId={customerId}
          kind={kind}
          document={documents.find((d) => d.kind === kind)}
          canUpload={canUpload}
          onUploaded={onUploaded}
          onError={onError}
        />
      ))}
    </div>
  )
}
