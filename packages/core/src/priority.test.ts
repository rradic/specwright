import { describe, expect, test } from "vitest"
import { prioritize, type Ticket } from "./index.js"

/** An open ticket blocked by `blockedBy`; everything else is irrelevant to priority. */
const ticket = (number: number, blockedBy: number[] = [], open = true): Ticket => ({
  number,
  title: `Ticket ${number}`,
  spec: 1,
  open,
  labels: ["ticket", "ready-for-agent"],
  blockedBy,
  owner: undefined,
  touches: new Set([`core:t${number}`])
})

const summary = (tickets: Ticket[]) => prioritize(tickets).map(({ chain, number, unblocks }) => ({ number, chain, unblocks }))

describe("prioritize", () => {
  test("puts the critical path first, then the widest unblock, then the rest", () => {
    // 2 ← 3 ← 4 ← 5     (3 waits on 2, 4 on 3, 5 on 4)
    // 6 ← 7, 6 ← 8
    // 9
    const tickets = [ticket(9), ticket(8, [6]), ticket(7, [6]), ticket(6), ticket(5, [4]), ticket(4, [3]), ticket(3, [2]), ticket(2)]
    const order = summary(tickets)
    expect(order.filter((p) => [2, 6, 9].includes(p.number))).toEqual([
      { number: 2, chain: 3, unblocks: 3 },
      { number: 6, chain: 1, unblocks: 2 },
      { number: 9, chain: 0, unblocks: 0 }
    ])
  })

  test("counts a ticket reached by two paths once", () => {
    //     2
    //   ↙   ↘
    //  3     4
    //   ↘   ↙
    //     5
    const tickets = [ticket(2), ticket(3, [2]), ticket(4, [2]), ticket(5, [3, 4])]
    expect(summary(tickets)[0]).toEqual({ number: 2, chain: 2, unblocks: 3 })
  })

  test("orders equal priority by the lower ticket number", () => {
    // 12 ← 13, 10 ← 11: same chain, same unblocks
    const tickets = [ticket(12), ticket(13, [12]), ticket(10), ticket(11, [10])]
    expect(summary(tickets).map((p) => p.number)).toEqual([10, 12, 11, 13])
  })

  test("does not count closed tickets waiting behind it, nor rank closed tickets", () => {
    // 2 ← 3 (closed), 2 ← 5: only #5 still waits behind #2
    const tickets = [ticket(2), ticket(3, [2], false), ticket(5, [2])]
    expect(summary(tickets)).toEqual([
      { number: 2, chain: 1, unblocks: 1 },
      { number: 5, chain: 0, unblocks: 0 }
    ])
  })

  test("terminates on a cycle without throwing", () => {
    // 2 ← 3 ← 4 ← 2, and 5 waits on 4
    const tickets = [ticket(2, [4]), ticket(3, [2]), ticket(4, [3]), ticket(5, [4])]
    const order = summary(tickets)
    expect(order.map((p) => p.number).sort()).toEqual([2, 3, 4, 5])
    expect(order.find((p) => p.number === 4)?.unblocks).toBe(3)
  })

  test("gives a one-line reason per ticket", () => {
    // 2 ← 3 ← 4 ← 5, 2 ← 6; 9 alone
    const tickets = [ticket(2), ticket(3, [2]), ticket(4, [3]), ticket(5, [4]), ticket(6, [2]), ticket(9)]
    const reasons = new Map(prioritize(tickets).map((p) => [p.number, p.reason]))
    expect(reasons.get(2)).toBe("unblocks 4, chain of 3")
    expect(reasons.get(9)).toBe("unblocks nothing")
  })
})
