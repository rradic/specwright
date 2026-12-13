/**
 * A run as the Build screen draws it (spec #50, ticket #52), folded from its events alone: its
 * rounds with their workers' states and each worker's steps. Pure, so the screen replaying
 * `history(run)` and then live events shows what the engine did.
 */
import type { FinishReason, RunEvent, Step } from "./events.js"

/** A worker by round: queued until its `worker.start`, running until it merges (done) or fails. */
export type WorkerState = "queued" | "running" | "done" | "failed"

/** A step of a worker: not reached yet, on, finished, where the worker failed, or never reached by a worker that ended. */
export type StepState = "pending" | "active" | "done" | "failed" | "skipped"

/** The steps in the order a worker goes through them (implement → review → fix → merge). */
export const STEPS: readonly Step[] = ["implement", "review", "fix", "merge"]

export interface RunWorker {
  readonly ticket: number
  readonly state: WorkerState
  readonly steps: Readonly<Record<Step, StepState>>
  /** Why it failed (`worker.failed`'s reason). */
  readonly reason?: string
  /** What became of the instructions sent to it, in the order the run told it (#55). */
  readonly instructions: readonly InstructionOutcome[]
}

/** An instruction's end: it reached the agent during `step`, or the worker finished first (#55). */
export interface InstructionOutcome {
  readonly seq?: number
  readonly text: string
  readonly outcome: { readonly kind: "delivered"; readonly step: Step } | { readonly kind: "dropped" }
}

export interface RunRound {
  readonly round: number
  /** In the order `round.start` listed them. */
  readonly workers: readonly RunWorker[]
}

export interface RunView {
  readonly rounds: readonly RunRound[]
  /** Absent until its `run.finish`. */
  readonly finish?: RunFinishView
}

/** How a run ended: its reason and message, when a rate limit lifts, and the lane's PR (#55). */
export interface RunFinishView {
  readonly reason: FinishReason
  readonly message?: string
  readonly until?: string
  readonly pr?: string
}

const pending = (): Record<Step, StepState> => ({ implement: "pending", review: "pending", fix: "pending", merge: "pending" })

/** Ends a worker's steps: the step on gets `on`, a step never reached is skipped. */
const ended = (steps: Readonly<Record<Step, StepState>>, on: StepState): Record<Step, StepState> => {
  const next = pending()
  for (const step of STEPS) next[step] = steps[step] === "active" ? on : steps[step] === "pending" ? "skipped" : steps[step]
  return next
}

/** The run's rounds and finish after `events`, in the order written. Events for a ticket no round listed are ignored. */
export function runView(events: readonly RunEvent[]): RunView {
  const rounds: { round: number; workers: RunWorker[] }[] = []
  let finish: RunView["finish"]
  /** A ticket's latest entry: a ticket a later round lists again is that round's. */
  const update = (ticket: number, change: (w: RunWorker) => RunWorker) => {
    for (let r = rounds.length - 1; r >= 0; r--) {
      const workers = rounds[r]?.workers ?? []
      const at = workers.findIndex((w) => w.ticket === ticket)
      const worker = workers[at]
      if (worker) {
        workers[at] = change(worker)
        return
      }
    }
  }
  for (const e of events) {
    switch (e.kind) {
      case "round.start":
        rounds.push({
          round: e.round,
          workers: e.tickets.map((ticket) => ({ ticket, state: "queued", steps: pending(), instructions: [] }))
        })
        break
      case "worker.start":
        update(e.ticket, (w) => ({ ...w, state: "running" }))
        break
      case "step.start":
        update(e.ticket, (w) => ({ ...w, steps: { ...w.steps, [e.step]: "active" } }))
        break
      case "step.finish":
        update(e.ticket, (w) => ({ ...w, steps: { ...w.steps, [e.step]: "done" } }))
        break
      case "worker.merged":
        update(e.ticket, (w) => ({ ...w, state: "done", steps: ended(w.steps, "done") }))
        break
      case "worker.failed":
        update(e.ticket, (w) => ({ ...w, state: "failed", reason: e.reason, steps: ended(w.steps, "failed") }))
        break
      case "instruction.delivered":
      case "instruction.dropped": {
        const outcome: InstructionOutcome = {
          ...(e.seq === undefined ? {} : { seq: e.seq }),
          text: e.text,
          outcome: e.kind === "instruction.delivered" ? { kind: "delivered", step: e.step } : { kind: "dropped" }
        }
        update(e.ticket, (w) => ({ ...w, instructions: [...w.instructions, outcome] }))
        break
      }
      case "run.finish":
        finish = {
          reason: e.reason,
          ...(e.message === undefined ? {} : { message: e.message }),
          ...(e.until === undefined ? {} : { until: e.until }),
          ...(e.pr === undefined ? {} : { pr: e.pr })
        }
        break
      default:
        break
    }
  }
  return finish === undefined ? { rounds } : { rounds, finish }
}

/** The worker the screen selects by default: the first running one, else the first of the last round. */
export function firstRunning(view: RunView): number | undefined {
  for (const round of view.rounds) for (const w of round.workers) if (w.state === "running") return w.ticket
  return view.rounds.at(-1)?.workers[0]?.ticket
}

/** Why an instruction can't be sent to a worker now: the run ended, the worker isn't building, or it is merging (#55). */
export type InstructionRefusal = "run-ended" | "not-running" | "merging"

/** Why the worker can't take an instruction now, or `undefined` when it can; `live` is whether its run is live. */
export function instructionRefusal(worker: RunWorker | undefined, live: boolean): InstructionRefusal | undefined {
  if (!live) return "run-ended"
  if (worker?.state !== "running") return "not-running"
  if (worker.steps.merge === "active") return "merging"
  return undefined
}

/** Whether a run is live: main says so and its events haven't told `run.finish` yet. */
export function runIsLive(view: RunView, live: boolean): boolean {
  return live && view.finish === undefined
}

/** Whether the worker can be stopped now: its run is live and it is running. */
export function canStopWorker(worker: RunWorker, live: boolean): boolean {
  return live && worker.state === "running"
}

/** The run's failed workers, in round order. */
export function failedWorkers(view: RunView): RunWorker[] {
  return view.rounds.flatMap((r) => r.workers).filter((w) => w.state === "failed")
}

/** An instruction this screen sent: its text, and how many outcomes the worker had when it was sent. */
export interface SentInstruction {
  readonly text: string
  readonly after: number
}

/**
 * The texts of `sent` instructions no outcome answered yet, in the order sent: an outcome answers
 * the first unanswered instruction with its text that was sent before it arrived.
 */
export function queuedInstructions(outcomes: readonly InstructionOutcome[], sent: readonly SentInstruction[]): string[] {
  const used = new Set<number>()
  const queued: string[] = []
  for (const s of sent) {
    const at = outcomes.findIndex((o, i) => i >= s.after && !used.has(i) && o.text === s.text)
    if (at === -1) queued.push(s.text)
    else used.add(at)
  }
  return queued
}

/** Whether `url` is a pull request's page on GitHub, the only link a run's end opens in the browser (#55). */
export function isPullRequestUrl(url: string): boolean {
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)
}
