import { describe, expect, it } from "vitest"
import { eventChannel, type SaveCredentialResult } from "../shared/bridge"
import { createSetupTokenTerminals, type Pty } from "./terminal"

// The engine's capture tests cover the real output; this is enough of its shape to be found.
const token = `sk-ant-oat01-${"Ab3_".repeat(20)}`
const prompt = "Paste code here if prompted\r\n> "
const success = `\r\nYour OAuth token (valid for 1 year):\r\n\r\n${token}\r\n\r\nStore this token securely.\r\n`

/** Stand-in ptys, recording what was written to them and whether they were killed. */
function fakePtys() {
  const made: {
    size: { cols: number; rows: number }
    written: string[]
    killed: boolean
    data(s: string): void
    exit(code: number): void
  }[] = []
  const spawn = (size: { cols: number; rows: number }): Pty => {
    let onData: (s: string) => void = () => {}
    let onExit: (e: { exitCode: number }) => void = () => {}
    const pty = {
      size,
      written: [] as string[],
      killed: false,
      data: (s: string) => onData(s),
      exit: (exitCode: number) => onExit({ exitCode })
    }
    made.push(pty)
    return {
      onData: (l) => {
        onData = l
      },
      onExit: (l) => {
        onExit = l
      },
      write: (d) => pty.written.push(d),
      resize: (cols, rows) => {
        pty.size = { cols, rows }
      },
      kill: () => {
        pty.killed = true
      }
    }
  }
  return { spawn, made }
}

function setup() {
  const ptys = fakePtys()
  const stored: string[] = []
  const sent: { project: string; channel: string; payload: unknown }[] = []
  const terminals = createSetupTokenTerminals({
    spawn: ptys.spawn,
    store: async (secret): Promise<SaveCredentialResult> => {
      stored.push(secret)
      return { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: secret.slice(-4) } }
    },
    send: (project, channel, payload) => sent.push({ project, channel, payload })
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
    expect(sent.filter((s) => s.channel === eventChannel("terminalOutput"))).toEqual([
      { project: "/a", channel: eventChannel("terminalOutput"), payload: prompt },
      { project: "/a", channel: eventChannel("terminalOutput"), payload: success }
    ])
    expect(sent.at(-1)).toEqual({
      project: "/a",
      channel: eventChannel("claudeCaptured"),
      payload: { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: token.slice(-4) } }
    })
  })

  it("stores nothing from output without a token, and tells the window the command ended", () => {
    const { ptys, stored, sent, terminals } = setup()
    terminals.start("/a", { cols: 80, rows: 24 })
    ptys.made[0]?.data(prompt)
    ptys.made[0]?.exit(1)
    expect(stored).toEqual([])
    expect(sent.at(-1)).toEqual({ project: "/a", channel: eventChannel("terminalExit"), payload: 1 })
  })

  it("passes keys and size to the command, and starting again replaces it", () => {
    const { ptys, terminals } = setup()
    terminals.start("/a", { cols: 80, rows: 24 })
    terminals.input("/a", "code#123\r")
    terminals.resize("/a", { cols: 120, rows: 30 })
    terminals.start("/a", { cols: 80, rows: 24 })
    terminals.stop("/a")
    expect(ptys.made.map((p) => ({ written: p.written, size: p.size, killed: p.killed }))).toEqual([
      { written: ["code#123\r"], size: { cols: 120, rows: 30 }, killed: true },
      { written: [], size: { cols: 80, rows: 24 }, killed: true }
    ])
  })
})
