import {
  type FinishReason,
  type InstructionRefusal,
  laneConflictCommand,
  type RunFinishView,
  type RunWorker,
  runView,
  type Step
} from "@specwright/core"
import { type CSSProperties, useEffect, useId, useState } from "react"
import type { RunSummary } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useBuildPlan, useLaneRuns, usePastRun, useStartRun } from "../data/build"
import { useOverview } from "../data/overview"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { START_SIZE } from "../terminal/TerminalPanel"
import { colors, fonts, radius, statusColors, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"
import { primary, secondary, secondaryOf } from "./buttons"

/**
 * Steering a run from the Build screen and how it ends (spec #50, ticket #55): Stop run with a
 * confirmation, the instruction field and its blocks, the end-of-run banner and the lane's past runs.
 */

/** "Stop run" at the bottom of the left column; it asks first, since it ends every worker. */
export function StopRun({ onStop }: { onStop: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string>()
  const titleId = useId()
  const stop = () => {
    setAsking(false)
    onStop().then(
      () => setError(undefined),
      (e: unknown) => setError(reasonOf(e))
    )
  }
  return (
    <div style={{ padding: 12, borderTop: `1px solid ${colors.border}` }}>
      <button type="button" onClick={() => setAsking(true)} style={{ ...secondary, width: "100%" }}>
        {t("build.stopRun")}
      </button>
      {error ? <p style={{ ...note, marginTop: 6 }}>{t("build.stopRun.failed", { reason: error })}</p> : null}
      {asking ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={(e) => {
            if (e.key === "Escape") setAsking(false)
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 20,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.5)"
          }}
        >
          <div
            style={{ width: 360, padding: 16, borderRadius: radius.item, border: `1px solid ${colors.border}`, background: colors.surface }}
          >
            <h2 id={titleId} style={{ margin: "0 0 8px", fontSize: 15 }}>
              {t("build.stopRun.confirm.title")}
            </h2>
            <p style={{ ...note, marginBottom: 16 }}>{t("build.stopRun.confirm.body")}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              {/* biome-ignore lint/a11y/noAutofocus: the confirmation's safe choice takes the focus. */}
              <button type="button" autoFocus onClick={() => setAsking(false)} style={secondary}>
                {t("build.cancel")}
              </button>
              <button type="button" onClick={stop} style={primary(false)}>
                {t("build.stopRun")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

const refusalText: Record<InstructionRefusal, MessageKey> = {
  "run-ended": "build.instruction.refused.runEnded",
  "not-running": "build.instruction.refused.notRunning",
  merging: "build.instruction.refused.merging"
}

/** The instruction field under the worker's output: disabled with the reason when nothing would read it. */
export function InstructionField({
  ticket,
  refusal,
  onSend
}: {
  ticket: number
  refusal: InstructionRefusal | undefined
  onSend: (text: string) => Promise<void>
}) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string>()
  const reasonId = useId()
  const emptyId = useId()
  const disabled = refusal !== undefined
  const empty = text.trim() === ""
  const send = () => {
    const trimmed = text.trim()
    if (disabled || trimmed === "") return
    setText("")
    onSend(trimmed).then(
      () => setError(undefined),
      (e: unknown) => setError(reasonOf(e))
    )
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
      style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 16px 12px", borderTop: `1px solid ${colors.border}` }}
    >
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <textarea
          aria-label={t("build.instruction.label", { ticket })}
          aria-describedby={disabled ? reasonId : undefined}
          disabled={disabled}
          value={text}
          rows={2}
          placeholder={t("build.instruction.placeholder")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          style={{
            flex: 1,
            resize: "vertical",
            minHeight: target,
            padding: "6px 8px",
            borderRadius: radius.control,
            border: `1px solid ${colors.border}`,
            background: colors.canvas,
            color: disabled ? colors.textSubtle : colors.text,
            font: "inherit",
            fontSize: 13
          }}
        />
        <button
          type="submit"
          disabled={disabled || empty}
          aria-describedby={disabled ? reasonId : empty ? emptyId : undefined}
          style={secondaryOf(disabled || empty)}
        >
          {t("build.instruction.send")}
        </button>
      </div>
      {!disabled && empty ? (
        <p id={emptyId} style={note}>
          {t("build.instruction.emptyReason")}
        </p>
      ) : null}
      {refusal ? (
        <p id={reasonId} style={note}>
          {t(refusalText[refusal], { ticket })}
        </p>
      ) : null}
      {error ? <p style={note}>{t("build.instruction.failed", { reason: error })}</p> : null}
    </form>
  )
}

const stepName: Record<Step, MessageKey> = {
  implement: "build.step.implement",
  review: "build.step.review",
  fix: "build.step.fix",
  merge: "build.step.merge"
}

/** Where a sent instruction stands. */
export type InstructionState =
  | { readonly kind: "queued" }
  | { readonly kind: "delivered"; readonly step: Step }
  | { readonly kind: "dropped" }

/** A sent instruction as a block: its text, and queued, delivered at a step, or dropped. */
export function InstructionCard({ text, state }: { text: string; state: InstructionState }) {
  const outcome =
    state.kind === "queued"
      ? t("build.instruction.queued")
      : state.kind === "delivered"
        ? t("build.instruction.delivered", { step: t(stepName[state.step]) })
        : t("build.instruction.dropped")
  return (
    <article
      aria-label={t("build.instruction.block", { text })}
      style={{ ...card, borderStyle: state.kind === "queued" ? "dashed" : "solid" }}
    >
      <span style={{ fontSize: 12, color: colors.textMuted }}>{outcome}</span>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13 }}>{text}</p>
    </article>
  )
}

/** The outcome's colour, shape and heading: a status colour, never the accent (Screens 1, 2). */
const outcome: Record<FinishReason, { readonly color: string; readonly shape: string; readonly heading: MessageKey }> = {
  done: { color: statusColors.done, shape: "✓", heading: "build.finish.done" },
  "nothing-ready": { color: statusColors.blocked, shape: "‖", heading: "build.finish.nothingReady" },
  "round-cap": { color: statusColors.blocked, shape: "‖", heading: "build.finish.roundCap" },
  stopped: { color: statusColors.blocked, shape: "■", heading: "build.finish.stopped" },
  "rate-limited": { color: statusColors.running, shape: "◷", heading: "build.finish.rateLimited" },
  "lane-conflict": { color: statusColors.failed, shape: "✕", heading: "build.finish.laneConflict" },
  error: { color: statusColors.failed, shape: "✕", heading: "build.finish.error" }
}

/** The end-of-run banner: why the run ended and the one next action that fits. */
export function RunBanner({
  spec,
  lane,
  finish,
  failed
}: {
  spec: number
  /** The run's lane, from its events; absent only before its first event. */
  lane: string | undefined
  finish: RunFinishView
  failed: readonly RunWorker[]
}) {
  const { color, shape, heading } = outcome[finish.reason]
  const until = finish.until === undefined ? undefined : clockTime(finish.until)
  return (
    <section
      role="status"
      aria-label={t("build.finish.label")}
      style={{
        display: "flex",
        gap: 10,
        margin: "12px 16px 0",
        padding: "10px 12px",
        borderRadius: radius.item,
        border: `1px solid ${colors.border}`,
        boxShadow: `inset 3px 0 0 ${color}`,
        background: colors.surface
      }}
    >
      <span aria-hidden="true" style={{ color, fontSize: 14, lineHeight: "20px" }}>
        {shape}
      </span>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        <strong style={{ fontSize: 13 }}>{t(heading, { until: until ?? t("build.finish.rateLimited.later") })}</strong>
        {finish.message ? <p style={{ ...note, whiteSpace: "pre-wrap", fontFamily: fonts.mono, fontSize: 12 }}>{finish.message}</p> : null}
        <BannerAction spec={spec} lane={lane} finish={finish} failed={failed} />
      </div>
    </section>
  )
}

function BannerAction({
  spec,
  lane,
  finish,
  failed
}: {
  spec: number
  lane: string | undefined
  finish: RunFinishView
  failed: readonly RunWorker[]
}) {
  switch (finish.reason) {
    case "done":
      return finish.pr === undefined ? null : <OpenPullRequest url={finish.pr} />
    case "nothing-ready":
      return <WhyTheRestWait spec={spec} failed={failed} />
    case "round-cap":
    case "stopped":
      return <BuildAgain spec={spec} />
    case "rate-limited":
      return <BuildAgain spec={spec} until={finish.until} />
    case "lane-conflict":
      return lane === undefined ? null : <OpenTerminal lane={lane} />
    case "error":
      // "Open log" arrives with the run log.
      return <div data-slot="open-log" />
  }
}

/**
 * "Open terminal" on a lane conflict (#68): a new shell in the project's root with the failed merge
 * typed on its input line, not run, shown in the Chat screen's terminal panel.
 */
function OpenTerminal({ lane }: { lane: string }) {
  const bridge = useBridge()
  const project = useProject()
  const { data: overview } = useOverview(project)
  const [error, setError] = useState<string>()
  const open = async () => {
    setError(undefined)
    try {
      // The lane's base, from the overview the window already read, else read now.
      const base = overview?.ok ? overview.overview.base : (await bridge.overview(project)).base
      await bridge.shellOpen({ project, size: START_SIZE, prepared: laneConflictCommand(lane, base) })
      useUiStore.getState().setActiveScreen("chat")
    } catch (e) {
      setError(t("build.finish.openTerminal.failed", { reason: reasonOf(e) }))
    }
  }
  return (
    <div>
      <button type="button" onClick={() => void open()} style={secondary}>
        {t("build.finish.openTerminal")}
      </button>
      {error ? <p style={{ ...note, marginTop: 6 }}>{error}</p> : null}
    </div>
  )
}

function OpenPullRequest({ url }: { url: string }) {
  const bridge = useBridge()
  const [error, setError] = useState<string>()
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          bridge.openPullRequest(url).then(
            () => setError(undefined),
            (e: unknown) => setError(reasonOf(e))
          )
        }
        style={primary(false)}
      >
        {t("build.finish.openPr")}
      </button>
      {error ? <p style={{ ...note, marginTop: 6 }}>{error}</p> : null}
    </div>
  )
}

/** "Build again": disabled with the reason until a rate limit lifts; a refused start says why. */
function BuildAgain({ spec, until }: { spec: number; until?: string | undefined }) {
  const project = useProject()
  const start = useStartRun(project, spec)
  const reasonId = useId()
  const held = useHeldUntil(until)
  const refused = start.data && !start.data.ok ? start.data.reason : start.error ? reasonOf(start.error) : undefined
  const disabled = held || start.isPending
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <button
        type="button"
        disabled={disabled}
        aria-describedby={held ? reasonId : undefined}
        onClick={() => start.mutate({})}
        style={primary(disabled)}
      >
        {t("build.finish.buildAgain")}
      </button>
      {held && until ? (
        <p id={reasonId} style={note}>
          {t("build.finish.heldUntil", { until: clockTime(until) })}
        </p>
      ) : null}
      {refused ? <p style={note}>{t("build.finish.startRefused", { reason: refused })}</p> : null}
    </div>
  )
}

