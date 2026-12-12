/**
 * Cycles in `blocked_by` (spec #11, ticket #13): a ticket that waits, directly or through others,
 * on itself is never ready. Pure: plain data in, plain data out, and it always terminates.
 */
import type { Ticket } from "./ticket.js"

/**
 * Every ticket that is in a `blockedBy` cycle, with the shortest such cycle through it: the path
 * from the ticket along its blockers back to itself, so `[2, 3, 4, 2]` reads "2 is blocked by 3,
 * 3 by 4, 4 by 2". Blockers that aren't in `tickets` lead nowhere.
 */
export function blockerCycles(tickets: readonly Pick<Ticket, "number" | "blockedBy">[]): ReadonlyMap<number, readonly number[]> {
  const blockers = new Map(tickets.map((t) => [t.number, t.blockedBy]))
  const cycles = new Map<number, readonly number[]>()
  for (const { number } of tickets) {
    // Breadth first from the ticket's blockers, so the first way back is the shortest.
    const cameFrom = new Map<number, number>()
    const queue = [number]
    let found = false
    for (let i = 0; i < queue.length && !found; i++) {
      const at = queue[i] as number
      for (const next of blockers.get(at) ?? []) {
        if (!blockers.has(next) || cameFrom.has(next)) continue
        cameFrom.set(next, at)
        if (next === number) {
          found = true
          break
        }
        queue.push(next)
      }
    }
    if (!found) continue
    const back = [number]
    for (let at = cameFrom.get(number) as number; at !== number; at = cameFrom.get(at) as number) back.push(at)
    cycles.set(number, [number, ...back.slice(1).reverse(), number])
  }
  return cycles
}
