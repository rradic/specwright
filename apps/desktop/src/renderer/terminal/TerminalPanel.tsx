import "@xterm/xterm/css/xterm.css"
import { FitAddon } from "@xterm/addon-fit"
import { type IMarker, Terminal } from "@xterm/xterm"
import { type CSSProperties, useCallback, useEffect, useId, useRef, useState } from "react"
import type { ShellEvent, ShellOutput, ShellView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { type TerminalChip, useComposerInbox } from "../chat/composerInbox"
import { useProject } from "../data/ProjectData"
import { useProblems } from "../data/problems"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { Problems } from "./Problems"

/** How the panel shares the right column with the artifact panel: beside it, hidden to a bar, or in its place. */
export type TerminalLayout = "normal" | "hidden" | "maximized"

type PanelTab = "terminal" | "problems"

/** An open shell: its tab number and what it had sent when the panel first learned of it. */
type OpenShell = ShellView
type OpenShells = readonly OpenShell[]

/** A map from shell to the output its view has not claimed yet. */
const noOutputYet = (): Map<string, ShellEvent[]> => new Map()

/** The size a shell starts at, before its view measures itself and resizes it. */
export const START_SIZE = { cols: 80, rows: 12 }

/** ⌃` (Control and the backquote key), on every keyboard layout that has the key. */
const isToggle = (event: KeyboardEvent) => event.ctrlKey && !event.metaKey && (event.code === "Backquote" || event.key === "`")

interface TerminalPanelProps {
  readonly layout: TerminalLayout
  readonly onLayout: (layout: TerminalLayout) => void
  /** The active session, whose composer ⌘I fills. */
  readonly session: string | undefined
}

/** ⌘I: ask the agent about the shell's output (#66). */
const isAsk = (event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; key: string }) =>
  event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "i"

/** The chip ⌘I attaches for what main gave of a shell. */
function outputChip(number: number, output: ShellOutput): TerminalChip {
  if (output.source === "lines") return { kind: "terminal", label: t("terminal.ask.lines", { number }), text: output.text }
  const { command, exitCode, text } = output
  return {
    kind: "terminal",
    label: t("terminal.ask.command", { number, command }),
    text,
    command,
    ...(exitCode === undefined ? {} : { exitCode })
  }
}

/**
 * The terminal panel (spec #50, ticket #65), in the Chat screen's right column under the artifact
 * panel: tabs Terminal and Problems (with its count, #67), several shells that main starts in the project's root, hide,
 * maximize and ⌃`. Shells live in main while the window is open, so the panel shows the ones still
 * open when it mounts again. On zsh and bash each command is a block with its exit status and
 * duration (#66); ⌘I puts the selection, else the shell's last command's output (else its last
 * lines), in the active session's composer as an attachment, unsent.
 */
