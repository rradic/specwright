/**
 * The chat's tracker tools (ADR 0007, ticket #62) against a real Tracker of each source: each
 * source's tracker test calls `trackerToolsContract` with its seed, as it does `trackerContract`.
 */
import { describe, expect, test } from "vitest"
import type { SeedItem, SeedTracker } from "../tracker.contract.js"
import { Unavailable } from "../tracker.js"
import { type Proposal, publishProposal, runTrackerTool, type ToolsTracker } from "./tracker-tools.js"

const SPEC: SeedItem = { number: 1, title: "Spec: Ticket graph", labels: ["spec"], body: "## Problem\n\nNo graph.\n" }
const READ: SeedItem = {
  number: 2,
  title: "Read the DAG",
  parent: 1,
  labels: ["ticket", "ready-for-agent"],
  body: "## What to build\n\nRead it.\n\n## Touches\n\n- `engine:dag`\n"
}
const DRAW: SeedItem = { number: 3, title: "Draw the DAG", parent: 1, labels: ["ticket"], blockedBy: [2], body: "Draw it.\n" }
const ALL = [SPEC, READ, DRAW]

const touches = (key: string) => `## What to build\n\nIt.\n\n## Touches\n\n- \`${key}\`\n`

/** What a reader of the tracker sees: every spec, each spec's tickets and every body. */
async function snapshot(tracker: ToolsTracker) {
  const specs = (await tracker.specs()).value
  const tickets = await Promise.all(specs.map(async (s) => (await tracker.tickets(s.number)).value))
  const bodies = await Promise.all(tickets.flat().map(async (t) => (await tracker.item(t.number)).value.body))
  return { specs, tickets, bodies }
}

