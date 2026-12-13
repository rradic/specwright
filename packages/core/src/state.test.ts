import { describe, expect, test } from "vitest"
import { markReadyRefusal, stateMarkedReady, TICKET_STATES, type Ticket, type TicketState, ticketState } from "./index.js"

const ticket = (number: number, over: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  spec: 1,
  open: true,
  labels: ["ticket", "ready-for-agent"],
  blockedBy: [],
  owner: undefined,
  touches: new Set([`core:t${number}`]),
  ...over
})

const none = new Set<number>()
const run = { done: none, inProgress: none, failed: none }

describe("ticketState", () => {
  test("Done: closed, or open but in the done set (merged into the lane)", () => {
    expect(ticketState(ticket(2, { open: false }), run)).toBe("done")
    expect(ticketState(ticket(2), { ...run, done: new Set([2]) })).toBe("done")
  })

  test("Done wins over the run's sets: a ticket merged this run is no longer in progress or failed", () => {
    const sets = { done: new Set([2]), inProgress: new Set([2]), failed: new Set([2]) }
    expect(ticketState(ticket(2), sets)).toBe("done")
  })

  test("In progress: a worker is building it this run", () => {
    expect(ticketState(ticket(3), { ...run, inProgress: new Set([3]) })).toBe("in-progress")
  })

  test("Failed: open and in the failed set (its last run did not land it)", () => {
    expect(ticketState(ticket(4), { ...run, failed: new Set([4]) })).toBe("failed")
  })

  test("Ready: open, ready-for-agent, every blocker done", () => {
    //   #2 (done) ──► #5
    expect(ticketState(ticket(5, { blockedBy: [2] }), { ...run, done: new Set([2]) })).toBe("ready")
  })

  test("Blocked: open with a blocker not in the done set", () => {
    //   #2 (not done) ──► #6
    expect(ticketState(ticket(6, { blockedBy: [2] }), run)).toBe("blocked")
  })

  test("Not ready: open, no blocker left, but not ready-for-agent (waiting on triage)", () => {
    //   #2 (done) ──► #9 (needs-triage)
    const t = ticket(9, { labels: ["ticket", "needs-triage"], blockedBy: [2] })
    expect(ticketState(t, { ...run, done: new Set([2]) })).toBe("not-ready")
  })

  test("a ticket both blocked and not ready is Blocked", () => {
    //   #2 (open) ──► #10 (needs-triage)
    expect(ticketState(ticket(10, { labels: ["needs-triage"], blockedBy: [2] }), run)).toBe("blocked")
  })

  test("the state is a name only, one of six", () => {
    const names: readonly TicketState[] = ["not-ready", "blocked", "ready", "in-progress", "failed", "done"]
    expect([...TICKET_STATES].sort()).toEqual([...names].sort())
  })
})

describe("marking a ticket ready-for-agent (#84)", () => {
  test("applies to a ticket not ready or blocked, whose label may be missing", () => {
    expect(markReadyRefusal("not-ready")).toBeUndefined()
    expect(markReadyRefusal("blocked")).toBeUndefined()
  })

  test("refuses a ticket that has the label already, is being built or is done, saying which", () => {
    expect(markReadyRefusal("ready")).toBe("ready")
    expect(markReadyRefusal("failed")).toBe("failed")
    expect(markReadyRefusal("in-progress")).toBe("in-progress")
    expect(markReadyRefusal("done")).toBe("done")
  })

  test("turns a not-ready ticket ready; a blocked one stays blocked", () => {
    expect(stateMarkedReady("not-ready")).toBe("ready")
    expect(stateMarkedReady("blocked")).toBe("blocked")
  })
})
