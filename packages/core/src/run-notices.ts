/**
 * Which run events notify, and where a notification goes (spec #50, ticket #56). The engine raises
 * none (#19): the desktop maps events with these rules and only words them and shows them.
 */
import type { FinishReason, RunEvent } from "./events.js"
import type { LiveRun } from "./live-runs.js"

/** What a run event tells, before it is worded: the kind plus the fields its text needs. */
export type RunNotice = { readonly project: string; readonly spec: number } & (
  | { readonly kind: "finish"; readonly reason: FinishReason; readonly until?: string; readonly message?: string }
  | { readonly kind: "failed"; readonly ticket: number; readonly reason: string }
  | { readonly kind: "decision"; readonly ticket: number; readonly text: string }
  | { readonly kind: "gate"; readonly lane: string }
)

/**
 * The notice a run event raises, or `undefined` for none: `run.finish`, `worker.failed`,
 * `decision.raised` and a red lane-end `gate.result`, only for a run started with "Notify me" on.
 * `run` is the event's run as it was live before the event; a run not known is quiet.
 */
export function noticeFor(event: RunEvent, run: LiveRun | undefined): RunNotice | undefined {
  if (run === undefined || !run.notify) return undefined
  const { project, spec } = run
  switch (event.kind) {
    case "run.finish":
      return {
        project,
        spec,
        kind: "finish",
        reason: event.reason,
        ...(event.until === undefined ? {} : { until: event.until }),
        ...(event.message === undefined ? {} : { message: event.message })
      }
    case "worker.failed":
      return { project, spec, kind: "failed", ticket: event.ticket, reason: event.reason }
    case "decision.raised":
      return { project, spec, kind: "decision", ticket: event.ticket, text: event.text }
    case "gate.result":
      return event.gate === "lane-end" && !event.passed ? { project, spec, kind: "gate", lane: event.lane } : undefined
    default:
      return undefined
  }
}

/** A project's window as a notification sees it. */
export type WindowState = "focused" | "blurred" | "closed"

/** Where a notice goes: a toast in the project's window while it is focused, the OS otherwise. */
export const noticeRoute = (window: WindowState): "toast" | "os" => (window === "focused" ? "toast" : "os")
