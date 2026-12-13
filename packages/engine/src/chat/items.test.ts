import type { Ticket } from "@specwright/core"
import { describe, expect, it } from "vitest"
import { Conflict, type Item, NotFound } from "../tracker.js"
import { type ItemTracker, markReady, type ReadyTracker, readItem, saveItem } from "./items.js"

/** A tracker with one ticket whose hash changes on every write, refusing a write with a stale hash as both sources do. */
function oneTicket(body: string) {
  let version = 1
  let current = body
  const ticket = { number: 7, title: "Login", spec: 3, open: true } as Ticket
  const tracker: ItemTracker = {
    item: async (number) => {
      if (number !== 7) throw new NotFound(`No #${number}`)
      return { value: { ticket, body: current, hash: `h${version}` } satisfies Item, diagnostics: [] }
    },
    editBody: async (_number, next, hash) => {
      if (hash !== `h${version}`) throw new Conflict("#7 changed since it was read.", next, current)
      current = next
      version++
    }
  }
  const theirs = (next: string) => {
    current = next
    version++
  }
  return { tracker, theirs }
}

describe("specs and tickets in the artifact panel (#61)", () => {
  it("reads an item with its body and hash, and saves an edit against that hash", async () => {
    const { tracker } = oneTicket("Old body\n")
    const item = await readItem(tracker, 7)
    expect(item).toEqual({ number: 7, title: "Login", body: "Old body\n", hash: "h1" })

    expect(await saveItem(tracker, 7, "New body\n", item.hash)).toEqual({ ok: true, hash: "h2" })
    expect((await readItem(tracker, 7)).body).toBe("New body\n")
  })

  it("gives back theirs and their hash when the item changed since it was read, so Overwrite can save over it", async () => {
    const { tracker, theirs } = oneTicket("Old body\n")
    const { hash } = await readItem(tracker, 7)
    theirs("Their body\n")

    const refused = await saveItem(tracker, 7, "My body\n", hash)
    expect(refused).toEqual({ ok: false, theirs: "Their body\n", hash: "h2" })
    expect((await readItem(tracker, 7)).body).toBe("Their body\n")

    // Overwrite: the same text against their hash.
    expect(await saveItem(tracker, 7, "My body\n", "h2")).toEqual({ ok: true, hash: "h3" })
    expect((await readItem(tracker, 7)).body).toBe("My body\n")
  })
})

describe("marking a ticket ready-for-agent from the command palette (#84)", () => {
  /** A tracker whose items carry labels, recording every label write. */
  function labelled(items: Record<number, Partial<Ticket>>) {
    const writes: [number, readonly string[]][] = []
    const tracker: ReadyTracker = {
      item: async (number) => {
        const t = items[number]
        if (t === undefined) throw new NotFound(`No #${number}`)
        const ticket = { number, title: "T", spec: 3, open: true, labels: [], blockedBy: [], owner: undefined, ...t } as Ticket
        return { value: { ticket, body: "", hash: "h" }, diagnostics: [] }
      },
      setLabels: async (number, labels) => {
        writes.push([number, labels])
      }
    }
    return { tracker, writes }
  }

  it("adds ready-for-agent to the ticket's labels, keeping the others", async () => {
    const { tracker, writes } = labelled({ 7: { labels: ["ticket"] } })
    await markReady(tracker, 7)
    expect(writes).toEqual([[7, ["ticket", "ready-for-agent"]]])
  })

  it("writes nothing for a ticket already ready-for-agent", async () => {
    const { tracker, writes } = labelled({ 7: { labels: ["ready-for-agent"] } })
    await markReady(tracker, 7)
    expect(writes).toEqual([])
  })

  it("refuses a closed ticket", async () => {
    const { tracker, writes } = labelled({ 7: { open: false } })
    await expect(markReady(tracker, 7)).rejects.toThrow(/#7 is closed/)
    expect(writes).toEqual([])
  })
})
