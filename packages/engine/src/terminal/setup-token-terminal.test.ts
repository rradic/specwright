import { describe, expect, it } from "vitest"
import { fakePtys } from "./pty.fake.js"
import { createSetupTokenTerminals, type SetupTokenEvent } from "./setup-token-terminal.js"

type SaveResult = { ok: true; summary: { kind: string; label: string; lastFour: string } }

// The engine's capture tests cover the real output; this is enough of its shape to be found.
const token = `sk-ant-oat01-${"Ab3_".repeat(20)}`
const prompt = "Paste code here if prompted\r\n> "
const success = `\r\nYour OAuth token (valid for 1 year):\r\n\r\n${token}\r\n\r\nStore this token securely.\r\n`

function setup() {
  const ptys = fakePtys()
  const stored: string[] = []
  const sent: { project: string; event: SetupTokenEvent<SaveResult> }[] = []
  const terminals = createSetupTokenTerminals<SaveResult>({
    spawn: (size) => ptys.spawn({ ...size, cwd: "/" }),
    store: async (secret) => {
      stored.push(secret)
      return { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: secret.slice(-4) } }
    },
    emit: (project, event) => sent.push({ project, event })
  })
  return { ptys, stored, sent, terminals }
}

describe("the setup-token terminal (#43)", () => {
  it("shows the command's output in the project's window and stores the token it prints", async () => {
    const { ptys, stored, sent, terminals } = setup()
    terminals.start("/a", { cols: 100, rows: 24 })
    ptys.made[0]?.data(prompt)
    ptys.made[0]?.data(success)
    await Promise.resolve()

    expect(stored).toEqual([token])
    // The secret never crosses to the window: everything shown has the token masked.
    expect(JSON.stringify(sent)).not.toContain(token.slice(10))
    const shown = sent.flatMap((s) => (s.event.type === "output" ? [s.event.data] : []))
    expect(shown.join("")).toContain("Store this token securely.")
    expect(sent.at(-1)).toEqual({
      project: "/a",
      event: {
        type: "captured",
        result: { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: token.slice(-4) } }
      }
    })
  })

  it("stores nothing from output without a token, and tells the window the command ended", () => {
    const { ptys, stored, sent, terminals } = setup()
    terminals.start("/a", { cols: 80, rows: 24 })
    ptys.made[0]?.data(prompt)
    ptys.made[0]?.exit(1)
    expect(stored).toEqual([])
    expect(sent.at(-1)).toEqual({ project: "/a", event: { type: "exit", code: 1 } })
  })

  it("passes keys and size to the command, and starting again replaces it", () => {
    const { ptys, terminals } = setup()
    terminals.start("/a", { cols: 80, rows: 24 })
    terminals.input("/a", "code#123\r")
    terminals.start("/a", { cols: 80, rows: 24 })
    terminals.stop("/a")
    expect(ptys.made.map((p) => ({ written: p.written, size: { cols: p.options.cols, rows: p.options.rows }, killed: p.killed }))).toEqual([
      { written: ["code#123\r"], size: { cols: 80, rows: 24 }, killed: true },
      { written: [], size: { cols: 80, rows: 24 }, killed: true }
    ])
  })
})
