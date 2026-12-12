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
}

export type SeedTracker = (items: readonly SeedItem[]) => Promise<Tracker>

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

/** The tag a rejected tracker call failed with. */
const tagOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (e: unknown) => (e as { _tag?: unknown })._tag
  )

export function trackerContract(source: string, seed: SeedTracker): void {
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
  })
}
