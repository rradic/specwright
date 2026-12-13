import "@xterm/xterm/css/xterm.css"
import {
  canStopWorker,
  failedWorkers,
  firstRunning,
  type InstructionRefusal,
  instructionRefusal,
  queuedInstructions,
  type RunView,
  type RunWorker,
  runIsLive,
  runView,
  type SentInstruction,
  STEPS,
  type StepState,
  type WorkerState
} from "@specwright/core"
import { Terminal } from "@xterm/xterm"
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import type { OutputBlock, RoundPlan } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useBuildPlan, useLaneRun, useRunStream } from "../data/build"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { colors, fonts, radius, statusColors, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"
import { InstructionCard, InstructionField, type InstructionState, PastRuns, RunBanner, StopRun, secondary, waitText } from "./Steering"

/**
 * The Build screen (spec #50, ticket #52): a lane's live or latest run, drawn from its run events
 * and worker output only. A `run` tab names the lane by its spec.
 */
export function Build() {
  const activeTab = useUiStore((s) => s.activeTab)
  const spec = activeTab?.kind === "run" ? Number(activeTab.ref) : undefined
  return spec === undefined || !Number.isInteger(spec) ? <Note text={t("build.noLane")} /> : <LaneBuild key={spec} spec={spec} />
}

function LaneBuild({ spec }: { spec: number }) {
  const project = useProject()
  const { run, live, error } = useLaneRun(project, spec)
  if (error) return <Note text={t("build.runs.notRead", { reason: reasonOf(error) })} />
  if (run === undefined) return <Note text={t("build.loading")} />
  return run === null ? <PlanView spec={spec} /> : <RunScreen key={run} spec={spec} run={run} live={live} />
}

function RunScreen({ spec, run, live }: { spec: number; run: string; live: boolean }) {
  const project = useProject()
  const bridge = useBridge()
  const { stream, error } = useRunStream(project, spec, run)
  const view = useMemo(() => runView(stream?.events ?? []), [stream])
  const [chosen, setChosen] = useState<number>()
  /** The instructions this screen sent, by ticket, until the run tells what became of them. */
  const [sent, setSent] = useState<ReadonlyMap<number, readonly SentInstruction[]>>(new Map())
  if (error) return <Note text={t("build.history.notRead", { reason: reasonOf(error) })} />
  if (stream === undefined) return <Note text={t("build.loading")} />
  // A run that told its `run.finish` is over even before main's live list catches up.
  const isLive = runIsLive(view, live)
  const selected = chosen ?? firstRunning(view)
  const workers = view.rounds.flatMap((r) => r.workers)
  const worker = workers.findLast((w) => w.ticket === selected)
  const instruct = async (w: RunWorker, text: string) => {
    const mine: SentInstruction = { text, after: w.instructions.length }
    const add = (map: ReadonlyMap<number, readonly SentInstruction[]>) => new Map(map).set(w.ticket, [...(map.get(w.ticket) ?? []), mine])
    const remove = (map: ReadonlyMap<number, readonly SentInstruction[]>) =>
      new Map(map).set(
        w.ticket,
        (map.get(w.ticket) ?? []).filter((s) => s !== mine)
      )
    setSent(add)
    try {
      await bridge.instruct({ project, run, ticket: w.ticket, text })
    } catch (e) {
      setSent(remove)
      throw e
    }
  }
  return (
    <div style={{ height: "100%", display: "flex", minHeight: 0 }}>
      <aside
        style={{
          width: 240,
          flex: "0 0 auto",
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          borderRight: `1px solid ${colors.border}`
        }}
      >
        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <Rounds view={view} selected={selected} onSelect={setChosen} />
          {isLive ? <StopRun onStop={() => bridge.stopRun({ project, run })} /> : null}
          <PastRuns spec={spec} current={run} />
        </div>
      </aside>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
        {view.finish ? <RunBanner spec={spec} finish={view.finish} failed={failedWorkers(view)} /> : null}
        {worker ? (
          <WorkerPane
            key={worker.ticket}
            worker={worker}
            blocks={stream.blocks.filter((b) => b.ticket === worker.ticket)}
            queued={queuedInstructions(worker.instructions, sent.get(worker.ticket) ?? [])}
            refusal={instructionRefusal(worker, isLive)}
            onStop={canStopWorker(worker, isLive) ? () => bridge.stopWorker({ project, run, ticket: worker.ticket }) : undefined}
            onInstruct={(text) => instruct(worker, text)}
          />
        ) : (
          <Note text={t("build.noWorkers")} />
        )}
      </div>
    </div>
  )
}

/** A screen-wide line in place of the screen: loading, empty or why it couldn't be read. */
function Note({ text }: { text: string }) {
  return <p style={{ ...note, padding: 24 }}>{text}</p>
}

const workerLabel: Record<WorkerState, MessageKey> = {
  queued: "build.worker.state.queued",
  running: "build.worker.state.running",
  done: "build.worker.state.done",
  failed: "build.worker.state.failed"
}

/** The left column: the run's rounds with their workers, each state by shape and text (Screens 2). */
function Rounds({ view, selected, onSelect }: { view: RunView; selected: number | undefined; onSelect: (ticket: number) => void }) {
  return (
    <nav aria-label={t("build.workers.label")} style={{ padding: 12 }}>
      {view.rounds.map((round) => (
        <section key={round.round} style={{ marginBottom: 16 }}>
          <h2 style={heading}>{t("build.round", { round: round.round })}</h2>
          {round.workers.map((w) => {
            const state = t(workerLabel[w.state])
            const isSelected = w.ticket === selected
            return (
              <button
                key={w.ticket}
                type="button"
                aria-pressed={isSelected}
                aria-label={t("build.worker.name", { ticket: w.ticket, state })}
                onClick={() => onSelect(w.ticket)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  minHeight: target,
                  padding: "0 8px",
                  border: 0,
                  borderRadius: radius.control,
                  background: isSelected ? colors.raised : "transparent",
                  // Selection is the accent's (Screens 1); the state keeps its own colour on the shape.
                  boxShadow: isSelected ? `inset 2px 0 0 ${colors.accent}` : "none",
                  color: colors.text,
                  font: "inherit",
                  fontSize: 13,
                  textAlign: "left"
                }}
              >
                <WorkerShape state={w.state} />
                <span style={{ fontFamily: fonts.mono }}>{t("build.ticket", { ticket: w.ticket })}</span>
                <span style={{ marginLeft: "auto", color: colors.textMuted, fontSize: 12 }}>{state}</span>
              </button>
            )
          })}
        </section>
      ))}
    </nav>
  )
}

