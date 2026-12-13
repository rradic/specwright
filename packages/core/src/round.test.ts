import { describe, expect, test } from "vitest"
import { emptyPlan, planRound, prioritize, type Ticket } from "./index.js"

/** A ready ticket; `touches` lists its keys, or `undefined` for a ticket with no Touches. */
const ticket = (number: number, touches: string[] | undefined, blockedBy: number[] = []): Ticket => ({
  number,
  title: `Ticket ${number}`,
  spec: 1,
  open: true,
  labels: ["ticket", "ready-for-agent"],
  blockedBy,
  owner: undefined,
  touches: touches && new Set(touches)
})

/** Plan a round over `ready`, with priority from `all` (the spec's open tickets). */
const plan = (ready: Ticket[], maxParallel: number, all: Ticket[] = ready) => planRound({ ready, priorities: prioritize(all), maxParallel })

const numbers = (tickets: readonly { ticket: Ticket }[]) => tickets.map((g) => g.ticket.number)

describe("planRound", () => {
  test("takes disjoint tickets in priority order, each with its priority reason", () => {
    //   #3 ──► #5 ──► #6      (#5 waits on #3, #6 on #5; #5 and #6 not ready)
    //   #4 ──► #7
    //   #2
    const ready = [ticket(2, ["core:a"]), ticket(3, ["core:b"]), ticket(4, ["core:c"])]
    const all = [...ready, ticket(5, ["core:d"], [3]), ticket(6, ["core:e"], [5]), ticket(7, ["core:f"], [4])]
    const round = plan(ready, 4, all)
    expect(round.goes.map((g) => [g.ticket.number, g.priority.reason])).toEqual([
      [3, "unblocks 2, chain of 2"],
      [4, "unblocks 1, chain of 1"],
      [2, "unblocks nothing"]
    ])
    expect(round.waits).toEqual([])
    expect(round.slots).toEqual({ free: 1, empty: [{ kind: "exhausted", sentence: "frontier exhausted" }] })
  })

  test("a ticket whose Touches meet a taken ticket's waits, naming the key and the ticket", () => {
    // #2, #3 and #4 are independent; #3 shares core:round with #2, #4 shares nothing.
    const ready = [ticket(2, ["core:round", "core:ticket"]), ticket(3, ["desktop:graph", "core:round"]), ticket(4, ["core:events"])]
    const round = plan(ready, 4)
    expect(numbers(round.goes)).toEqual([2, 4])
    expect(round.waits).toEqual([
      {
        ticket: ready[1],
        reason: { kind: "touches", clashes: [{ key: "core:round", ticket: 2 }], sentence: "touches `core:round` (#2)" }
      }
    ])
    expect(round.slots).toEqual({
      free: 2,
      empty: [{ kind: "touches", tickets: [3], sentence: "Touches clash: #3" }]
    })
  })

  test("a ticket with no Touches goes when first, and then nothing joins it", () => {
    //   #2 ──► #5       #2 has no Touches and goes first by priority
    //   #3, #4
    const ready = [ticket(2, undefined), ticket(3, ["core:a"]), ticket(4, ["core:b"])]
    const round = plan(ready, 4, [...ready, ticket(5, ["core:c"], [2])])
    expect(numbers(round.goes)).toEqual([2])
    expect(round.waits.map((w) => [w.ticket.number, w.reason])).toEqual([
      [3, { kind: "after-alone", ticket: 2, sentence: "#2 runs alone" }],
      [4, { kind: "after-alone", ticket: 2, sentence: "#2 runs alone" }]
    ])
    expect(round.slots).toEqual({ free: 3, empty: [{ kind: "alone-going", ticket: 2, sentence: "#2 runs alone" }] })
  })

  test("a `shared` ticket that is not first waits", () => {
    //   #2 ──► #5       #2 goes first; #3 is `shared`, #4 has no Touches
    const ready = [ticket(2, ["core:a"]), ticket(3, ["shared"]), ticket(4, undefined)]
    const round = plan(ready, 4, [...ready, ticket(5, ["core:c"], [2])])
    expect(numbers(round.goes)).toEqual([2])
    expect(round.waits.map((w) => [w.ticket.number, w.reason])).toEqual([
      [3, { kind: "runs-alone", sentence: "runs alone" }],
      [4, { kind: "runs-alone", sentence: "runs alone" }]
    ])
    expect(round.slots).toEqual({
      free: 3,
      empty: [
        { kind: "alone-waiting", ticket: 3, sentence: "#3 waits to run alone" },
        { kind: "alone-waiting", ticket: 4, sentence: "#4 waits to run alone" }
      ]
    })
  })

  test("a `shared` ticket first in priority goes alone and blocks the rest", () => {
    //   #2 ──► #5       #2 is `shared` and goes first; #3 and #4 are disjoint but wait
    const ready = [ticket(2, ["shared"]), ticket(3, ["core:a"]), ticket(4, ["core:b"])]
    const round = plan(ready, 4, [...ready, ticket(5, ["core:c"], [2])])
    expect(numbers(round.goes)).toEqual([2])
    expect(round.waits.map((w) => [w.ticket.number, w.reason.kind])).toEqual([
      [3, "after-alone"],
      [4, "after-alone"]
    ])
    expect(round.slots.empty).toEqual([{ kind: "alone-going", ticket: 2, sentence: "#2 runs alone" }])
  })

  test("a ready ticket with no priority is an error", () => {
    expect(() => planRound({ ready: [ticket(2, ["a"])], priorities: [], maxParallel: 2 })).toThrow("#2")
  })

  test("past the parallel limit the rest wait, and no slot is free", () => {
    // #2..#5 are independent and disjoint; the limit is 2.
    const ready = [ticket(2, ["a"]), ticket(3, ["b"]), ticket(4, ["c"]), ticket(5, ["d"])]
    const round = plan(ready, 2)
    expect(numbers(round.goes)).toEqual([2, 3])
    expect(round.waits.map((w) => [w.ticket.number, w.reason])).toEqual([
      [4, { kind: "limit", sentence: "parallel limit reached" }],
      [5, { kind: "limit", sentence: "parallel limit reached" }]
    ])
    expect(round.slots).toEqual({ free: 0, empty: [] })
  })

  test("an empty frontier leaves every slot empty", () => {
    expect(plan([], 3)).toEqual({ goes: [], waits: [], slots: { free: 3, empty: [{ kind: "exhausted", sentence: "frontier exhausted" }] } })
  })
})

describe("emptyPlan (#54)", () => {
  const blocked = { ticket: ticket(9, ["a"], [8]), reasons: [{ kind: "blocked" as const, blockers: [8], sentence: "blocked by #8" }] }

  test("a plan with a ticket going is not empty", () => {
    expect(emptyPlan(plan([ticket(1, ["a"])], 2))).toBeUndefined()
  })

  test("nothing going while open tickets wait: nothing can start now", () => {
    expect(emptyPlan({ ...plan([], 2), waiting: [blocked] })).toBe("nothing-can-start")
  })

  test("nothing going and nothing open: every ticket is done", () => {
    expect(emptyPlan({ ...plan([], 2), waiting: [] })).toBe("all-done")
  })
})
