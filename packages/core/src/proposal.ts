/**
 * The rules about a proposal's blockers (ADR 0007, ticket #62): what makes a proposed list of
 * tickets wrong, and the order to create them in. Pure: plain data in, plain data out.
 */
import { blockerCycles } from "./cycles.js"

/** A proposed ticket's blockers: items that exist already, and other tickets of the proposal by place, from 1. */
export interface ProposedBlockers {
  readonly title: string
  readonly blockedBy: readonly number[]
  readonly blockedByProposed: readonly number[]
}

/**
 * Sentences for everything wrong with the proposed tickets' blockers: a blocker in `missing`, a
 * ticket blocked by itself, a blocker place past the end of the list, a cycle among the tickets.
 */
export function proposalProblems(tickets: readonly ProposedBlockers[], missing: ReadonlySet<number>): string[] {
  const problems: string[] = []
  const count = tickets.length
  tickets.forEach((t, i) => {
    const place = i + 1
    for (const n of t.blockedBy) {
      if (missing.has(n)) problems.push(`Ticket ${place} ("${t.title}") is blocked by #${n}, which doesn't exist.`)
    }
    for (const p of t.blockedByProposed) {
      if (p === place) problems.push(`Ticket ${place} ("${t.title}") is blocked by itself.`)
      else if (p > count) problems.push(`Ticket ${place} ("${t.title}") is blocked by ticket ${p}, but the proposal has ${count}.`)
    }
  })
  const cycles = blockerCycles(tickets.map((t, i) => ({ number: i + 1, blockedBy: t.blockedByProposed })))
  const seen = new Set<string>()
  for (const cycle of cycles.values()) {
    const key = [...new Set(cycle)].sort((a, b) => a - b).join(",")
    // A cycle of length 2 is a ticket blocked by itself, reported above.
    if (seen.has(key) || cycle.length <= 2) continue
    seen.add(key)
    problems.push(`Tickets ${cycle.join(" → ")} are in a blocker cycle; none of them could ever start.`)
  }
  return problems
}

/** The tickets' places in an order where each comes after its blockers; `undefined` on a cycle. */
export function blockersFirst(tickets: readonly Pick<ProposedBlockers, "blockedByProposed">[]): number[] | undefined {
  const order: number[] = []
  const placed = new Set<number>()
  while (order.length < tickets.length) {
    const next = tickets.findIndex((t, i) => !placed.has(i + 1) && t.blockedByProposed.every((p) => placed.has(p)))
    if (next === -1) return undefined
    order.push(next + 1)
    placed.add(next + 1)
  }
  return order
}
