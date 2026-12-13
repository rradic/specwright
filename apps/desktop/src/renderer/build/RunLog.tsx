import { filterRunLog, type Gate, LOG_FILTERS, type LogFilter, type RunEvent, type RunLogLine, runLog, type Step } from "@specwright/core"
import { type CSSProperties, useEffect, useMemo, useState } from "react"
import type { OutputBlock } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { secondary } from "./buttons"
import { reasonLabel } from "./Steering"

/**
 * The Build screen's right column (spec #50, ticket #53): the run log, one line per run event and
 * worker output block (time, kind, ticket, message), with its filters, "Only selected worker",
 * "Export .log" and a "Live" marker while the run is live.
 */
export function RunLog({
  spec,
  run,
  lane,
  live,
  events,
  blocks,
  selected,
  testsRequest = 0
}: {
  spec: number
  run: string
  lane: string | undefined
  live: boolean
  events: readonly RunEvent[]
  blocks: readonly OutputBlock[]
  selected: number | undefined
  /** Counts the times Problems asked for a gate's output (#67): each one turns the Tests filter on. */
  testsRequest?: number
}) {
  const [filter, setFilter] = useState<LogFilter>("all")
  useEffect(() => {
    if (testsRequest > 0) setFilter("tests")
  }, [testsRequest])
  const [onlySelected, setOnlySelected] = useState(false)
  const lines = useMemo(() => runLog(events, blocks), [events, blocks])
  const shown = filterRunLog(lines, filter, onlySelected ? (selected ?? 0) : undefined)
  return (
    <section
      aria-label={t("build.log.label")}
      style={{
        width: 360,
        flex: "0 0 auto",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        borderLeft: `1px solid ${colors.border}`
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderBottom: `1px solid ${colors.border}` }}>
        <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{t("build.log.label")}</h2>
        {live ? <LiveMarker /> : null}
        <Export spec={spec} run={run} lane={lane} />
      </header>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, padding: "8px 12px" }}>
        {LOG_FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} style={filterStyle(filter === f)}>
            {t(filterName[f])}
          </button>
        ))}
        <label style={{ display: "flex", alignItems: "center", gap: 6, minHeight: target, marginLeft: 4, fontSize: 12 }}>
          <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} />
          {t("build.log.onlySelected")}
        </label>
      </div>
      {shown.length === 0 ? <p style={{ ...note, padding: "0 12px" }}>{t("build.log.empty")}</p> : null}
      <ol style={{ flex: 1, minHeight: 0, overflow: "auto", margin: 0, padding: "0 12px 12px", listStyle: "none" }}>
        {shown.map((line, i) => {
          const message = lineMessage(line)
          return (
            <li key={line.seq ?? `n${i}`} data-message={message} style={row}>
              <span style={{ color: colors.textSubtle }}>{time(line.at)}</span>
              <span style={{ color: colors.textMuted }}>{t(kindName(line))}</span>
              <span style={{ color: colors.textMuted }}>{line.ticket === undefined ? "" : t("build.ticket", { ticket: line.ticket })}</span>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{message}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** "Live" with a ring, in text colours: a run being live is not a ticket state (Screens 1). */
function LiveMarker() {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: colors.textMuted }}>
      <span
        aria-hidden="true"
        style={{ width: 8, height: 8, boxSizing: "border-box", borderRadius: "50%", border: `2px solid ${colors.text}` }}
      />
      {t("build.log.live")}
    </span>
  )
}

/** "Export .log": the save dialog, then the engine's export to the chosen path; nothing when cancelled. */
function Export({ spec, run, lane }: { spec: number; run: string; lane: string | undefined }) {
  const project = useProject()
  const bridge = useBridge()
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "saving" } | { kind: "saved"; path: string } | { kind: "failed"; reason: string }
  >({
    kind: "idle"
  })
  const save = async () => {
    setState({ kind: "saving" })
    try {
      const path = await bridge.chooseSavePath({ name: `${lane === undefined ? run : `${lane}-${run}`}.log` })
      if (path === null) {
        setState({ kind: "idle" })
        return
      }
      await bridge.exportRun({ project, spec, run, path })
      setState({ kind: "saved", path })
    } catch (e) {
      setState({ kind: "failed", reason: e instanceof Error ? e.message : String(e) })
    }
  }
  return (
    <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
      {state.kind === "saved" ? <span style={{ ...note, fontSize: 12 }}>{t("build.log.saved", { path: state.path })}</span> : null}
      {state.kind === "failed" ? (
        <span style={{ ...note, fontSize: 12 }}>{t("build.log.exportFailed", { reason: state.reason })}</span>
      ) : null}
      <button type="button" disabled={state.kind === "saving"} onClick={() => void save()} style={secondary}>
        {t(state.kind === "saving" ? "build.log.exporting" : "build.log.export")}
      </button>
    </div>
  )
}