/** Whether `until` is still ahead; turns false when it passes. */
function useHeldUntil(until: string | undefined): boolean {
  const ends = until === undefined ? Number.NaN : Date.parse(until)
  const [held, setHeld] = useState(() => ends > Date.now())
  useEffect(() => {
    const left = ends - Date.now()
    setHeld(left > 0)
    if (!(left > 0)) return
    const timer = setTimeout(() => setHeld(false), left)
    return () => clearTimeout(timer)
  }, [ends])
  return held
}

/** `nothing-ready`: the tickets this run failed, and those the plan holds back, each with why. */
function WhyTheRestWait({ spec, failed }: { spec: number; failed: readonly RunWorker[] }) {
  const project = useProject()
  const { data: plan } = useBuildPlan(project, spec)
  const waits = plan?.waiting ?? []
  if (failed.length === 0 && waits.length === 0) return <p style={note}>{t("build.finish.waitOnBlockers")}</p>
  return (
    <ul style={list}>
      {failed.map((w) => (
        <li key={`failed-${w.ticket}`} style={note}>
          {t("build.finish.failedTicket", { ticket: w.ticket, reason: w.reason ?? t("build.worker.state.failed") })}
        </li>
      ))}
      {waits.map(({ ticket, reasons }) => (
        <li key={`wait-${ticket.number}`} style={note}>
          {t("build.finish.waitingTicket", { ticket: ticket.number, reason: reasons.map((r) => r.sentence).join("; ") })}
        </li>
      ))}
    </ul>
  )
}

/** A finish reason in a word or two: past runs and the run log (#53). */
export const reasonLabel: Record<FinishReason, MessageKey> = {
  done: "build.reason.done",
  "nothing-ready": "build.reason.nothingReady",
  "round-cap": "build.reason.roundCap",
  stopped: "build.reason.stopped",
  "rate-limited": "build.reason.rateLimited",
  "lane-conflict": "build.reason.laneConflict",
  error: "build.reason.error"
}

const workerLabel: Record<RunWorker["state"], MessageKey> = {
  queued: "build.worker.state.queued",
  running: "build.worker.state.running",
  done: "build.worker.state.done",
  failed: "build.worker.state.failed"
}

/** The lane's runs before the current one, collapsed: start, duration, why it ended, merged and failed tickets. */
export function PastRuns({ spec, current }: { spec: number; current: string }) {
  const project = useProject()
  const { data: runs } = useLaneRuns(project, spec)
  const past = (runs ?? []).filter((r) => r.run !== current)
  if (past.length === 0) return null
  return (
    <section aria-label={t("build.pastRuns.label")} style={{ padding: 12, borderTop: `1px solid ${colors.border}` }}>
      <h2 style={heading}>{t("build.pastRuns.label")}</h2>
      {past.map((summary) => (
        <PastRun key={summary.run} spec={spec} summary={summary} />
      ))}
    </section>
  )
}

function PastRun({ spec, summary }: { spec: number; summary: RunSummary }) {
  const [open, setOpen] = useState(false)
  const parts = [
    dayTime(summary.start),
    summary.end === undefined ? t("build.pastRun.noEnd") : duration(summary.start, summary.end),
    summary.reason === undefined ? t("build.reason.unknown") : t(reasonLabel[summary.reason])
  ]
  if (summary.merged.length > 0) parts.push(t("build.pastRun.merged", { tickets: tickets(summary.merged) }))
  if (summary.failed.length > 0) parts.push(t("build.pastRun.failed", { tickets: tickets(summary.failed) }))
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex",
          gap: 6,
          width: "100%",
          minHeight: target,
          padding: "4px 8px",
          border: 0,
          borderRadius: radius.control,
          background: "transparent",
          color: colors.text,
          font: "inherit",
          fontSize: 12,
          textAlign: "left"
        }}
      >
        <span aria-hidden="true" style={{ color: colors.textMuted }}>
          {open ? "▾" : "▸"}
        </span>
        <span>{parts.join(" · ")}</span>
      </button>
      {open ? <PastRunRounds spec={spec} run={summary.run} /> : null}
    </div>
  )
}

/** An expanded past run: its rounds and workers, from its `history`. */
function PastRunRounds({ spec, run }: { spec: number; run: string }) {
  const project = useProject()
  const { data, error } = usePastRun(project, spec, run)
  if (error) return <p style={{ ...note, padding: "0 8px" }}>{t("build.history.notRead", { reason: reasonOf(error) })}</p>
  if (data === undefined) return <p style={{ ...note, padding: "0 8px" }}>{t("build.loading")}</p>
  const view = runView(data.events)
  if (view.rounds.length === 0) return <p style={{ ...note, padding: "0 8px" }}>{t("build.noWorkers")}</p>
  return (
    <div style={{ padding: "0 8px 8px 24px" }}>
      {view.rounds.map((round) => (
        <div key={round.round}>
          <h3 style={{ ...heading, margin: "8px 0 4px" }}>{t("build.round", { round: round.round })}</h3>
          <ul style={list}>
            {round.workers.map((w) => (
              <li key={w.ticket} style={{ fontSize: 12, color: colors.text }}>
                {t("build.worker.name", { ticket: w.ticket, state: t(workerLabel[w.state]) })}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

const tickets = (numbers: readonly number[]) => numbers.map((n) => `#${n}`).join(", ")

const pad = (n: number) => String(n).padStart(2, "0")

/** `HH:MM` in the host's time zone. */
export const clockTime = (iso: string) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const months = new Intl.DateTimeFormat("en", { month: "short" })

/** A run's start: its day and time in the host's time zone. */
const dayTime = (iso: string) => {
  const d = new Date(iso)
  return t("build.pastRun.start", { month: months.format(d), day: d.getDate(), time: clockTime(iso) })
}

/** How long a run took, to the minute. */
function duration(start: string, end: string): string {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60_000)
  if (minutes < 1) return t("build.duration.underMinute")
  if (minutes < 60) return t("build.duration.minutes", { minutes })
  return t("build.duration.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const note: CSSProperties = { margin: 0, fontSize: 13, color: colors.textMuted }
const heading: CSSProperties = { margin: "0 0 6px", fontSize: 12, fontWeight: 600, color: colors.textMuted, textTransform: "uppercase" }
const list: CSSProperties = { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }
const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "8px 12px",
  borderRadius: radius.item,
  border: `1px solid ${colors.border}`,
  background: colors.raised
}
