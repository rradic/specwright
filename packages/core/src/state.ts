/**
 * Ticket state (spec #1, ticket #7; brief §3): the one derivation every screen and the engine use.
 * A name only; shape and colour are the renderer's.
 */
import { READY_FOR_AGENT } from "./frontier.js"
import type { Ticket } from "./ticket.js"

/** Every ticket state, in the order a ticket usually passes through them. */
export const TICKET_STATES = ["not-ready", "blocked", "ready", "in-progress", "failed", "done"] as const

export type TicketState = (typeof TICKET_STATES)[number]

export interface TicketStateInput {
  /** The ticket numbers already done on the lane (the caller's, as for the frontier). */
  readonly done: ReadonlySet<number>
  /** The tickets a worker is building in the current run. */
  readonly inProgress: ReadonlySet<number>
  /** The tickets the current (or last) run did not land. */
  readonly failed: ReadonlySet<number>
}

/**
 * A ticket's state, first match wins: Done (closed, or in the done set), In progress, Failed (open,
 * in the failed set), Blocked (a blocker not done), Not ready (no `ready-for-agent`), else Ready.
 * Ownership is not a state: a ticket someone else owns still reads by its own progress.
 */
export function ticketState(ticket: Ticket, { done, inProgress, failed }: TicketStateInput): TicketState {
  if (!ticket.open || done.has(ticket.number)) return "done"
  if (inProgress.has(ticket.number)) return "in-progress"
  if (failed.has(ticket.number)) return "failed"
  if (ticket.blockedBy.some((b) => !done.has(b))) return "blocked"
  if (!ticket.labels.includes(READY_FOR_AGENT)) return "not-ready"
  return "ready"
}

/**
 * Why "Mark ready-for-agent" (#84) does not apply to a ticket in `state`, as that state, or
 * `undefined` when it does: a ticket Not ready or Blocked may lack the label. A Ready, Failed or
 * In progress ticket was picked by its labels, so it has it; a Done one is closed.
 */
export function markReadyRefusal(state: TicketState): Exclude<TicketState, "not-ready" | "blocked"> | undefined {
  return state === "not-ready" || state === "blocked" ? undefined : state
}

/** A ticket's state once it carries `ready-for-agent`: Not ready turns Ready, anything else stays (a blocker still blocks). */
export function stateMarkedReady(state: TicketState): TicketState {
  return state === "not-ready" ? "ready" : state
}

/** What "Mark ready-for-agent" (#84) does to a ticket: refused when closed, nothing when it has the label, else the labels to write. */
export type MarkReadyPlan =
  | { readonly kind: "closed" }
  | { readonly kind: "unchanged" }
  | { readonly kind: "write"; readonly labels: readonly string[] }

export function planMarkReady(ticket: Ticket): MarkReadyPlan {
  if (!ticket.open) return { kind: "closed" }
  if (ticket.labels.includes(READY_FOR_AGENT)) return { kind: "unchanged" }
  return { kind: "write", labels: [...ticket.labels, READY_FOR_AGENT] }
}
