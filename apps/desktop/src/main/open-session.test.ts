import { describe, expect, it } from "vitest"
import { createSessionOpener } from "./open-session"

/** Windows for `/repos/a` (open) and the window without a project (closed), recording what was done. */
const setUp = (open: ReadonlySet<string | null> = new Set(["/repos/a"])) => {
  const done: unknown[][] = []
  const projects: Record<string, string | null> = { "s-a": "/repos/a", "s-b": "/repos/b", "s-n": null }
  const opener = createSessionOpener({
    project: (id) => projects[id],
    isOpen: (window) => open.has(window),
    open: async (window) => {
      done.push(["open", window])
    },
    send: (window, session) => done.push(["send", window, session])
  })
  return { opener, done }
}

describe("opening a session in its own window (#81)", () => {
  it("focuses an open window of the session's project and tells it to open the session", async () => {
    const { opener, done } = setUp()
    await opener.open({ session: "s-a" })
    expect(done).toEqual([
      ["open", "/repos/a"],
      ["send", "/repos/a", { session: "s-a" }]
    ])
    expect(opener.take("/repos/a")).toBeNull()
  })

  it("opens a closed project's window, which takes the session (and the block to show, #82) once as it loads", async () => {
    const { opener, done } = setUp()
    await opener.open({ session: "s-b", seq: 4 })
    expect(done).toEqual([["open", "/repos/b"]])
    expect(opener.take("/repos/b")).toEqual({ session: "s-b", seq: 4 })
    expect(opener.take("/repos/b")).toBeNull()
  })

  it("opens a session without a project in the window without one", async () => {
    const closed = setUp()
    await closed.opener.open({ session: "s-n" })
    expect(closed.done).toEqual([["open", null]])
    expect(closed.opener.take(null)).toEqual({ session: "s-n" })

    const open = setUp(new Set([null]))
    await open.opener.open({ session: "s-n", seq: 2 })
    expect(open.done).toEqual([
      ["open", null],
      ["send", null, { session: "s-n", seq: 2 }]
    ])
  })

  it("refuses an unknown session", async () => {
    await expect(setUp().opener.open({ session: "missing" })).rejects.toThrow("No session missing")
  })
})
