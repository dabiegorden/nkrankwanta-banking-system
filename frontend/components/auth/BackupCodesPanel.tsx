import { useState } from "react"
import { Check, Copy, Download, TriangleAlert } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/**
 * Shows freshly generated backup codes once. Codes live only in the parent's
 * component state and are never written to browser storage; copy and the
 * local text-file download are explicit user actions.
 */
export function BackupCodesPanel({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false)
  const text = [
    "Nkrankwanta Community Bank Management System — two-factor backup codes",
    "Each code works once. Store them somewhere safe and private.",
    "",
    ...codes,
  ].join("\n")

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"))
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }))
    const link = document.createElement("a")
    link.href = url
    link.download = "nkb-backup-codes.txt"
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert className="border-warning/40 bg-warning/10 text-warning">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>Save these backup codes now</AlertTitle>
        <AlertDescription>
          They are shown only once. Each code can be used a single time if you lose your authenticator. Never share them,
          including with bank staff.
        </AlertDescription>
      </Alert>
      <ul
        aria-label="Backup codes"
        className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface p-3 font-mono text-sm tracking-wider tabular-nums"
      >
        {codes.map((code) => (
          <li key={code} className="rounded-md bg-elevated px-2 py-1.5 text-center break-all">
            {code}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" variant="secondary" onClick={copy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? "Copied" : "Copy codes"}
        </Button>
        <Button type="button" variant="secondary" onClick={download}>
          <Download aria-hidden="true" />
          Download .txt
        </Button>
      </div>
      <p aria-live="polite" className="sr-only">
        {copied ? "Backup codes copied to the clipboard." : ""}
      </p>
    </div>
  )
}
