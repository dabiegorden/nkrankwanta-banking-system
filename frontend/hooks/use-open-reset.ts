import { useState } from "react"

/** Runs `reset` when a dialog opens (state adjusted during render, not in an effect). */
export function useOpenReset(open: boolean, reset: () => void) {
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) reset()
  }
}
