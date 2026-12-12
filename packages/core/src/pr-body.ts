/**
 * The lane PR's loop-written part (spec #19, ticket #30): the merged tickets, the open decisions,
 * every commit's Unverified notes and `Closes #<spec>` once every ticket is closed. A PR body
 * keeps everything above `LOOP_PART`; the loop rewrites everything below it.
 */
import { type Decision, isOpen } from "./review.js"

/** Everything below this line in a lane PR's body is the loop's; everything above it, a person's. */
export const LOOP_PART = "<!-- specwright: the loop writes everything below this line -->"

/** One lane commit, as `git log` gives it. */
export interface LaneCommit {
  readonly hash: string
  readonly subject: string
  readonly body: string
}

/** A commit's Unverified notes (GLOSSARY: Unverified note). */
export interface Unverified {
  readonly commit: string
  readonly subject: string
  readonly notes: readonly string[]
}

/** A trailer or another section's `Key: value` line, which ends an Unverified section. */
const KEY_LINE = /^[A-Z][\w-]*(?: [a-z]+)?:\s/

/** The `Unverified:` section of each commit body, to a blank line or the next `Key:` line; commits without one are left out. */
export function unverifiedNotes(commits: readonly LaneCommit[]): Unverified[] {
  return commits.flatMap(({ hash, subject, body }) => {
    const lines = body.split("\n").map((l) => l.trim())
    const at = lines.findIndex((l) => /^Unverified:/i.test(l))
    if (at < 0) return []
    const items = [lines[at]?.replace(/^Unverified:\s*/i, "") ?? ""]
    for (const l of lines.slice(at + 1)) {
      if (!l || KEY_LINE.test(l)) break
      items.push(l)
    }
    const notes = items.map((i) => i.replace(/^[-*]\s*/, "")).filter(Boolean)
    return notes.length === 0 ? [] : [{ commit: hash, subject, notes }]
  })
}

export interface LoopPartInput {
  readonly spec: { readonly number: number; readonly title: string }
  /** Every ticket of the spec: `merged` ones (merged by this lane, closed) are listed; `Closes` needs all `closed`. */
  readonly tickets: readonly { readonly number: number; readonly title: string; readonly closed: boolean; readonly merged: boolean }[]
  /** The lane's decisions; the open ones are listed. */
  readonly decisions: readonly Decision[]
  readonly unverified: readonly Unverified[]
  /** The lane-end gate stayed red after its fix pass: the part opens with a warning. */
  readonly laneEndRed: boolean
}

const section = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : [title, "", ...lines, ""])

/** The loop's part of the PR body, `LOOP_PART` first. */
export function loopPart(input: LoopPartInput): string {
  const { spec, tickets } = input
  const merged = tickets.filter((t) => t.merged)
  const done = tickets.length > 0 && tickets.every((t) => t.closed)
  const decisions = input.decisions
    .filter(isOpen)
    .map((d) => `- ${d.raisedBy === "lane" ? "the lane" : `#${d.raisedBy}`} \`${d.where}\`: ${d.text}\n  Source: ${d.source}`)
  const unverified = input.unverified.map((u) => `- \`${u.commit}\` ${u.subject}\n${u.notes.map((n) => `  - ${n}`).join("\n")}`)
  return [
    LOOP_PART,
    "",
    ...(input.laneEndRed ? ["> **Warning**: the lane-end gate is red, even after a fix pass.", ""] : []),
    `Part of #${spec.number} (${spec.title}).`,
    "",
    ...section(
      "**Merged tickets**",
      merged.map((t) => `- #${t.number} ${t.title}`)
    ),
    ...section("**Needs your decision**", decisions),
    ...section("**Unverified** (assumptions an agent could not check against a source; confirm before merging)", unverified),
    "Merge with a merge commit, so the ticket merges stay visible.",
    "",
    ...(done ? [`Closes #${spec.number}`, ""] : [])
  ].join("\n")
}

/** `current` with its loop part replaced by `part`: the text above `LOOP_PART` is kept, a body without it kept whole. */
export function withLoopPart(current: string | undefined, part: string): string {
  const at = current?.indexOf(LOOP_PART) ?? -1
  const kept = (at < 0 ? (current ?? "") : (current ?? "").slice(0, at)).trim()
  return kept ? `${kept}\n\n${part}` : part
}
