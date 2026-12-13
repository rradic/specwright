import type { Ticket } from "@specwright/core"
import { describe, expect, it } from "vitest"
import { Conflict, type Item, NotFound } from "../tracker.js"
import { type ItemTracker, readItem, saveItem } from "./items.js"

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