/** A worker's state as its shape: queued a dashed circle, running a half circle, done ✓, failed ✕; colour only repeats it. */
function WorkerShape({ state }: { state: WorkerState }) {
  const size = { width: 12, height: 12, flex: "0 0 auto" } as const
  if (state === "done" || state === "failed") {
    return (
      <span aria-hidden="true" style={{ ...size, color: statusColors[state], fontSize: 12, lineHeight: "12px", textAlign: "center" }}>
        {state === "done" ? "✓" : "✕"}
      </span>
    )
  }
  const color = state === "running" ? statusColors.running : colors.textSubtle
  const shape: CSSProperties =
    state === "running"
      ? { border: `1.5px solid ${color}`, background: `linear-gradient(90deg, ${color} 50%, transparent 50%)` }
      : { border: `1.5px dashed ${color}` }
  return <span aria-hidden="true" style={{ ...size, boxSizing: "border-box", borderRadius: "50%", ...shape }} />
}

const stepName: Record<(typeof STEPS)[number], MessageKey> = {
  implement: "build.step.implement",
  review: "build.step.review",
  fix: "build.step.fix",
  merge: "build.step.merge"
}

const stepState: Record<StepState, MessageKey> = {
  pending: "build.step.state.pending",
  active: "build.step.state.active",
  done: "build.step.state.done",
  failed: "build.step.state.failed",
  skipped: "build.step.state.skipped"
}

/**
 * The centre: the selected worker's header with its step strip and "Stop worker", its output and
 * instructions as blocks in `seq` order (those still queued last), and the instruction field.
 */
