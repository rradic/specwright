/**
 * A review's findings and the lane's decisions (spec #19, GLOSSARY "Decision"). The reviewer ends on
 * a `<review>` block of findings, each `hard`, `judgement` or `decision`; one fix pass acts on the
 * first two, and the `decision` ones are kept per lane for a human, across runs, until closed.
 */
import { Result, Schema } from "effect"

export const Severity = Schema.Literals(["hard", "judgement", "decision"])
export type Severity = typeof Severity.Type

export const Finding = Schema.Struct({
  severity: Severity,
  where: Schema.String,
  finding: Schema.NonEmptyString,
  source: Schema.String
})
export type Finding = typeof Finding.Type

const Review = Schema.Struct({ findings: Schema.Array(Finding) })
const decodeReview = Schema.decodeUnknownResult(Review)

/**
 * The findings in the last `<review>` block of a reviewer's output (a corrected block follows the
 * first), or why there are none readable. A fenced block (```json) is read as its content.
 */
export function parseReview(output: string): { readonly findings: readonly Finding[] } | { readonly error: string } {
  const raw = [...output.matchAll(/<review>\s*([\s\S]*?)\s*<\/review>/g)].at(-1)?.[1]
  if (raw === undefined) return { error: "your last message has no <review> block" }
  let json: unknown
  try {
    json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""))
  } catch (e) {
    return { error: `the <review> block is not JSON: ${(e as Error).message}` }
  }
  const decoded = decodeReview(json)
  return Result.isFailure(decoded) ? { error: `the <review> block does not match the schema: ${String(decoded.failure)}` } : decoded.success
}

/** Whether a review needs the fix pass: a `hard` or `judgement` finding. A `decision` is never fixed. */
export const needsFix = (findings: readonly Finding[]) => findings.some((f) => f.severity !== "decision")

const PositiveInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0))
const Timestamp = Schema.NonEmptyString

/** A decision finding on a lane: raised by a ticket's review, or by a review of the lane as a whole. */
export const Decision = Schema.Struct({
  id: PositiveInt,
  /** The ticket whose review raised it, or `lane`. */
  raisedBy: Schema.Union([PositiveInt, Schema.Literal("lane")]),
  text: Schema.NonEmptyString,
  where: Schema.String,
  source: Schema.String,
  /** The run whose review raised it. */
  run: Schema.NonEmptyString,
  /** Set once a person answered it: who, their answer, and when (ISO 8601). */
  closed: Schema.optionalKey(Schema.Struct({ by: Schema.NonEmptyString, answer: Schema.String, at: Timestamp }))
})
export type Decision = typeof Decision.Type

export const Decisions = Schema.Array(Decision)
export const decodeDecisions = Schema.decodeUnknownResult(Decisions)

/** A decision waits on a human until it is closed. */
export const isOpen = (d: Decision) => d.closed === undefined

/**
 * The lane's decisions after a review: the reviewer's `decision` findings replace the ones the same
 * review (`raisedBy`) raised earlier and left open, so a re-review never stacks copies; closed ones
 * stay as the record. Returns the new list and the decisions this review raised.
 */
export function raiseDecisions(
  existing: readonly Decision[],
  review: { readonly raisedBy: Decision["raisedBy"]; readonly run: string; readonly findings: readonly Finding[] }
): { readonly decisions: readonly Decision[]; readonly raised: readonly Decision[] } {
  let next = existing.reduce((max, d) => Math.max(max, d.id), 0) + 1
  const raised = review.findings
    .filter((f) => f.severity === "decision")
    .map((f): Decision => ({ id: next++, raisedBy: review.raisedBy, text: f.finding, where: f.where, source: f.source, run: review.run }))
  const kept = existing.filter((d) => d.raisedBy !== review.raisedBy || !isOpen(d))
  return { decisions: [...kept, ...raised], raised }
}

/** Closes decision `id` with a person's answer; says why it refused when no decision has that id or it is already closed. */
export function closeDecision(
  decisions: readonly Decision[],
  id: number,
  closed: NonNullable<Decision["closed"]>
): { readonly decisions: readonly Decision[]; readonly closed: Decision } | { readonly error: "not-found" | "closed" } {
  const target = decisions.find((d) => d.id === id)
  if (!target) return { error: "not-found" }
  if (!isOpen(target)) return { error: "closed" }
  const after = { ...target, closed }
  return { decisions: decisions.map((d) => (d.id === id ? after : d)), closed: after }
}
