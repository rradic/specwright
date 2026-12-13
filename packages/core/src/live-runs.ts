/**
 * Which runs are live across every open project (spec #35, ticket #48), derived from run events
 * alone: the tray and the quit dialog read this, so a build outlives its window (ADR 0003).
 */
import type { RunEvent } from "./events.js"

/** What the live runs follow: a run event from a project's engine, or that engine's process ending. */
export type RunsInput =
  | { readonly kind: "event"; readonly project: string; readonly event: RunEvent }
  /** The project's engine process ended: none of its runs will send `run.finish`. */
  | { readonly kind: "exited"; readonly project: string }

/** A run between its `run.start` and its end, in the project (folder) whose engine plays it. */
export interface LiveRun {
  readonly project: string
  readonly run: string
  readonly lane: string
  readonly spec: number
  /** When its `run.start` happened. */
  readonly since: string
  /** Started with "Notify me" on (#54): its end and failed tickets may notify. */
  readonly notify: boolean
}

/**
 * The live runs after `input`, in the order they started. A run ends with its `run.finish`, with a
 * `lock.takeover` naming it as the dead `previous`, or with its project's engine process exiting.
 */
export function nextLiveRuns(live: readonly LiveRun[], input: RunsInput): readonly LiveRun[] {
  const { project } = input
  /** `live` itself when `drop` matches none, so a caller can tell nothing changed. */
  const filtered = (drop: (r: LiveRun) => boolean) => (live.some(drop) ? live.filter((r) => !drop(r)) : live)
  if (input.kind === "exited") return filtered((r) => r.project === project)
  const { event } = input
  const without = (run: string) => filtered((r) => r.project === project && r.run === run)
  switch (event.kind) {
    case "run.start":
      return [
        ...without(event.run),
        { project, run: event.run, lane: event.lane, spec: event.spec, since: event.at, notify: event.notify ?? true }
      ]
    case "run.finish":
      return without(event.run)
    case "lock.takeover":
      return without(event.previous)
    default:
      return live
  }
}

/** The live runs after a whole sequence of inputs. */
export const liveRuns = (inputs: readonly RunsInput[]): readonly LiveRun[] => inputs.reduce(nextLiveRuns, [] as readonly LiveRun[])

/** Whether any run is live, or with `project`, any run of that project: its engine must outlive its window. */
export const hasLiveRun = (live: readonly LiveRun[], project?: string): boolean =>
  live.some((r) => project === undefined || r.project === project)

/** The live run of a lane, named by its spec, if any. */
export const liveRunOf = (live: readonly LiveRun[], spec: number): LiveRun | undefined => live.find((r) => r.spec === spec)

/** Whether the lane of `spec` has a live run. */
export const hasLiveRunOn = (live: readonly LiveRun[], spec: number): boolean => liveRunOf(live, spec) !== undefined

/**
 * The run a lane's Build tab shows: its live run, else its latest (`runs` newest first), else
 * `null` for a lane that never ran.
 */
export function laneRunToShow(
  live: readonly LiveRun[],
  runs: readonly { readonly run: string }[],
  spec: number
): { readonly run: string | null; readonly live: boolean } {
  const liveRun = liveRunOf(live, spec)
  return liveRun ? { run: liveRun.run, live: true } : { run: runs[0]?.run ?? null, live: false }
}
