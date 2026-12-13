/**
 * The one schema for a run's events (CODING_STANDARDS, Boundaries 5): the IPC stream,
 * `events.jsonl` and the screens all read `RunEvent`. One event is one JSON line.
 */
import { Result, Schema } from "effect"

export const PositiveInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))
const TicketNumber = PositiveInt
const RoundNumber = PositiveInt
const SpecNumber = PositiveInt

/** An ISO 8601 UTC instant, as `Date.prototype.toISOString` writes it. */
export const Timestamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, {
    expected: "an ISO 8601 UTC timestamp"
  })
)

/**
 * Every event names its run, its lane (`spec-<n>-<slug>`) and when it happened. `seq` numbers the
 * run's events and worker output blocks together, from 1, so a screen merging `history(run)` with
 * the live streams skips what it already has (#51). Optional: `events.jsonl` written before #51 has none.
 */
const common = {
  run: Schema.NonEmptyString,
  lane: Schema.NonEmptyString,
  at: Timestamp,
  seq: Schema.optionalKey(PositiveInt)
}

/** Worker events also name the ticket the worker builds. */
const worker = { ...common, ticket: TicketNumber }

export const Step = Schema.Literals(["implement", "review", "fix", "merge"])
export type Step = typeof Step.Type

/** Why a run ended (spec #19): every run ends with exactly one of these. */
export const FinishReason = Schema.Literals(["done", "nothing-ready", "round-cap", "stopped", "rate-limited", "lane-conflict", "error"])
export type FinishReason = typeof FinishReason.Type

/** The gate a result is for: preflight before any ticket, merge after each ticket, lane-end before the PR. */
export const Gate = Schema.Literals(["preflight", "merge", "lane-end"])
export type Gate = typeof Gate.Type

const event = <const K extends string, const F extends Schema.Struct.Fields>(kind: K, fields: F) =>
  Schema.Struct({ kind: Schema.Literal(kind), ...fields })

export const RunStart = event("run.start", {
  ...common,
  spec: SpecNumber,
  /** Whether the run may notify its starter when it ends or a ticket fails (#54); absent in runs started before it, read as on. */
  notify: Schema.optionalKey(Schema.Boolean)
})
export const RunFinish = event("run.finish", {
  ...common,
  reason: FinishReason,
  message: Schema.optionalKey(Schema.NonEmptyString),
  /** With `rate-limited`: when the limit lifts, so a screen can say until when a new run would be held (#55). */
  until: Schema.optionalKey(Timestamp),
  /** The lane's pull request, when it has one on GitHub (#55). */
  pr: Schema.optionalKey(Schema.NonEmptyString)
})
/** The tracker is waiting out a rate limit until `until`. */
export const TrackerWaiting = event("tracker.waiting", { ...common, until: Timestamp })
export const GateResult = event("gate.result", { ...common, gate: Gate, passed: Schema.Boolean })
export const RoundStart = event("round.start", {
  ...common,
  round: RoundNumber,
  tickets: Schema.Array(TicketNumber)
})
export const WorkerStart = event("worker.start", worker)
export const StepStart = event("step.start", { ...worker, step: Step })
export const StepFinish = event("step.finish", { ...worker, step: Step })
export const WorkerFailed = event("worker.failed", { ...worker, reason: Schema.NonEmptyString })
export const WorkerMerged = event("worker.merged", { ...worker, commit: Schema.NonEmptyString })
export const DecisionRaised = event("decision.raised", { ...worker, text: Schema.NonEmptyString })
export const RoundFinish = event("round.finish", { ...common, round: RoundNumber })
/** This run took over the lane's lock from `previous`, whose process `pid` had died without finishing (spec #19, #29). */
export const LockTakeover = event("lock.takeover", { ...common, previous: Schema.NonEmptyString, pid: PositiveInt })
/** An instruction sent to a worker that finished before its next step boundary; it never reached an agent (#29). */
export const InstructionDropped = event("instruction.dropped", { ...worker, text: Schema.NonEmptyString })
/** A queued instruction reached the worker's agent at a step boundary, during `step` (#51). */
export const InstructionDelivered = event("instruction.delivered", { ...worker, text: Schema.NonEmptyString, step: Step })

export const RunEvent = Schema.Union([
  RunStart,
  RunFinish,
  TrackerWaiting,
  GateResult,
  RoundStart,
  WorkerStart,
  StepStart,
  StepFinish,
  WorkerFailed,
  WorkerMerged,
  DecisionRaised,
  RoundFinish,
  LockTakeover,
  InstructionDropped,
  InstructionDelivered
])
export type RunEvent = typeof RunEvent.Type
export type RunEventKind = RunEvent["kind"]

/** Every kind, read off the schema so the list is never written twice. */
export const RUN_EVENT_KINDS: ReadonlyArray<RunEventKind> = RunEvent.members.map((member) => member.fields.kind.literal)

/** Why a line is not an event: not JSON, an unknown kind, or a field that does not fit its kind. */
export type EventLineError =
  | { readonly reason: "malformed"; readonly message: string }
  | { readonly reason: "unknown-kind"; readonly kind: unknown; readonly message: string }
  | { readonly reason: "invalid"; readonly kind: RunEventKind; readonly message: string }

export type DecodedEventLine = { readonly ok: true; readonly event: RunEvent } | { readonly ok: false; readonly error: EventLineError }

const decodeEvent = Schema.decodeUnknownResult(RunEvent, { errors: "all" })
const isKind = (kind: unknown): kind is RunEventKind => RUN_EVENT_KINDS.includes(kind as RunEventKind)

/** Decodes one `events.jsonl` line. Never throws: a bad line gives an error value naming the problem. */
export function decodeEventLine(line: string): DecodedEventLine {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch (e) {
    return fail({ reason: "malformed", message: `Not JSON: ${(e as Error).message}` })
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return fail({ reason: "malformed", message: "Not a JSON object" })
  }
  const kind = (json as { kind?: unknown }).kind
  if (!isKind(kind)) {
    return fail({
      reason: "unknown-kind",
      kind,
      message: `Unknown event kind: ${JSON.stringify(kind) ?? "missing"}`
    })
  }
  const decoded = decodeEvent(json)
  if (Result.isFailure(decoded)) {
    return fail({
      reason: "invalid",
      kind,
      message: `Invalid ${kind} event: ${decoded.failure.message}`
    })
  }
  return { ok: true, event: decoded.success }
}

/** Encodes one event as an `events.jsonl` line (no trailing newline). */
export function encodeEventLine(event: RunEvent): string {
  return JSON.stringify(Schema.encodeSync(RunEvent)(event))
}

const fail = (error: EventLineError): DecodedEventLine => ({ ok: false, error })
