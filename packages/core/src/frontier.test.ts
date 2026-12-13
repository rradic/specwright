import { describe, expect, test } from "vitest"
import { frontier, type Ticket } from "./index.js"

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

const ME = "ada"
const none = new Set<number>()

describe("frontier", () => {
  test("a ready ticket: open, ready-for-agent, mine or nobody's, every blocker done", () => {
    //   #2 (done) ──► #3 (mine)
    //   #2 (done) ──► #4 (nobody's)
    const tickets = [ticket(2, { open: false }), ticket(3, { blockedBy: [2], owner: ME }), ticket(4, { blockedBy: [2] })]
    const { ready, waiting } = frontier({ tickets, done: new Set([2]), me: ME })
    expect(ready.map((t) => t.number)).toEqual([3, 4])
    expect(waiting).toEqual([])
  })

  test("a blocker closed but still in flight (not in the done set) keeps its dependent waiting", () => {
    //   #4 (closed on another lane, not done) ──► #5
    //   #7 (open)                             ──► #5
    const tickets = [ticket(4, { open: false }), ticket(7), ticket(5, { blockedBy: [7, 4] })]
    const { ready, waiting } = frontier({ tickets, done: none, me: ME })
    expect(ready.map((t) => t.number)).toEqual([7])
    expect(waiting).toEqual([
      {
        ticket: tickets[2],
        reasons: [{ kind: "blocked", blockers: [4, 7], sentence: "blocked by #4, #7" }]
      }
    ])
  })

  test("a blocker outside the given tickets counts until it is in the done set", () => {
    // #9 (another spec's ticket, not listed) ──► #10
    expect(frontier({ tickets: [ticket(10, { blockedBy: [9] })], done: none, me: ME }).waiting[0]?.reasons).toEqual([
      { kind: "blocked", blockers: [9], sentence: "blocked by #9" }
    ])
    expect(frontier({ tickets: [ticket(10, { blockedBy: [9] })], done: new Set([9]), me: ME }).ready.map((t) => t.number)).toEqual([10])
  })

  test("a ticket waiting for several reasons lists every one, each with its sentence", () => {
    //   #2 (open) ──► #6 (needs-triage, owned by grace)
    const tickets = [ticket(2), ticket(6, { labels: ["ticket", "needs-triage"], owner: "grace", blockedBy: [2] })]
    const { ready, waiting } = frontier({ tickets, done: none, me: ME })
    expect(ready.map((t) => t.number)).toEqual([2])
    expect(waiting).toEqual([
      {
        ticket: tickets[1],
        reasons: [
          { kind: "not-ready", sentence: "not ready-for-agent" },
          { kind: "owned", owner: "grace", sentence: "owned by grace" },
          { kind: "blocked", blockers: [2], sentence: "blocked by #2" }
        ]
      }
    ])
  })

  test("closed, done and skipped tickets appear in neither list", () => {
    //   #2 closed, #3 done (merged, still open), #4 failed this run, #5 ready
    const tickets = [ticket(2, { open: false }), ticket(3), ticket(4), ticket(5)]
    const { ready, waiting } = frontier({ tickets, done: new Set([3]), me: ME, skip: new Set([4]) })
    expect(ready.map((t) => t.number)).toEqual([5])
    expect(waiting).toEqual([])
  })

  test("with no current user, only unowned tickets are ready", () => {
    const tickets = [ticket(2), ticket(3, { owner: ME })]
    const { ready, waiting } = frontier({ tickets, done: none, me: undefined })
    expect(ready.map((t) => t.number)).toEqual([2])
    expect(waiting.map((w) => w.reasons)).toEqual([[{ kind: "owned", owner: ME, sentence: `owned by ${ME}` }]])
  })

  test("a ticket with a take-over waits as taken over in a session, and a skipped one stays out", () => {
    //   #3 taken over (its worktree exists), #4 taken over and failed this run, #5 ready
    const tickets = [ticket(3), ticket(4), ticket(5)]
    const { ready, waiting } = frontier({ tickets, done: none, me: ME, skip: new Set([4]), takenOver: new Set([3, 4]) })
    expect(ready.map((t) => t.number)).toEqual([5])
    expect(waiting).toEqual([{ ticket: tickets[0], reasons: [{ kind: "taken-over", sentence: "taken over in a session" }] }])
  })
})
