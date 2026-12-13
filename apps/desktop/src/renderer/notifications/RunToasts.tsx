import { useEffect, useId, useState } from "react"
import type { RunNotification } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"

/** Opens the lane's Build tab and shows the Build screen in it, as "Build in background" does. */
function openBuild(spec: number): void {
  const ui = useUiStore.getState()
  ui.openTab({ kind: "run", ref: String(spec) })
  useUiStore.getState().setActiveScreen("build")
}

/**
 * Run notifications in the project's window (spec #50, #56): main sends one here as a toast while
 * the window is focused (an OS notification otherwise), and a clicked OS notification asks for the
 * lane's Build tab, live or, when the click opened the window, as it loads.
 */
export function RunToasts({ project }: { project: string }) {
  const bridge = useBridge()
  const [toasts, setToasts] = useState<readonly (RunNotification & { readonly id: number })[]>([])

  useEffect(() => {
    let live = true
    let next = 0
    const offToast = bridge.on("runNotification", (n) => {
      next += 1
      const id = next
      setToasts((all) => [...all, { ...n, id }])
    })
    const offOpen = bridge.on("openBuild", openBuild)
    void bridge
      .takeBuildToOpen(project)
      .then((spec) => {
        if (live && spec !== null) openBuild(spec)
      })
      .catch(() => {})
    return () => {
      live = false
      offToast()
      offOpen()
    }
  }, [bridge, project])

  if (toasts.length === 0) return null
  const dismiss = (id: number) => setToasts((all) => all.filter((n) => n.id !== id))
  return (
    <section
      aria-label={t("notify.toast.label")}
      style={{ position: "fixed", right: 16, bottom: 40, zIndex: 20, display: "flex", flexDirection: "column", gap: 8, width: 340 }}
    >
      {toasts.map((n) => (
        <Toast
          key={n.id}
          notification={n}
          onOpen={() => {
            dismiss(n.id)
            openBuild(n.spec)
          }}
          onDismiss={() => dismiss(n.id)}
        />
      ))}
    </section>
  )
}

const button = {
  minHeight: target,
  padding: "0 12px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: "transparent",
  color: colors.text,
  font: "inherit",
  fontSize: 12,
  cursor: "pointer"
} as const

function Toast({ notification, onOpen, onDismiss }: { notification: RunNotification; onOpen: () => void; onDismiss: () => void }) {
  const titleId = useId()
  return (
    <div
      role="status"
      aria-labelledby={titleId}
      style={{
        padding: "10px 12px",
        borderRadius: radius.item,
        border: `1px solid ${colors.border}`,
        background: colors.raised,
        color: colors.text,
        fontFamily: fonts.sans,
        display: "flex",
        flexDirection: "column",
        gap: 6
      }}
    >
      <strong id={titleId} style={{ fontSize: 13 }}>
        {notification.title}
      </strong>
      <p style={{ margin: 0, fontSize: 12, color: colors.textMuted, whiteSpace: "pre-wrap" }}>{notification.body}</p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={onDismiss} style={button}>
          {t("notify.toast.dismiss")}
        </button>
        <button type="button" onClick={onOpen} style={{ ...button, color: colors.accent }}>
          {t("notify.toast.open")}
        </button>
      </div>
    </div>
  )
}
