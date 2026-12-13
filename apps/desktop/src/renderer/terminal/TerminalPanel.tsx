import "@xterm/xterm/css/xterm.css"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import { type CSSProperties, useCallback, useEffect, useId, useRef, useState } from "react"
import type { ShellEvent } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"

/** How the panel shares the right column with the artifact panel: beside it, hidden to a bar, or in its place. */
export type TerminalLayout = "normal" | "hidden" | "maximized"

type PanelTab = "terminal" | "problems"

interface OpenShell {
  readonly id: string
  readonly number: number
}

/** The size a shell starts at, before its view measures itself and resizes it. */
const START_SIZE = { cols: 80, rows: 12 }

/** ⌃` (Control and the backquote key), on every keyboard layout that has the key. */
const isToggle = (event: KeyboardEvent) => event.ctrlKey && !event.metaKey && (event.code === "Backquote" || event.key === "`")

/**
 * The terminal panel (spec #50, ticket #65), in the Chat screen's right column under the artifact
 * panel: tabs Terminal and Problems, several shells that main starts in the project's root, hide,
 * maximize and ⌃`. Shells live in main while the window is open, so the panel shows the ones still
 * open when it mounts again.
 */
export function TerminalPanel({ layout, onLayout }: { layout: TerminalLayout; onLayout: (layout: TerminalLayout) => void }) {
  const bridge = useBridge()
  const project = useProject()
  const [tab, setTab] = useState<PanelTab>("terminal")
  const [shells, setShells] = useState<readonly OpenShell[]>([])
  const [active, setActive] = useState<string>()
  const [error, setError] = useState<string>()
  const ids = useId()

  useEffect(() => {
    let live = true
    const off = bridge.on("shellEvent", (event) => {
      if (event.kind !== "exit") return
      setShells((open) => open.filter((shell) => shell.id !== event.shell))
    })
    void bridge
      .shells(project)
      .then((open) => {
        if (!live) return
        setShells(open.map(({ id, number }) => ({ id, number })))
        setActive((current) => current ?? open.at(-1)?.id)
      })
      .catch(() => {})
    return () => {
      live = false
      off()
    }
  }, [bridge, project])

  const openShell = useCallback(async () => {
    setError(undefined)
    setTab("terminal")
    try {
      const shell = await bridge.shellOpen({ project, size: START_SIZE })
      setShells((open) => [...open, { id: shell.id, number: shell.number }])
      setActive(shell.id)
    } catch (e) {
      setError(t("terminal.openFailed", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }, [bridge, project])

  const closeShell = (id: string) => {
    const at = shells.findIndex((shell) => shell.id === id)
    const rest = shells.filter((shell) => shell.id !== id)
    setShells(rest)
    if (active === id) setActive((rest[at] ?? rest[at - 1])?.id)
    void bridge.shellClose(id).catch(() => {})
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isToggle(event)) return
      event.preventDefault()
      if (layout !== "hidden") return onLayout("hidden")
      onLayout("normal")
      if (shells.length === 0) void openShell()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [layout, onLayout, shells.length, openShell])

  const shown = shells.some((shell) => shell.id === active) ? active : shells.at(-1)?.id
  const tabId = (name: string) => `${ids}-${name}`

  return (
    <section
      aria-label={t("terminal.panel.label")}
      style={{
        flex: layout === "hidden" ? "0 0 auto" : 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        borderTop: layout === "maximized" ? undefined : `1px solid ${colors.border}`
      }}
    >
      <div style={bar}>
        {layout === "hidden" ? (
          <span style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}>{t("terminal.tab.terminal")}</span>
        ) : (
          <div role="tablist" aria-label={t("terminal.panel.tabs")} style={{ flex: 1, display: "flex", gap: 4 }}>
            {(["terminal", "problems"] as const).map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                id={tabId(name)}
                aria-selected={tab === name}
                aria-controls={tabId(`${name}-panel`)}
                onClick={() => setTab(name)}
                style={tabStyle(tab === name)}
              >
                {t(name === "terminal" ? "terminal.tab.terminal" : "terminal.tab.problems")}
              </button>
            ))}
          </div>
        )}
        {layout === "hidden" ? (
          <button type="button" onClick={() => onLayout("normal")} title={t("terminal.shortcut")} style={iconButton}>
            {t("terminal.show")}
          </button>
        ) : (
          <>
            <button type="button" onClick={() => onLayout(layout === "maximized" ? "normal" : "maximized")} style={iconButton}>
              {t(layout === "maximized" ? "terminal.restore" : "terminal.maximize")}
            </button>
            <button type="button" onClick={() => onLayout("hidden")} title={t("terminal.shortcut")} style={iconButton}>
              {t("terminal.hide")}
            </button>
          </>
        )}
      </div>
      {layout === "hidden" ? null : tab === "problems" ? (
        <div role="tabpanel" id={tabId("problems-panel")} aria-labelledby={tabId("problems")} style={{ padding: 16 }}>
          <p style={note}>{t("terminal.problems.empty")}</p>
        </div>
      ) : (
        <div
          role="tabpanel"
          id={tabId("terminal-panel")}
          aria-labelledby={tabId("terminal")}
          style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
        >
          <div style={{ ...bar, borderBottom: `1px solid ${colors.border}` }}>
            {shells.length > 0 ? (
              <div role="tablist" aria-label={t("terminal.shells.label")} style={{ display: "flex", gap: 4, overflow: "auto" }}>
                {shells.map((shell) => (
                  <span key={shell.id} style={{ display: "inline-flex", alignItems: "center" }}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shell.id === shown}
                      onClick={() => setActive(shell.id)}
                      style={tabStyle(shell.id === shown)}
                    >
                      {t("terminal.shell", { number: shell.number })}
                    </button>
                    <button
                      type="button"
                      aria-label={t("terminal.shell.close", { number: shell.number })}
                      onClick={() => closeShell(shell.id)}
                      style={closeButton}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <button type="button" onClick={() => void openShell()} style={{ ...secondaryButton(), marginLeft: "auto" }}>
              {t("terminal.new")}
            </button>
          </div>
          {error ? (
            <p role="alert" style={{ ...note, padding: "8px 12px" }}>
              {error}
            </p>
          ) : null}
          {shells.length === 0 ? <p style={{ ...note, padding: 16 }}>{t("terminal.none")}</p> : null}
          {shells.map((shell) => (
            <ShellScreen key={shell.id} project={project} id={shell.id} active={shell.id === shown} />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * One shell's xterm.js view. It listens before it asks main for the shell's recent output, then
 * writes only what comes after: `end` counts every character the shell sent, so nothing shows twice
 * and nothing is lost when the view mounts after the shell started.
 */
function ShellScreen({ project, id, active }: { project: string; id: string; active: boolean }) {
  const bridge = useBridge()
  const host = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon>(undefined)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const term = new Terminal({
      ...START_SIZE,
      fontFamily: fonts.mono,
      fontSize: 12,
      cursorBlink: true,
      theme: { background: colors.canvas, foreground: colors.text }
    })
    const fitter = new FitAddon()
    term.loadAddon(fitter)
    term.open(element)
    fit.current = fitter

    let end: number | undefined
    const early: ShellEvent[] = []
    const take = (data: string, upTo: number) => {
      if (end === undefined || upTo <= end) return
      term.write(data.slice(Math.max(0, data.length - (upTo - end))))
      end = upTo
    }
    const off = bridge.on("shellEvent", (event) => {
      if (event.kind !== "output" || event.shell !== id) return
      if (end === undefined) early.push(event)
      else take(event.data, event.end)
    })
    void bridge
      .shells(project)
      .catch(() => [])
      .then((open) => {
        const self = open.find((shell) => shell.id === id)
        term.write(self?.output ?? "")
        end = self?.end ?? 0
        for (const event of early) if (event.kind === "output") take(event.data, event.end)
      })
    const typed = term.onData((data) => void bridge.shellInput({ shell: id, data }).catch(() => {}))
    const resized = term.onResize((size) => void bridge.shellResize({ shell: id, size }).catch(() => {}))
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => fitter.fit())
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      off()
      typed.dispose()
      resized.dispose()
      term.dispose()
      fit.current = undefined
    }
  }, [bridge, project, id])

  useEffect(() => {
    if (active) fit.current?.fit()
  }, [active])

  return (
    <div
      ref={host}
      hidden={!active}
      style={{ flex: 1, minHeight: 0, padding: 8, background: colors.canvas, display: active ? "block" : "none" }}
    />
  )
}

const bar: CSSProperties = { display: "flex", alignItems: "center", gap: 8, padding: "4px 8px", minHeight: target + 8 }
const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const iconButton: CSSProperties = { ...secondaryButton(), fontSize: 12.5, padding: "0 10px" }
const closeButton: CSSProperties = {
  minWidth: target,
  minHeight: target,
  border: "none",
  background: "transparent",
  color: colors.textMuted,
  cursor: "pointer",
  font: "inherit",
  borderRadius: radius.control
}

function tabStyle(selected: boolean): CSSProperties {
  return {
    minHeight: target,
    padding: "0 10px",
    border: "none",
    borderRadius: radius.control,
    background: selected ? colors.raised : "transparent",
    color: selected ? colors.text : colors.textMuted,
    cursor: "pointer",
    font: "inherit",
    fontSize: 12.5
  }
}
