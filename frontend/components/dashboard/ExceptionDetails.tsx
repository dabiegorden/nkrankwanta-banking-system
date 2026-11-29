import { useState, type ReactNode } from "react"
import { MessageSquarePlus } from "lucide-react"

import { DetailList } from "@/components/dashboard/DetailList"
import { TextareaField } from "@/components/dashboard/FormFields"
import { useEntityRoute } from "@/components/dashboard/portal"
import { SimpleList } from "@/components/dashboard/RecordList"
import { RecordLink } from "@/components/dashboard/RecordLink"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBankingAction } from "@/hooks/use-banking-action"
import { ENTITY_TYPE } from "@/lib/banking-labels"
import { userName } from "@/lib/banking-selectors"
import { formatDateTime } from "@/lib/format"
import type { BankingDataset, ExceptionCase } from "@/src/types/banking.types"

/**
 * Exception summary, investigation notes and history. `canAddNote` reflects
 * the viewer's standing; the service enforces the same rule.
 */
export function ExceptionDetails({ data, exception: e, canAddNote, notice }: { data: BankingDataset; exception: ExceptionCase; canAddNote: boolean; notice?: ReactNode }) {
  const { pending, run } = useBankingAction()
  const [note, setNote] = useState("")
  const [noteError, setNoteError] = useState<string | undefined>()
  const route = useEntityRoute(e.entityType)

  async function addNote() {
    const result = await run((s) => s.addExceptionNote(e.id, note), "Investigation note added", { toastError: false })
    if (result.ok) {
      setNote("")
      setNoteError(undefined)
    } else setNoteError(result.error.fields?.note ?? result.error.message)
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm leading-relaxed break-words text-subtle-foreground">{e.description}</p>
      {notice}
      <DetailList
        items={[
          { label: "Related record", value: <RecordLink to={route} id={e.entityId}>{`${ENTITY_TYPE[e.entityType]} ${e.entityId}`}</RecordLink> },
          { label: "Raised", value: formatDateTime(e.createdAt) },
          { label: "Assigned to", value: e.assignedTo ? userName(data, e.assignedTo) : "Unassigned" },
          { label: "Resolution", value: e.resolution ?? "Not resolved" },
        ]}
      />
      <section>
        <h3 className="mb-2 text-sm font-semibold">Investigation notes ({e.notes.length})</h3>
        <SimpleList
          empty="No notes yet."
          items={e.notes.map((n) => ({ key: n.id, primary: <span className="text-sm whitespace-normal">{n.text}</span>, secondary: `${userName(data, n.authorId)} · ${formatDateTime(n.at)}` }))}
        />
        {canAddNote && (
          <form
            className="mt-3 flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (!pending) void addNote()
            }}
          >
            <TextareaField label="Add investigation note" value={note} maxLength={500} onChange={(ev) => setNote(ev.target.value)} error={noteError} />
            <Button type="submit" variant="secondary" className="self-end" disabled={pending || !note.trim()}>
              {pending ? <Spinner aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />} Add note
            </Button>
          </form>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">History</h3>
        <ol className="flex flex-col gap-3 border-l border-border pl-4">
          {[...e.history].reverse().map((h, i) => (
            <li key={`${h.at}-${i}`} className="relative">
              <span aria-hidden="true" className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary" />
              <p className="text-sm font-medium">{h.action}</p>
              <p className="text-xs break-words text-muted-foreground">
                {userName(data, h.actorId)} · {formatDateTime(h.at)}
                {h.detail ? ` · ${h.detail}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
