/**
 * The frontier (spec #1, ticket #4; brief §3, §4): which of a spec's open tickets could start now,
 * and why each of the others waits. Pure: "done" is the caller's (merged into the lane, or closed
 * and not in flight on another lane); core does not decide it.
 */
import type { Ticket } from "./ticket.js"

/** The triage label the build takes (brief §3). */
export const READY_FOR_AGENT = "ready-for-agent"

/** Why an open ticket is not on the frontier, as a value and as a one-line sentence. */
export type WaitReason =
  | { readonly kind: "not-ready"; readonly sentence: string }
  | { readonly kind: "owned"; readonly owner: string; readonly sentence: string }
  | { readonly kind: "blocked"; readonly blockers: readonly number[]; readonly sentence: string }
  /** A human took it over in a chat session, and its take-over worktree still exists (GLOSSARY: Take over). */
  | { readonly kind: "taken-over"; readonly sentence: string }

/** A waiting ticket with every reason it waits, in the order not-ready, owned, blocked, taken over. */
export interface Waiting {
  readonly ticket: Ticket
  readonly reasons: readonly WaitReason[]
}

export interface FrontierInput {
  /** The spec's tickets, from either source. */
  readonly tickets: readonly Ticket[]
  /** The ticket numbers already done on the lane. */
  readonly done: ReadonlySet<number>
  /** The current user's login; `undefined` when there is none, so only unowned tickets are mine. */
  readonly me: string | undefined
  /** Tickets to leave out (failed this run). */
  readonly skip?: ReadonlySet<number>
  /** Tickets whose take-over worktree exists: they wait until it is handed back or discarded. */
  readonly takenOver?: ReadonlySet<number>
}

export interface Frontier {
  /** Open, `ready-for-agent`, mine or nobody's, every blocker done; in input order. */
  readonly ready: readonly Ticket[]
  /** The other open tickets, not done and not skipped; in input order. */
  readonly waiting: readonly Waiting[]
}

/** Split a spec's open tickets into the ready ones and the waiting ones, each with its reasons. */
export function frontier({ tickets, done, me, skip, takenOver }: FrontierInput): Frontier {
  const ready: Ticket[] = []
  const waiting: Waiting[] = []
  for (const ticket of tickets) {
    if (!ticket.open || done.has(ticket.number) || skip?.has(ticket.number)) continue
    const reasons = waitReasons(ticket, done, me)
    if (takenOver?.has(ticket.number)) reasons.push(TAKEN_OVER)
    if (reasons.length) waiting.push({ ticket, reasons })
    else ready.push(ticket)
  }
  return { ready, waiting }
}

/** Whether `owner` is someone other than `me`: an unowned item is nobody else's. */
export function ownedByOther(owner: string | undefined, me: string | undefined): owner is string {
  return owner !== undefined && owner !== me
}

const TAKEN_OVER: WaitReason = { kind: "taken-over", sentence: "taken over in a session" }

function waitReasons(ticket: Ticket, done: ReadonlySet<number>, me: string | undefined): WaitReason[] {
  const reasons: WaitReason[] = []
  if (!ticket.labels.includes(READY_FOR_AGENT)) reasons.push({ kind: "not-ready", sentence: `not ${READY_FOR_AGENT}` })
  if (ownedByOther(ticket.owner, me)) {
    reasons.push({ kind: "owned", owner: ticket.owner, sentence: `owned by ${ticket.owner}` })
  }
  const blockers = [...new Set(ticket.blockedBy.filter((b) => !done.has(b)))].sort((a, b) => a - b)
  if (blockers.length) {
    reasons.push({ kind: "blocked", blockers, sentence: `blocked by ${blockers.map((b) => `#${b}`).join(", ")}` })
  }
  return reasons
}
