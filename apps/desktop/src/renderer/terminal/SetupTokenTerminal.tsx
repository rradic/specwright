import "@xterm/xterm/css/xterm.css"
import { Terminal } from "@xterm/xterm"
import { useEffect, useRef, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius } from "../theme/tokens"

type Run = { readonly kind: "idle" } | { readonly kind: "running" } | { readonly kind: "exited"; readonly code: number }

/**
 * The minimal embedded terminal (spec #35, ticket #43): one xterm.js view over the pty main runs
 * `claude setup-token` in. Keys go to the command; its output comes back over the bridge, where
 * main also captures the token from it.
 */
export function SetupTokenTerminal({ project }: { project: string }) {
  const bridge = useBridge()
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal>(undefined)
  const [run, setRun] = useState<Run>({ kind: "idle" })
  const [error, setError] = useState<string>()

  useEffect(() => {
    const element = host.current
    if (!element) return
    const term = new Terminal({
      cols: 80,
      rows: 14,
      fontFamily: fonts.mono,
      fontSize: 12,
      cursorBlink: true,
      theme: { background: colors.canvas, foreground: colors.text }
    })
    term.open(element)
    terminal.current = term
    const typed = term.onData((data) => void bridge.terminalInput({ project, data }).catch(() => {}))
    const offOutput = bridge.on("terminalOutput", (data) => term.write(data))
    const offExit = bridge.on("terminalExit", (code) => setRun({ kind: "exited", code }))
    return () => {
      typed.dispose()
      offOutput()
      offExit()
      term.dispose()
      terminal.current = undefined
    }
  }, [bridge, project])

  const start = async () => {
    const term = terminal.current
    if (!term) return
    setError(undefined)
    term.reset()
    setRun({ kind: "running" })
    try {
      await bridge.setupTokenStart({ project, size: { cols: term.cols, rows: term.rows } })
      term.focus()
    } catch (e) {
      setRun({ kind: "idle" })
      setError(t("terminal.startFailed", { reason: (e as Error).message }))
    }
  }

  return (
    <section aria-label={t("terminal.label")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          type="button"
          disabled={run.kind === "running"}
          onClick={() => void start()}
          style={secondaryButton(run.kind === "running")}
        >
          {t(run.kind === "idle" ? "terminal.setupToken.run" : "terminal.setupToken.again")}
        </button>
        {run.kind === "exited" ? (
          <span role="status" style={{ fontSize: 12, color: colors.textMuted }}>
            {t("terminal.exited", { code: run.code })}
          </span>
        ) : null}
      </div>
      <div
        ref={host}
        style={{
          padding: 8,
          borderRadius: radius.control,
          border: `1px solid ${colors.border}`,
          background: colors.canvas,
          overflow: "hidden"
        }}
      />
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>
          {error}
        </p>
      ) : null}
    </section>
  )
}
