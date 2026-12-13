/**
 * The contract every `Tracker` shows, whatever its source (spec #11). Each source's test file
 * calls `trackerContract` with a function that seeds a fresh project with items and returns a
 * tracker over it: the local tracker writes files into a real git repo, the GitHub tracker (spec
 * 3) fills a fake HTTP server. Cases go through the public interface only.
 */
import { describe, expect, test } from "vitest"
import type { Tracker } from "./tracker.js"

/** An item to seed, as a source-neutral record. */
export interface SeedItem {
  readonly number: number
  readonly title: string
  /** The parent spec's number; absent for a spec. */
  readonly parent?: number
  readonly status?: "open" | "closed"
  readonly labels?: readonly string[]
  readonly blockedBy?: readonly number[]
  readonly body?: string
  /**
   * The item exists only on its spec's lane, `spec-<parent>-<slug>` (local): it was made there and
   * not merged yet. A source without lanes seeds it like any other item.
   */
  readonly onlyOnLane?: boolean
}

export interface ContractOptions {
  /**
   * The source numbers items itself, so two items can share a number (local, after two branches
   * merged) and `renumber` works. GitHub numbers its issues and skips these cases.
   */
  readonly numbering: boolean
  /**
   * An item's state is read through the lanes' git history (local): a lane of another spec, or two
   * lanes for one spec, change what reading an item sees. On GitHub an issue's state is the
   * issue's own, so these cases are local-only.
   */
  readonly lanesInReads: boolean
}

/**
 * A spec's lane (ADR 0002), cut from the base branch after the items are seeded there: on it,
 * `closed` items are closed by one commit; `merged` then merges the lane into the base branch.
 */
export interface SeedLane {
  readonly spec: number
  /** The lane is the branch `spec-<spec>-<slug>`. */
  readonly slug: string
  readonly closed?: readonly number[]
  readonly merged?: boolean
}

/** Seeds the items on the base branch, then each lane in order. */
export type SeedTracker = (items: readonly SeedItem[], lanes?: readonly SeedLane[]) => Promise<Tracker>

const SPEC: SeedItem = {
  number: 1,
  title: "Spec: Ticket graph",
  labels: ["spec"],
  body: "## Problem\n\nNo graph.\n"
}
const READ: SeedItem = {
  number: 2,
  title: "Read the DAG",
  parent: 1,
  labels: ["ticket", "ready-for-agent"],
  body: "## What to build\n\nRead it.\n\n## Touches\n\n- `engine:dag`\n- `Core:Graph`\n"
}
const DRAW: SeedItem = {
  number: 3,
  title: "Draw the DAG",
  parent: 1,
  status: "closed",
  labels: ["ticket"],
  blockedBy: [2],
  body: "## What to build\n\nDraw it.\n"
}
const OTHER_SPEC: SeedItem = { number: 4, title: "Spec: Kanban", labels: ["spec"], body: "## Problem\n\nNone.\n" }
const OTHER_TICKET: SeedItem = { number: 5, title: "Board", parent: 4, labels: ["ticket"], body: "Board.\n" }

const ALL = [SPEC, READ, DRAW, OTHER_SPEC, OTHER_TICKET]
/** Spec 4's ticket, blocked by spec 1's ticket 2: a blocker in another spec. */
const CROSS: SeedItem = { number: 6, title: "Board filters", parent: 4, labels: ["ticket"], blockedBy: [2], body: "Filters.\n" }

const openness = async (tracker: Tracker, spec: number) => (await tracker.tickets(spec)).value.map((t) => [t.number, t.open] as const)

/** The message a rejected tracker call failed with. */
const messageOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "resolved",
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  )

/** The tag a rejected tracker call failed with. */
const tagOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (e: unknown) => (e as { _tag?: unknown })._tag
  )

