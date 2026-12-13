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
}

export interface RunRound {
  readonly round: number
  /** In the order `round.start` listed them. */
  readonly workers: readonly RunWorker[]
}

export interface RunView {
  readonly rounds: readonly RunRound[]
  /** Absent until its `run.finish`. */
  readonly finish?: { readonly reason: FinishReason; readonly message?: string }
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
        rounds.push({ round: e.round, workers: e.tickets.map((ticket) => ({ ticket, state: "queued", steps: pending() })) })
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
      case "run.finish":
        finish = e.message === undefined ? { reason: e.reason } : { reason: e.reason, message: e.message }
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