export function trackerToolsContract(source: string, seed: SeedTracker): void {
  describe(`Tracker tools: ${source}`, () => {
    test("read_item, list_specs and list_tickets read through the tracker", async () => {
      const tracker = await seed(ALL)
      const item = await runTrackerTool(tracker, "read_item", { number: 3 })
      expect(item.isError).toBe(false)
      expect(item.text).toContain("#3 Draw the DAG")
      expect(item.text).toContain("Blocked by: #2")
      expect(item.text).toContain("Draw it.")
      expect((await runTrackerTool(tracker, "list_specs", {})).text).toBe("#1 Spec: Ticket graph (open, 2 tickets)")
      expect((await runTrackerTool(tracker, "list_tickets", { spec: 1 })).text).toBe(
        "#2 Read the DAG (open; labels ticket, ready-for-agent)\n#3 Draw the DAG (open; labels ticket; blocked by #2)"
      )
      const missing = await runTrackerTool(tracker, "read_item", { number: 99 })
      expect(missing.isError).toBe(true)
    })

    test("proposals come back as proposals and write nothing", async () => {
      const tracker = await seed(ALL)
      const before = await snapshot(tracker)
      const spec = await runTrackerTool(tracker, "propose_spec", { title: "Spec: Search", body: "## Problem\n\nNone.\n" })
      expect(spec.proposal).toEqual({ kind: "spec", title: "Spec: Search", body: "## Problem\n\nNone.\n" })
      const edit = await runTrackerTool(tracker, "propose_edit", { number: 3, body: "Draw it twice.\n" })
      expect(edit.proposal).toMatchObject({
        kind: "edit",
        number: 3,
        title: "Draw the DAG",
        before: "Draw it.\n",
        body: "Draw it twice.\n"
      })
      const tickets = await runTrackerTool(tracker, "propose_tickets", {
        spec: 1,
        tickets: [{ title: "Zoom", body: touches("engine:dag"), blocked_by: [2] }]
      })
      expect(tickets.isError).toBe(false)
      expect(tickets.proposal).toEqual({
        kind: "tickets",
        spec: 1,
        specTitle: "Spec: Ticket graph",
        tickets: [{ title: "Zoom", body: touches("engine:dag"), blockedBy: [2], blockedByProposed: [], warnings: [] }]
      })
      expect(await snapshot(tracker)).toEqual(before)
    })

    test("a cycle among the proposed tickets is the tool's error result, with no proposal", async () => {
      const tracker = await seed(ALL)
      const answer = await runTrackerTool(tracker, "propose_tickets", {
        spec: 1,
        tickets: [
          { title: "A", body: touches("engine:dag"), blocked_by_proposed: [2] },
          { title: "B", body: touches("engine:dag"), blocked_by_proposed: [1] }
        ]
      })
      expect(answer.isError).toBe(true)
      expect(answer.text).toContain("Tickets 1 → 2 → 1 are in a blocker cycle")
      expect(answer.proposal).toBeUndefined()
    })

    test("a blocker that doesn't exist is the tool's error result; a Touches warning is in its text", async () => {
      const tracker = await seed(ALL)
      const bad = await runTrackerTool(tracker, "propose_tickets", {
        spec: 1,
        tickets: [{ title: "Zoom", body: touches("engine:dag"), blocked_by: [99] }]
      })
      expect([bad.isError, bad.text.includes("blocked by #99, which doesn't exist")]).toEqual([true, true])
      const warned = await runTrackerTool(tracker, "propose_tickets", { spec: 1, tickets: [{ title: "Zoom", body: "No touches.\n" }] })
      expect(warned.isError).toBe(false)
      expect(warned.text).toContain('Ticket 1 ("Zoom"): No Touches: this ticket runs alone')
    })

    test("publishing creates every ticket under its spec with its blockers, proposed ones included", async () => {
      const tracker = await seed(ALL)
      const { proposal } = await runTrackerTool(tracker, "propose_tickets", {
        spec: 1,
        tickets: [
          { title: "Pan", body: touches("engine:dag"), blocked_by_proposed: [2] },
          { title: "Zoom", body: touches("engine:dag"), blocked_by: [2] }
        ]
      })
      const result = await publishProposal(tracker, proposal as Proposal)
      if (!result.ok || !("numbers" in result)) throw new Error(`Not published: ${JSON.stringify(result)}`)
      const [pan, zoom] = result.numbers as [number, number]
      const tickets = (await tracker.tickets(1)).value
      expect(tickets.find((t) => t.number === zoom)).toMatchObject({ title: "Zoom", spec: 1, open: true, blockedBy: [2] })
      expect(tickets.find((t) => t.number === pan)).toMatchObject({ title: "Pan", spec: 1, open: true, blockedBy: [zoom] })
    })

    test("a failed step takes back every ticket created so far and says why", async () => {
      const tracker = await seed(ALL)
      let creates = 0
      const failing: ToolsTracker = {
        ...tracker,
        create: (item) => (++creates === 2 ? Promise.reject(new Unavailable("GitHub is down.")) : tracker.create(item))
      }
      const { proposal } = await runTrackerTool(tracker, "propose_tickets", {
        spec: 1,
        tickets: [
          { title: "Pan", body: touches("engine:dag") },
          { title: "Zoom", body: touches("engine:dag") }
        ]
      })
      const result = await publishProposal(failing, proposal as Proposal)
      expect(result).toMatchObject({ ok: false })
      expect(result).toMatchObject({ failure: { kind: "create", title: "Zoom", error: "GitHub is down.", left: [] } })
      expect("failure" in result && result.failure.kind === "create" && result.failure.takenBack).toHaveLength(1)
      expect((await tracker.tickets(1)).value.filter((t) => t.open).map((t) => t.number)).toEqual([2, 3])
    })

    test("accepting a proposed spec creates it; an edit is refused once the item changed, then overwrites", async () => {
      const tracker = await seed(ALL)
      const spec = await runTrackerTool(tracker, "propose_spec", { title: "Spec: Search", body: "## Problem\n\nNone.\n" })
      const created = await publishProposal(tracker, spec.proposal as Proposal)
      const number = "numbers" in created ? (created.numbers[0] as number) : 0
      expect((await tracker.spec(number)).value.ticket.title).toBe("Spec: Search")

      const edit = await runTrackerTool(tracker, "propose_edit", { number: 3, body: "Draw it twice.\n" })
      const { value } = await tracker.item(3)
      await tracker.editBody(3, "Theirs.\n", value.hash)
      const refused = await publishProposal(tracker, edit.proposal as Proposal)
      if (!("conflict" in refused)) throw new Error("Expected a conflict")
      expect(refused.conflict.theirs).toContain("Theirs.")
      expect(await publishProposal(tracker, edit.proposal as Proposal, refused.conflict.hash)).toEqual({ ok: true, numbers: [3] })
      expect((await tracker.item(3)).value.body).toContain("Draw it twice.")
    })
  })
}