export function TerminalPanel({ layout, onLayout, session }: TerminalPanelProps) {
  const bridge = useBridge()
  const project = useProject()
  const [tab, setTab] = useState<PanelTab>("terminal")
  const { data: problems = [], error: problemsError } = useProblems(project)
  const [shells, setShells] = useState<OpenShells>([])
  const [active, setActive] = useState<string>()
  const [error, setError] = useState<string>()
  const ids = useId()
  // Output of shells whose view has not mounted yet, so none is lost between learning of a shell and showing it.
  const unclaimed = useRef(noOutputYet())
  // Each shell view's current selection, for ⌘I.
  const selections = useRef(new Map<string, () => string>())
  const claimMissed = (id: string) => {
    const missed = unclaimed.current.get(id) ?? []
    unclaimed.current.delete(id)
    return missed
  }

  useEffect(() => {
    let live = true
    const off = bridge.on("shellEvent", (event) => {
      if (event.kind === "output") unclaimed.current.get(event.shell)?.push(event)
      if (event.kind !== "exit") return
      unclaimed.current.delete(event.shell)
      setShells((open) => open.filter((shell) => shell.id !== event.shell))
    })
    void bridge
      .shells(project)
      .then((open) => {
        if (!live) return
        for (const shell of open) unclaimed.current.set(shell.id, [])
        setShells(open)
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
      unclaimed.current.set(shell.id, [])
      setShells((open) => [...open, shell])
      setActive(shell.id)
    } catch (e) {
      setError(t("terminal.openFailed", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }, [bridge, project])

  const closeShell = (id: string) => {
    const at = shells.findIndex((shell) => shell.id === id)
    const rest = shells.filter((shell) => shell.id !== id)
    unclaimed.current.delete(id)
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
    // Capture phase: xterm.js stops the key events it handles in its focused textarea before they bubble.
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [layout, onLayout, shells.length, openShell])

  const visible = layout !== "hidden" && tab === "terminal"
  const shown = shells.some((shell) => shell.id === active) ? active : shells.at(-1)?.id

  const ask = async () => {
    const shell = shells.find((s) => s.id === shown)
    if (shell === undefined) return
    if (session === undefined) return setError(t("terminal.ask.noSession"))
    setError(undefined)
    const selected = selections.current.get(shell.id)?.() ?? ""
    try {
      const output = selected === "" ? await bridge.shellOutput(shell.id) : ({ source: "selection", text: selected } as const)
      if (output === undefined) return setError(t("terminal.ask.nothing"))
      useComposerInbox
        .getState()
        .put(
          session,
          output.source === "selection"
            ? { kind: "terminal", label: t("terminal.ask.selection", { number: shell.number }), text: output.text }
            : outputChip(shell.number, output)
        )
    } catch (e) {
      setError(t("terminal.ask.failed", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }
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
                {name === "terminal"
                  ? t("terminal.tab.terminal")
                  : problems.length === 0
                    ? t("terminal.tab.problems")
                    : t("terminal.tab.problemsCount", { count: problems.length })}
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
      {layout === "hidden" || tab !== "problems" ? null : (
        <div role="tabpanel" id={tabId("problems-panel")} aria-labelledby={tabId("problems")} style={{ padding: 16 }}>
          {problemsError ? (
            <p role="alert" style={note}>
              {t("terminal.problems.notRead", { reason: reasonOf(problemsError) })}
            </p>
          ) : (
            <Problems project={project} problems={problems} />
          )}
        </div>
      )}
      {/* Always mounted, only hidden: a shell's view keeps its scrollback, so it never asks main for it again. */}
      <div
        role="tabpanel"
        id={tabId("terminal-panel")}
        aria-labelledby={tabId("terminal")}
        hidden={!visible}
        // Capture phase: ⌘I is the panel's, before xterm's textarea takes the key.
        onKeyDownCapture={(event) => {
          if (!isAsk(event)) return
          event.preventDefault()
          event.stopPropagation()
          void ask()
        }}
        style={{ flex: 1, minHeight: 0, display: visible ? "flex" : "none", flexDirection: "column" }}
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
        {/* A command Specwright typed but never runs (#68): the user reads it and decides. */}
        {shells.find((shell) => shell.id === shown)?.prepared === undefined ? null : (
          <p style={{ ...note, padding: "6px 12px", borderBottom: `1px solid ${colors.border}` }}>{t("terminal.prepared")}</p>
        )}
        {shells.map((shell) => (
          <ShellScreen
            key={shell.id}
            initial={shell}
            claim={() => claimMissed(shell.id)}
            active={visible && shell.id === shown}
            onInput={() =>
              setShells((open) =>
                open.map((one) => (one.id === shell.id && one.prepared !== undefined ? { ...one, prepared: undefined } : one))
              )
            }
            selections={selections.current}
          />
        ))}
      </div>
    </section>
  )
}

/**
 * One shell's xterm.js view. It listens before it asks main for the shell's recent output, then
 * writes only what comes after: `end` counts every character the shell sent, so nothing shows twice
 * and nothing is lost when the view mounts after the shell started.
 */
function ShellScreen({
  initial,
  claim,
  active,
  onInput,
  selections
}: {
  initial: ShellView
  claim: () => readonly ShellEvent[]
  active: boolean
  /** The user typed in the shell. */
  onInput: () => void
  /** Where the view says how to read its selection, for ⌘I. */
  selections: Map<string, () => string>
}) {
  const { id } = initial
  // What the shell had sent when its view mounted; later output comes as events.
  const first = useRef(initial)
  const claimMissed = useRef(claim)
  const input = useRef(onInput)
  input.current = onInput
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
      theme: { background: colors.canvas, foreground: colors.text },
      // Decorations, which draw the command blocks, are xterm's proposed API.
      allowProposedApi: true
    })
    const fitter = new FitAddon()
    term.loadAddon(fitter)
    term.open(element)
    fit.current = fitter
    const blocks = drawCommandBlocks(term)
    selections.set(id, () => term.getSelection())

    let end = first.current.end
    const take = (data: string, upTo: number) => {
      if (upTo <= end) return
      term.write(data.slice(Math.max(0, data.length - (upTo - end))))
      end = upTo
    }
    const off = bridge.on("shellEvent", (event) => {
      if (event.kind !== "output" || event.shell !== id) return
      take(event.data, event.end)
    })
    term.write(first.current.output)
    // Output that came between the panel learning of the shell and this view mounting.
    for (const event of claimMissed.current()) if (event.kind === "output") take(event.data, event.end)
    const typed = term.onData((data) => {
      input.current()
      void bridge.shellInput({ shell: id, data }).catch(() => {})
    })
    const resized = term.onResize((size) => void bridge.shellResize({ shell: id, size }).catch(() => {}))
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => fitter.fit())
    observer?.observe(element)
    return () => {
      selections.delete(id)
      blocks.dispose()
      observer?.disconnect()
      off()
      typed.dispose()
      resized.dispose()
      term.dispose()
      fit.current = undefined
    }
  }, [bridge, id, selections])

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

/**
 * Draws each command a shell marks (OSC 133, #66) as a block: a rule above its prompt and, at its
 * right, its exit status and duration, which main adds to the command's end mark. A shell without
 * integration prints no marks and stays a plain terminal.
 */
function drawCommandBlocks(term: Terminal) {
  let prompt: IMarker | undefined
  let running: IMarker | undefined
  return term.parser.registerOscHandler(133, (data) => {
    const [kind, ...params] = data.split(";")
    if (kind === "A") prompt = term.registerMarker(0)
    if (kind === "C") {
      running = prompt ?? term.registerMarker(0)
      prompt = undefined
    }
    if (kind === "D" && running !== undefined) {
      const marker = running
      running = undefined
      const code = params.find((p) => /^-?\d+$/.test(p))
      const ms = Number(params.find((p) => p.startsWith("duration="))?.slice("duration=".length))
      const label = blockLabel(code === undefined ? undefined : Number(code), Number.isFinite(ms) ? ms : undefined)
      const color = colors.textMuted
      term.registerDecoration({ marker, width: term.cols })?.onRender((element) => {
        element.textContent = label
        Object.assign(element.style, {
          borderTop: `1px solid ${colors.border}`,
          color,
          fontSize: "11px",
          textAlign: "right",
          pointerEvents: "none"
        })
      })
    }
    return true
  })
}

/** A block's status, with its shape as well as its colour (Screens 2): ✓ and the time, or ✗, the exit code and the time. */
function blockLabel(code: number | undefined, ms: number | undefined): string {
  const duration = ms === undefined ? "" : commandDuration(ms)
  if (code === undefined) return t("terminal.block.ended", { duration })
  if (code === 0) return t("terminal.block.ok", { duration })
  return t("terminal.block.failed", { code, duration })
}

/** How long a command ran: tenths of a second under ten seconds, then seconds, then minutes and seconds. */
function commandDuration(ms: number): string {
  if (ms < 10_000) return t("terminal.duration.seconds", { seconds: (ms / 1000).toFixed(1) })
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return t("terminal.duration.seconds", { seconds })
  return t("terminal.duration.minutes", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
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