function WorkerPane({
  worker,
  blocks,
  queued,
  refusal,
  onStop,
  onInstruct
}: {
  worker: RunWorker
  blocks: readonly OutputBlock[]
  queued: readonly string[]
  refusal: InstructionRefusal | undefined
  onStop: (() => Promise<void>) | undefined
  onInstruct: (text: string) => Promise<void>
}) {
  const [stopError, setStopError] = useState<string>()
  const groups = [
    ...groupGateOutput(blocks, worker.instructions),
    ...queued.map((text, i): Group => ({ kind: "instruction", key: `queued-${i}`, text, state: { kind: "queued" } }))
  ]
  return (
    <section
      aria-label={t("build.worker.label", { ticket: worker.ticket })}
      style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 16px", borderBottom: `1px solid ${colors.border}` }}>
        <h1 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{t("build.ticket", { ticket: worker.ticket })}</h1>
        <span style={{ fontFamily: fonts.mono, fontSize: 12, color: colors.textMuted }}>
          {t("build.branch", { ticket: worker.ticket })}
        </span>
        <ol aria-label={t("build.steps.label")} style={{ display: "flex", gap: 6, margin: "0 0 0 auto", padding: 0, listStyle: "none" }}>
          {STEPS.map((step) => (
            <li key={step} style={stepStyle(worker.steps[step])}>
              {t("build.step", { step: t(stepName[step]), state: t(stepState[worker.steps[step]]) })}
            </li>
          ))}
        </ol>
        {onStop ? (
          <button
            type="button"
            onClick={() =>
              onStop().then(
                () => setStopError(undefined),
                (e: unknown) => setStopError(reasonOf(e))
              )
            }
            style={secondary}
          >
            {t("build.stopWorker")}
          </button>
        ) : null}
      </header>
      {stopError ? <p style={{ ...note, padding: "8px 16px" }}>{t("build.stopWorker.failed", { reason: stopError })}</p> : null}
      {worker.reason ? <p style={{ ...note, padding: "8px 16px" }}>{t("build.worker.failedBecause", { reason: worker.reason })}</p> : null}
      <div style={{ flex: 1, overflow: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {groups.length === 0 ? <p style={note}>{t("build.output.empty")}</p> : groups.map(renderGroup)}
      </div>
      <InstructionField ticket={worker.ticket} refusal={refusal} onSend={onInstruct} />
    </section>
  )
}

/** A step's chip: its text says the state; steps are not ticket states, so no status colour; the border style and text carry it, the active one is outlined. */
function stepStyle(state: StepState): CSSProperties {
  const color = state === "active" || state === "done" || state === "failed" ? colors.text : colors.textSubtle
  return {
    padding: "2px 8px",
    borderRadius: radius.control,
    border: `1px ${state === "pending" || state === "skipped" ? "dashed" : "solid"} ${state === "active" ? colors.text : colors.border}`,
    color,
    fontSize: 12
  }
}

type Group =
  | { readonly kind: "agent"; readonly block: OutputBlock }
  | { readonly kind: "gate"; readonly seq: number; readonly step: OutputBlock["step"]; readonly chunks: string[] }
  | { readonly kind: "instruction"; readonly key: string; readonly text: string; readonly state: InstructionState }

/**
 * Runs of consecutive gate output are one terminal; every agent block is its own card; each
 * instruction's outcome takes its place by `seq` among them.
 */
function groupGateOutput(blocks: readonly OutputBlock[], instructions: RunWorker["instructions"]): Group[] {
  const groups: Group[] = []
  const answered = instructions.map((i, at) => ({ ...i, at }))
  const outcomes = (before: number) => {
    while (answered.length > 0 && (answered[0]?.seq ?? 0) < before) {
      const i = answered.shift()
      if (i) groups.push({ kind: "instruction", key: `outcome-${i.at}`, text: i.text, state: i.outcome })
    }
  }
  for (const block of blocks) {
    outcomes(block.seq)
    const last = groups.at(-1)
    if (block.kind !== "gate-output") groups.push({ kind: "agent", block })
    else if (last?.kind === "gate" && last.step === block.step) last.chunks.push(block.chunk)
    else groups.push({ kind: "gate", seq: block.seq, step: block.step, chunks: [block.chunk] })
  }
  outcomes(Number.POSITIVE_INFINITY)
  return groups
}

function renderGroup(group: Group): ReactNode {
  switch (group.kind) {
    case "gate":
      return <GateTerminal key={`gate-${group.seq}`} chunks={group.chunks} />
    case "instruction":
      return <InstructionCard key={group.key} text={group.text} state={group.state} />
    case "agent":
      return <AgentCard key={group.block.seq} block={group.block} />
  }
}

/** An agent block as a card: what it said, a tool call with its input, or a tool's result. */
function AgentCard({ block }: { block: OutputBlock }) {
  const label =
    block.kind === "tool-call"
      ? t("build.block.toolCall", { name: block.name })
      : block.kind === "tool-result"
        ? t("build.block.toolResult")
        : undefined
  return (
    <article aria-label={label} style={card}>
      {block.kind === "text" ? (
        <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13 }}>{block.text}</p>
      ) : block.kind === "tool-call" ? (
        <>
          <span style={{ fontSize: 12, color: colors.textMuted }}>{block.name}</span>
          <pre style={pre}>{block.input}</pre>
        </>
      ) : block.kind === "tool-result" ? (
        <pre style={{ ...pre, color: colors.textMuted }}>{block.output}</pre>
      ) : null}
    </article>
  )
}

