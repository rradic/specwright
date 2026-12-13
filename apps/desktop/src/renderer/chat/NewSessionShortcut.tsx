import { useEffect, useRef, useState } from "react"
import { colors } from "../theme/tokens"
import { useNewSession } from "./newSession"

/** ⌘N, and only that: not with Ctrl, Alt or Shift. */
const isNew = (e: KeyboardEvent) => e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "n"

/**
 * ⌘N starts a session from any screen of the project's window (ticket #59), not only the Chat
 * screen. It shows a notice when the session could not be made.
 */
export function NewSessionShortcut() {
  const start = useNewSession()
  const [notice, setNotice] = useState<string>()
  const startRef = useRef(start)
  startRef.current = start

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isNew(e)) return
      e.preventDefault()
      void startRef.current().then(setNotice)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  if (!notice) return null
  return (
    <p role="alert" style={{ margin: 0, padding: "6px 12px", fontSize: 13, color: colors.textMuted }}>
      {notice}
    </p>
  )
}