const filterName: Record<LogFilter, MessageKey> = {
  all: "build.log.filter.all",
  agent: "build.log.filter.agent",
  git: "build.log.filter.git",
  tests: "build.log.filter.tests",
  errors: "build.log.filter.errors"
}

const gateName: Record<Gate, MessageKey> = {
  preflight: "build.log.gate.preflight",
  merge: "build.log.gate.merge",
  "lane-end": "build.log.gate.laneEnd"
}

const stepName: Record<Step, MessageKey> = {
  implement: "build.step.implement",
  review: "build.step.review",
  fix: "build.step.fix",
  merge: "build.step.merge"
}

const eventKind: Record<RunEvent["kind"], MessageKey> = {
  "run.start": "build.log.kind.run",
  "run.finish": "build.log.kind.run",
  "tracker.waiting": "build.log.kind.tracker",
  "gate.result": "build.log.kind.gate",
  "round.start": "build.log.kind.round",
  "round.finish": "build.log.kind.round",
  "worker.start": "build.log.kind.worker",
  "step.start": "build.log.kind.step",
  "step.finish": "build.log.kind.step",
  "worker.failed": "build.log.kind.worker",
  "worker.merged": "build.log.kind.git",
  "decision.raised": "build.log.kind.decision",
  "lock.takeover": "build.log.kind.git",
  "instruction.dropped": "build.log.kind.instruction",
  "instruction.delivered": "build.log.kind.instruction"
}

const blockKind: Record<OutputBlock["kind"], MessageKey> = {
  text: "build.log.kind.agent",
  "tool-call": "build.log.kind.tool",
  "tool-result": "build.log.kind.tool",
  "gate-output": "build.log.kind.gate"
}

const kindName = (line: RunLogLine): MessageKey =>
  line.entry.kind === "event" ? eventKind[line.entry.event.kind] : blockKind[line.entry.block.kind]

/** A block's first line: the log shows where it is, the worker pane shows it whole. */
const firstLine = (text: string) => text.split("\n", 1)[0] ?? ""

function lineMessage(line: RunLogLine): string {
  if (line.entry.kind === "block") {
    const block = line.entry.block
    switch (block.kind) {
      case "text":
        return firstLine(block.text)
      case "tool-call":
        return firstLine(`${block.name} ${block.input}`)
      case "tool-result":
        return firstLine(block.output)
      case "gate-output":
        return firstLine(block.chunk)
    }
  }
  const event = line.entry.event
  switch (event.kind) {
    case "run.start":
      return t("build.log.runStart", { spec: event.spec })
    case "run.finish": {
      const ended = t("build.log.runFinish", { reason: t(reasonLabel[event.reason]) })
      const said = event.message === undefined ? ended : t("build.log.withMessage", { text: ended, message: event.message })
      return event.pr === undefined ? said : t("build.log.withPr", { text: said, pr: event.pr })
    }
    case "tracker.waiting":
      return t("build.log.trackerWaiting", { until: time(event.until) })
    case "gate.result":
      return t(event.passed ? "build.log.gatePassed" : "build.log.gateFailed", { gate: t(gateName[event.gate]) })
    case "round.start":
      return t("build.log.roundStart", { round: event.round, tickets: event.tickets.map((n) => `#${n}`).join(", ") })
    case "round.finish":
      return t("build.log.roundFinish", { round: event.round })
    case "worker.start":
      return t("build.log.workerStart")
    case "step.start":
      return t("build.log.stepStart", { step: t(stepName[event.step]) })
    case "step.finish":
      return t("build.log.stepFinish", { step: t(stepName[event.step]) })
    case "worker.failed":
      return t("build.worker.failedBecause", { reason: event.reason })
    case "worker.merged":
      return t("build.log.merged", { commit: event.commit.slice(0, 7) })
    case "decision.raised":
      return t("build.log.decision", { text: event.text })
    case "lock.takeover":
      return t("build.log.lockTakeover", { previous: event.previous, pid: event.pid })
    case "instruction.dropped":
      return t("build.log.instructionDropped", { text: event.text })
    case "instruction.delivered":
      return t("build.log.instructionDelivered", { step: t(stepName[event.step]), text: event.text })
  }
}

const pad = (n: number) => String(n).padStart(2, "0")

/** `HH:MM:SS` in the host's time zone. */
const time = (iso: string) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function filterStyle(on: boolean): CSSProperties {
  return {
    minHeight: target,
    padding: "0 10px",
    borderRadius: radius.control,
    // The chosen filter is a selection: the accent's (Screens 1).
    border: `1px solid ${on ? colors.accent : colors.border}`,
    background: on ? colors.raised : "transparent",
    color: colors.text,
    font: "inherit",
    fontSize: 12,
    cursor: "pointer"
  }
}

const note: CSSProperties = { margin: 0, fontSize: 13, color: colors.textMuted }
const row: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 56px 36px 1fr",
  gap: 8,
  padding: "2px 0",
  fontFamily: fonts.mono,
  fontSize: 11,
  lineHeight: "18px"
}