/** Gate output in a read-only terminal; chunks added later are written after those already shown. */
function GateTerminal({ chunks }: { chunks: readonly string[] }) {
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(undefined)
  const written = useRef(0)
  useEffect(() => {
    const element = host.current
    if (!element) return
    const created = new Terminal({
      cols: 100,
      rows: 12,
      fontFamily: fonts.mono,
      fontSize: 12,
      convertEol: true,
      disableStdin: true,
      theme: { background: colors.canvas, foreground: colors.text }
    })
    created.open(element)
    term.current = created
    written.current = 0
    return () => {
      created.dispose()
      term.current = undefined
    }
  }, [])
  useEffect(() => {
    for (const chunk of chunks.slice(written.current)) term.current?.write(chunk)
    written.current = chunks.length
  })
  return (
    <section
      aria-label={t("build.block.gate")}
      ref={host}
      style={{ padding: 8, borderRadius: radius.control, border: `1px solid ${colors.border}`, overflow: "hidden" }}
    />
  )
}

/** A lane that has never run: what its first round would do (core's `RoundPlan`), read-only. */
function PlanView({ spec }: { spec: number }) {
  const project = useProject()
  const { data: plan, error } = useBuildPlan(project, spec)
  return (
    <section aria-label={t("build.plan.label")} style={{ maxWidth: 720, margin: "0 auto", padding: 24 }}>
      <h1 style={{ margin: "0 0 4px", fontSize: 16 }}>{t("build.plan.title", { spec })}</h1>
      <p style={{ ...note, marginBottom: 16 }}>{t("build.plan.never")}</p>
      {/* The "Build spec N…" button's place; its dialog comes with its own ticket. */}
      <div data-slot="build-start" />
      {error ? <p style={note}>{t("build.plan.notRead", { reason: reasonOf(error) })}</p> : null}
      {plan === undefined ? error ? null : <p style={note}>{t("build.loading")}</p> : <PlanBody plan={plan} />}
    </section>
  )
}

function PlanBody({ plan }: { plan: RoundPlan }) {
  return (
    <>
      <h2 style={heading}>{t("build.plan.goes")}</h2>
      {plan.goes.length === 0 ? <p style={note}>{t("build.plan.goesNone")}</p> : null}
      <ul style={list}>
        {plan.goes.map(({ ticket, priority }) => (
          <li key={ticket.number} style={planRow}>
            <span>{t("build.plan.ticket", { ticket: ticket.number, title: ticket.title })}</span>
            <span style={muted}>{touchesText(ticket.touches)}</span>
            <span style={muted}>
              {priority.unblocks === 0
                ? t("build.plan.priority.none")
                : t("build.plan.priority", { unblocks: priority.unblocks, chain: priority.chain })}
            </span>
          </li>
        ))}
      </ul>
      {plan.waits.length > 0 ? (
        <>
          <h2 style={heading}>{t("build.plan.waits")}</h2>
          <ul style={list}>
            {plan.waits.map(({ ticket, reason }) => (
              <li key={ticket.number} style={planRow}>
                <span>{t("build.plan.ticket", { ticket: ticket.number, title: ticket.title })}</span>
                <span style={muted}>{waitText(reason)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {plan.slots.free > 0 ? (
        <>
          <h2 style={heading}>{t("build.plan.slots", { free: plan.slots.free })}</h2>
          <ul style={list}>
            {plan.slots.empty.map((reason) => (
              <li key={reason.kind} style={planRow}>
                <span style={muted}>{slotText(reason)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  )
}

const touchesText = (touches: ReadonlySet<string> | undefined) =>
  touches === undefined || touches.size === 0 ? t("build.plan.touches.none") : t("build.plan.touches", { keys: [...touches].join(", ") })

function slotText(reason: RoundPlan["slots"]["empty"][number]): string {
  switch (reason.kind) {
    case "exhausted":
      return t("build.plan.slot.exhausted")
    case "alone-going":
      return t("build.plan.slot.aloneGoing", { ticket: reason.ticket })
    case "alone-waiting":
      return t("build.plan.slot.aloneWaiting", { ticket: reason.ticket })
    case "touches":
      return t("build.plan.slot.touches", { tickets: reason.tickets.map((n) => `#${n}`).join(", ") })
  }
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const note: CSSProperties = { margin: 0, fontSize: 13, color: colors.textMuted }
const muted: CSSProperties = { fontSize: 12, color: colors.textMuted }
const heading: CSSProperties = { margin: "16px 0 6px", fontSize: 12, fontWeight: 600, color: colors.textMuted, textTransform: "uppercase" }
const list: CSSProperties = { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }
const planRow: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 12,
  alignItems: "baseline",
  padding: "6px 10px",
  borderRadius: radius.control,
  background: colors.surface,
  fontSize: 13
}
const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "8px 12px",
  borderRadius: radius.item,
  border: `1px solid ${colors.border}`,
  background: colors.surface
}
const pre: CSSProperties = { margin: 0, fontFamily: fonts.mono, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }
