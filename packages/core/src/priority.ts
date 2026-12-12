/**
 * Ticket priority from the dependency graph (spec #1, ticket #5; ADR 0005). Pure: plain data in,
 * plain data out.
 */
import type { Ticket } from "./ticket.js"

/** Why one open ticket goes before another: the critical path first, then the widest unblock. */
export interface Priority {
  readonly number: number
  /** The longest run of open tickets waiting behind this one (0: nothing waits on it). */
  readonly chain: number
  /** How many open tickets wait behind this one, directly or transitively, each counted once. */
  readonly unblocks: number
  /** One line for people: "unblocks 4, chain of 3", or "unblocks nothing". */
  readonly reason: string
}

/** Orders priorities: longer chain first, then more unblocked, then the lower ticket number. */
export const comparePriority = (a: Priority, b: Priority): number => b.chain - a.chain || b.unblocks - a.unblocks || a.number - b.number

/**
 * The priority of every open ticket, in build order. Only open tickets count as waiting, and a
 * closed ticket ends a chain. A cycle in `blockedBy` terminates: an edge back into the ticket being
 * walked is ignored.
 */
export function prioritize(tickets: readonly Ticket[]): readonly Priority[] {
  const open = tickets.filter((t) => t.open)
  const openNumbers = new Set(open.map((t) => t.number))
  const waiting = new Map<number, number[]>()
  for (const t of open) {
    for (const blocker of new Set(t.blockedBy)) {
      if (!openNumbers.has(blocker) || blocker === t.number) continue
      waiting.set(blocker, [...(waiting.get(blocker) ?? []), t.number])
    }
  }
  const behind = (n: number): readonly number[] => waiting.get(n) ?? []

  const chains = new Map<number, number>()
  const walking = new Set<number>()
  const chain = (n: number): number => {
    const known = chains.get(n)
    if (known !== undefined) return known
    walking.add(n)
    let longest = 0
    for (const next of behind(n)) if (!walking.has(next)) longest = Math.max(longest, 1 + chain(next))
    walking.delete(n)
    chains.set(n, longest)
    return longest
  }

  const unblocks = (n: number): number => {
    const seen = new Set<number>([n])
    const stack = [...behind(n)]
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      if (seen.has(next)) continue
      seen.add(next)
      stack.push(...behind(next))
    }
    return seen.size - 1
  }

  return open
    .map((t): Priority => {
      const c = chain(t.number)
      const u = unblocks(t.number)
      return { number: t.number, chain: c, unblocks: u, reason: u === 0 ? "unblocks nothing" : `unblocks ${u}, chain of ${c}` }
    })
    .sort(comparePriority)
}