export function trackerContract(source: string, seed: SeedTracker, { numbering, lanesInReads }: ContractOptions): void {
  describe(`Tracker contract: ${source}`, () => {
    test("a spec's tickets, in number order, as core Tickets with no owner", async () => {
      const tracker = await seed(ALL)
      const { value, diagnostics } = await tracker.tickets(1)
      expect(value).toEqual([
        {
          number: 2,
          title: "Read the DAG",
          spec: 1,
          open: true,
          labels: ["ticket", "ready-for-agent"],
          blockedBy: [],
          owner: undefined,
          touches: new Set(["engine:dag", "core:graph"])
        },
        {
          number: 3,
          title: "Draw the DAG",
          spec: 1,
          open: false,
          labels: ["ticket"],
          blockedBy: [2],
          owner: undefined,
          touches: undefined
        }
      ])
      expect(diagnostics).toEqual([])
    })

    test("a spec, with its body", async () => {
      const tracker = await seed(ALL)
      const { value } = await tracker.spec(1)
      expect(value.ticket).toEqual({
        number: 1,
        title: "Spec: Ticket graph",
        spec: undefined,
        open: true,
        labels: ["spec"],
        blockedBy: [],
        owner: undefined,
        touches: undefined
      })
      expect(value.body.trim()).toBe("## Problem\n\nNo graph.")
    })

    test("every spec in number order, with its ticket count and whether it is open", async () => {
      const tracker = await seed([...ALL, { number: 7, title: "Spec: Done", labels: ["spec"], status: "closed", body: "Done.\n" }])
      const { value, diagnostics } = await tracker.specs()
      expect(value).toEqual([
        { number: 1, title: "Spec: Ticket graph", open: true, tickets: 2 },
        { number: 4, title: "Spec: Kanban", open: true, tickets: 1 },
        { number: 7, title: "Spec: Done", open: false, tickets: 0 }
      ])
      expect(diagnostics).toEqual([])
    })

    test("one item, with its body", async () => {
      const tracker = await seed(ALL)
      const { value } = await tracker.item(2)
      expect(value.ticket.title).toBe("Read the DAG")
      expect(value.ticket.spec).toBe(1)
      expect(value.body.trim()).toBe("## What to build\n\nRead it.\n\n## Touches\n\n- `engine:dag`\n- `Core:Graph`")
    })

    test("a number nothing has is NotFound; a ticket's number is not a spec", async () => {
      const tracker = await seed(ALL)
      expect(await tagOf(tracker.item(99))).toBe("NotFound")
      expect(await tagOf(tracker.spec(99))).toBe("NotFound")
      expect(await tagOf(tracker.tickets(99))).toBe("NotFound")
      expect(await tagOf(tracker.spec(2))).toBe("NotFound")
    })

    test("a blocked_by cycle reports each member with the cycle's path, and the read still ends", async () => {
      // 2 is blocked by 3, 3 by 4, 4 by 2; 5 waits on the cycle but isn't in it.
      const tracker = await seed([
        SPEC,
        { number: 2, title: "Two", parent: 1, blockedBy: [3] },
        { number: 3, title: "Three", parent: 1, blockedBy: [4] },
        { number: 4, title: "Four", parent: 1, blockedBy: [2] },
        { number: 5, title: "Five", parent: 1, blockedBy: [2] }
      ])
      const { value, diagnostics } = await tracker.tickets(1)
      expect(value.map((t) => [t.number, t.open, t.blockedBy])).toEqual([
        [2, true, [3]],
        [3, true, [4]],
        [4, true, [2]],
        [5, true, [2]]
      ])
      const cycles = diagnostics.filter((d) => d.kind === "cycle")
      expect(cycles.map((d) => [d.item, d.level])).toEqual([
        [2, "warning"],
        [3, "warning"],
        [4, "warning"]
      ])
      expect(cycles[0]?.reason).toContain("#2 → #3 → #4 → #2")
      expect(cycles[1]?.reason).toContain("#3 → #4 → #2 → #3")
      expect(cycles[2]?.reason).toContain("#4 → #2 → #3 → #4")
      expect((await tracker.item(3)).diagnostics.map((d) => d.kind)).toEqual(["cycle"])
    })

    describe.runIf(numbering)("numbers", () => {
      test("a number used only on a lane is taken: the next number is past it", async () => {
        // #9 was made on spec 1's lane and isn't in the working tree, so the next free number is 10.
        const tracker = await seed([SPEC, READ, { number: 9, title: "Made on the lane", parent: 1, labels: ["ticket"], onlyOnLane: true }])
        expect((await tracker.tickets(1)).value.map((t) => t.number)).toEqual([2])
        expect(await tracker.renumber(2)).toBe(10)
        expect((await tracker.item(10)).value.ticket.title).toBe("Read the DAG")
        expect(await tagOf(tracker.item(2))).toBe("NotFound")
      })

      test("a duplicate after a merge: both are errors and left out until renumber moves one", async () => {
        // Spec 1's lane made ticket #5 while main made spec 4 with its own #5; both are merged now.
        // #7 (spec 1) waits on spec 1's #5, #6 (spec 4) on spec 4's.
        const tracker = await seed([
          SPEC,
          { number: 5, title: "Lane five", parent: 1, labels: ["ticket"] },
          { number: 7, title: "After lane five", parent: 1, labels: ["ticket"], blockedBy: [5] },
          OTHER_SPEC,
          { number: 5, title: "Main five", parent: 4, labels: ["ticket"] },
          { number: 6, title: "After main five", parent: 4, labels: ["ticket"], blockedBy: [5] }
        ])
        const one = await tracker.tickets(1)
        const four = await tracker.tickets(4)
        expect(one.value.map((t) => t.number)).toEqual([7])
        expect(four.value.map((t) => t.number)).toEqual([6])
        const duplicates = [...one.diagnostics, ...four.diagnostics].filter((d) => d.kind === "duplicate")
        expect(duplicates.map((d) => [d.item, d.level])).toEqual([
          [5, "error"],
          [5, "error"]
        ])
        expect(duplicates[0]?.file).not.toBe(duplicates[1]?.file)
        expect(await tagOf(tracker.renumber(5))).toBe("Invalid")

        // Renumber spec 4's #5: it becomes #8 (one past 7), and #6 follows it; spec 1's #5 keeps 5.
        expect(await tracker.renumber(5, duplicates[1]?.file)).toBe(8)
        const after = { one: await tracker.tickets(1), four: await tracker.tickets(4) }
        expect(after.one.value.map((t) => [t.number, t.title, t.blockedBy])).toEqual([
          [5, "Lane five", []],
          [7, "After lane five", [5]]
        ])
        expect(after.four.value.map((t) => [t.number, t.title, t.blockedBy])).toEqual([
          [6, "After main five", [8]],
          [8, "Main five", []]
        ])
        expect([...after.one.diagnostics, ...after.four.diagnostics]).toEqual([])
      })
    })

    describe("lane status (ADR 0002)", () => {
      test("with no lane, the working tree alone decides", async () => {
        const tracker = await seed(ALL)
        expect(await openness(tracker, 1)).toEqual([
          [2, true],
          [3, false]
        ])
      })

      test("a ticket open on the base branch and closed on its spec's lane reads as closed", async () => {
        const tracker = await seed(ALL, [{ spec: 1, slug: "ticket-graph", closed: [2] }])
        expect(await openness(tracker, 1)).toEqual([
          [2, false],
          [3, false]
        ])
        expect((await tracker.item(2)).value.ticket.open).toBe(false)
        expect((await tracker.done(1)).has(2)).toBe(true)
      })

      test.runIf(lanesInReads)("only the spec's own lane counts: spec-1- does not match spec-10-", async () => {
        const tracker = await seed(ALL, [{ spec: 10, slug: "elsewhere", closed: [2] }])
        expect((await tracker.item(2)).value.ticket.open).toBe(true)
      })

      test.runIf(lanesInReads)("two lanes for one spec: reading it is Invalid, naming both", async () => {
        const tracker = await seed(ALL, [
          { spec: 1, slug: "ticket-graph" },
          { spec: 1, slug: "graph-again" }
        ])
        expect(await tagOf(tracker.tickets(1))).toBe("Invalid")
        expect(await tagOf(tracker.item(2))).toBe("Invalid")
        const message = await messageOf(tracker.tickets(1))
        expect(message).toContain("spec-1-ticket-graph")
        expect(message).toContain("spec-1-graph-again")
        expect(await openness(tracker, 4)).toEqual([[5, true]])
      })

      test("a blocker in another spec closed only on that spec's lane is still in flight", async () => {
        const tracker = await seed([...ALL, CROSS], [{ spec: 1, slug: "ticket-graph", closed: [2] }])
        expect((await tracker.done(4)).has(2)).toBe(false)
      })

      test("a blocker in another spec is done once it is closed on the base branch", async () => {
        const tracker = await seed([...ALL, CROSS], [{ spec: 1, slug: "ticket-graph", closed: [2], merged: true }])
        const done = await tracker.done(4)
        expect(done.has(2)).toBe(true)
        expect(done.has(6)).toBe(false)
      })
    })

    describe("landed", () => {
      test("no lane has not landed", async () => {
        const tracker = await seed(ALL)
        expect(await tracker.landed(1)).toBe(false)
      })

      test("a lane with work the base branch lacks has not landed", async () => {
        const tracker = await seed(ALL, [{ spec: 1, slug: "ticket-graph", closed: [2] }])
        expect(await tracker.landed(1)).toBe(false)
      })

      test("a lane merged into the base branch has landed", async () => {
        const tracker = await seed(ALL, [{ spec: 1, slug: "ticket-graph", closed: [2], merged: true }])
        expect(await tracker.landed(1)).toBe(true)
      })

      test("two lanes for one spec are Invalid", async () => {
        const tracker = await seed(ALL, [
          { spec: 1, slug: "ticket-graph" },
          { spec: 1, slug: "graph-again" }
        ])
        expect(await tagOf(tracker.landed(1))).toBe("Invalid")
      })
    })

    describe("writes", () => {
      test("close closes an item; setLabels replaces its labels", async () => {
        const tracker = await seed(ALL)
        await tracker.close(2)
        await tracker.setLabels(2, ["ticket", "needs-info"])
        const { value } = await tracker.item(2)
        expect(value.ticket.open).toBe(false)
        expect(value.ticket.labels).toEqual(["ticket", "needs-info"])
      })

      test("claim then release leaves the ticket as it was", async () => {
        const tracker = await seed(ALL)
        const before = await tracker.item(2)
        await tracker.claim(2)
        await tracker.release(2)
        expect((await tracker.item(2)).value.ticket).toEqual(before.value.ticket)
      })

      test("editBody with the hash from the read replaces the body", async () => {
        const tracker = await seed(ALL)
        const { value } = await tracker.item(2)
        await tracker.editBody(2, "## What to build\n\nRead it twice.\n", value.hash)
        expect((await tracker.item(2)).value.body.trim()).toBe("## What to build\n\nRead it twice.")
      })

      test("editBody after the item changed is a Conflict and writes nothing", async () => {
        const tracker = await seed(ALL)
        const { value } = await tracker.item(2)
        await tracker.setLabels(2, ["ticket"])
        const changed = await tracker.item(2)
        expect(await tagOf(tracker.editBody(2, "Mine.\n", value.hash))).toBe("Conflict")
        expect(await tracker.item(2)).toEqual(changed)
      })

      test("writes to a number nothing has are NotFound", async () => {
        const tracker = await seed(ALL)
        expect(await tagOf(tracker.close(99))).toBe("NotFound")
        expect(await tagOf(tracker.comment(99, "hi"))).toBe("NotFound")
        expect(await tagOf(tracker.setLabels(99, []))).toBe("NotFound")
        expect(await tagOf(tracker.editBody(99, "", ""))).toBe("NotFound")
      })
    })

    describe("create and withdraw (#62)", () => {
      test("create makes a ticket under its spec with its blockers, and reads it back", async () => {
        const tracker = await seed(ALL)
        const number = await tracker.create({
          title: "Zoom the DAG",
          body: "## What to build\n\nZoom.\n\n## Touches\n\n- `desktop:graph`\n",
          labels: ["ticket"],
          parent: 1,
          blockedBy: [2, 3]
        })
        expect(number).toBeGreaterThan(5)
        const created = (await tracker.tickets(1)).value.find((t) => t.number === number)
        expect(created).toEqual({
          number,
          title: "Zoom the DAG",
          spec: 1,
          open: true,
          labels: ["ticket"],
          blockedBy: [2, 3],
          owner: undefined,
          touches: new Set(["desktop:graph"])
        })
        expect((await tracker.item(number)).value.body).toContain("Zoom.")
      })

      test("create makes a spec the specs list counts", async () => {
        const tracker = await seed(ALL)
        const number = await tracker.create({ title: "Spec: Search", body: "## Problem\n\nNo search.\n", labels: ["spec"] })
        expect((await tracker.specs()).value.find((s) => s.number === number)).toEqual({
          number,
          title: "Spec: Search",
          open: true,
          tickets: 0
        })
        expect((await tracker.spec(number)).value.body).toContain("No search.")
      })

      test("a ticket under a number that is no spec is NotFound", async () => {
        const tracker = await seed(ALL)
        expect(await tagOf(tracker.create({ title: "Lost", body: "", labels: ["ticket"], parent: 99 }))).toBe("NotFound")
      })

      test("withdraw takes a created ticket out of its spec's open tickets", async () => {
        const tracker = await seed(ALL)
        const number = await tracker.create({ title: "Zoom", body: "Zoom.\n", labels: ["ticket"], parent: 1 })
        await tracker.withdraw(number)
        expect((await openness(tracker, 1)).filter(([, open]) => open)).toEqual([[2, true]])
        expect(await tagOf(tracker.withdraw(99))).toBe("NotFound")
      })
    })
  })
}
