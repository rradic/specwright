/**
 * The Build screen's run log (spec #50, #53): one line per run event and per worker output block,
 * in `seq` order, each tagged with the filters that show it.
 */
import type { RunEvent } from "./events.js"
import type { OutputBlock } from "./output.js"

/** The run log's filters; `all` shows every line. */
export const LOG_FILTERS = ["all", "agent", "git", "tests", "errors"] as const
export type LogFilter = (typeof LOG_FILTERS)[number]

/** One line of the run log: an event or a block, with its time, ticket (when one owns it) and filters. */
export interface RunLogLine {
  readonly seq: number | undefined
  readonly at: string
  readonly ticket: number | undefined
  readonly entry: { readonly kind: "event"; readonly event: RunEvent } | { readonly kind: "block"; readonly block: OutputBlock }
  readonly filters: ReadonlySet<Exclude<LogFilter, "all">>
}

const ERROR_FINISHES: ReadonlySet<string> = new Set(["error", "rate-limited", "lane-conflict"])

/**
 * Agent = agent output blocks; Git = `worker.merged`, `lock.takeover`, and a `run.finish` that
 * pushed and names the lane's PR; Tests = `gate.result` and gate output; Errors = `worker.failed`,
 * red gates and `run.finish` with `error`, `rate-limited` or `lane-conflict`.
 */
function eventFilters(event: RunEvent): Exclude<LogFilter, "all">[] {
  switch (event.kind) {
    case "worker.merged":
    case "lock.takeover":
      return ["git"]
    case "gate.result":
      return event.passed ? ["tests"] : ["tests", "errors"]
    case "worker.failed":
      return ["errors"]
    case "run.finish":
      return [...(event.pr === undefined ? [] : ["git" as const]), ...(ERROR_FINISHES.has(event.reason) ? ["errors" as const] : [])]
    default:
      return []
  }
}

const ticketOf = (event: RunEvent): number | undefined => ("ticket" in event ? event.ticket : undefined)

/** The run's events and blocks as log lines, in `seq` order; an event without a `seq` (before #51) keeps its place first. */
export function runLog(events: readonly RunEvent[], blocks: readonly OutputBlock[]): RunLogLine[] {
  const lines: RunLogLine[] = [
    ...events.map(
      (event): RunLogLine => ({
        seq: event.seq,
        at: event.at,
        ticket: ticketOf(event),
        entry: { kind: "event", event },
        filters: new Set(eventFilters(event))
      })
    ),
    ...blocks.map(
      (block): RunLogLine => ({
        seq: block.seq,
        at: block.at,
        ticket: block.ticket,
        entry: { kind: "block", block },
        filters: new Set([block.kind === "gate-output" ? "tests" : "agent"])
      })
    )
  ]
  return lines.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
}

/** The lines a filter shows; with `ticket`, only that worker's ("Only selected worker"). */
export function filterRunLog(lines: readonly RunLogLine[], filter: LogFilter, ticket?: number): RunLogLine[] {
  return lines.filter((l) => (filter === "all" || l.filters.has(filter)) && (ticket === undefined || l.ticket === ticket))
}
