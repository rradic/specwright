import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type AppState, openAppState } from "../app-state/app-state.js"
import { fakeChatAgent } from "./agent.fake.js"
import { type ChatUpdate, createChat } from "./chat.js"

let dir: string
let state: AppState

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-chat-"))
  state = openAppState(join(dir, "app.db"))
})
afterEach(async () => {
  state.close()
  await rm(dir, { recursive: true, force: true })
})

const at = new Date("2026-12-10T09:00:00Z")
const setUp = () => {
  const agent = fakeChatAgent()
  let ids = 0
  const chat = createChat({ agent, state, scratch: join(dir, "scratch"), now: () => at, newId: () => `s-${++ids}` })
  const updates: ChatUpdate[] = []
  chat.subscribe((u) => updates.push(u))
  return { agent, chat, updates }
}

describe("chat over a fake ChatAgent (#57)", () => {
  it("lands a turn's blocks in session_events, in a project session run at the project root", () => {
    const { agent, chat, updates } = setUp()
    const session = chat.create({ project: "/repos/app" })

    chat.send(session.id, "Why does login fail?")
    const connection = agent.last()
    expect(connection.options).toMatchObject({ cwd: "/repos/app", settingSources: ["project", "user"], permissionMode: "default" })
    expect(connection.options.resume).toBeUndefined()
    expect(connection.sent).toEqual(["Why does login fail?"])
    expect(chat.status(session.id).working).toBe(true)

    connection.emit({ kind: "session", id: "sdk-1" })
    connection.emit({ kind: "block", block: { kind: "text", text: "Let me look." } })
    connection.emit({ kind: "block", block: { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"login.ts"}' } })
    connection.emit({ kind: "block", block: { kind: "tool-result", id: "t1", output: "export …", isError: false } })
    connection.emit({ kind: "turn-end", reason: "done" })

    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "user", text: "Why does login fail?" },
      { kind: "text", text: "Let me look." },
      { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"login.ts"}' },
      { kind: "tool-result", id: "t1", output: "export …", isError: false }
    ])
    expect(chat.status(session.id)).toEqual({ working: false, queued: [] })
    expect(state.session(session.id)?.sdkSessionId).toBe("sdk-1")
    expect(updates.filter((u) => u.kind === "event")).toHaveLength(4)
    expect(updates.at(-1)).toEqual({ kind: "status", session: session.id, status: { working: false, queued: [] } })
  })

  it("titles a session from its first message cut to 60 characters, and renames it", () => {
    const { chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    const first = "Rewrite the login flow so that a revoked token asks the user to sign in again"

    chat.send(session.id, first)
    expect(chat.session(session.id)?.title).toBe("Rewrite the login flow so that a revoked token asks the user")

    expect(chat.rename(session.id, "Login").title).toBe("Login")
    expect(state.session(session.id)?.title).toBe("Login")
  })

  it("queues a message sent during a turn and sends it when the turn ends", () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "First")
    const connection = agent.last()

    chat.send(session.id, "Second")
    expect(connection.sent).toEqual(["First"])
    expect(chat.status(session.id)).toEqual({ working: true, queued: ["Second"] })

    connection.emit({ kind: "block", block: { kind: "text", text: "Done with the first." } })
    connection.emit({ kind: "turn-end", reason: "done" })

    expect(connection.sent).toEqual(["First", "Second"])
    expect(chat.status(session.id)).toEqual({ working: true, queued: [] })
    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "user", text: "First" },
      { kind: "text", text: "Done with the first." },
      { kind: "user", text: "Second" }
    ])
  })

  it("ends the turn on interrupt and records that it was stopped", async () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Refactor everything")

    await chat.interrupt(session.id)

    expect(agent.last().interrupted).toBe(true)
    expect(chat.status(session.id).working).toBe(false)
    expect(state.sessionEvents(session.id).at(-1)?.block).toEqual({ kind: "turn-end", reason: "interrupted" })
  })

  it("resumes a session after a restart with the stored SDK session id", () => {
    const first = setUp()
    const session = first.chat.create({ project: "/repos/app" })
    first.chat.send(session.id, "Hello")
    first.agent.last().emit({ kind: "session", id: "sdk-42" })
    first.agent.last().emit({ kind: "turn-end", reason: "done" })
    first.chat.close()
    expect(first.agent.last().closed).toBe(true)

    const second = setUp()
    second.chat.send(session.id, "Where were we?")

    expect(second.agent.last().options.resume).toBe("sdk-42")
    expect(second.chat.events(session.id).map((e) => e.block.kind)).toEqual(["user", "user"])
  })

  it("opens again, resuming, after a turn that failed", () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Hello")
    agent.last().emit({ kind: "session", id: "sdk-7" })
    agent.last().emit({ kind: "turn-end", reason: "error", message: "Not logged in" })

    expect(agent.last().closed).toBe(true)
    expect(state.sessionEvents(session.id).at(-1)?.block).toEqual({ kind: "turn-end", reason: "error", message: "Not logged in" })

    chat.send(session.id, "Again")
    expect(agent.connections).toHaveLength(2)
    expect(agent.last().options.resume).toBe("sdk-7")
  })

  it("runs several sessions at once, each on its own connection", () => {
    const { agent, chat } = setUp()
    const a = chat.create({ project: "/repos/app" })
    const b = chat.create({ project: "/repos/app" })
    chat.send(a.id, "One")
    chat.send(b.id, "Two")

    expect(agent.connections.map((c) => c.sent)).toEqual([["One"], ["Two"]])
    agent.connections[0]?.emit({ kind: "turn-end", reason: "done" })
    expect(chat.status(a.id).working).toBe(false)
    expect(chat.status(b.id).working).toBe(true)
  })

  it("runs a session without a project in its own scratch folder with only the user's settings", () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: null })
    chat.send(session.id, "An idea")

    expect(agent.last().options).toMatchObject({ cwd: join(dir, "scratch", session.id), settingSources: ["user"] })
  })
})

describe("slash commands and chips (#60)", () => {
  const withChips = () => {
    const agent = fakeChatAgent()
    let ids = 0
    let adr = "Proposed."
    const reads: unknown[] = []
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      home: join(dir, "home"),
      now: () => at,
      newId: () => `s-${++ids}`,
      attach: async (project, chips) => {
        reads.push({ project, chips })
        return chips.map((chip) => ({ chip, label: "docs/adr/0007.md", content: `docs/adr/0007.md\n\n${adr}` }))
      }
    })
    return { agent, chat, reads, setAdr: (text: string) => (adr = text) }
  }

  it("reads each chip when the message is sent, stores it as an attachment block above the message, and sends it with the text", async () => {
    const { agent, chat, reads, setAdr } = withChips()
    const session = chat.create({ project: "/repos/app" })
    const chip = { kind: "adr", path: "docs/adr/0007.md" } as const
    setAdr("Accepted.")

    await chat.send(session.id, "Does this hold?", [chip])

    expect(reads).toEqual([{ project: "/repos/app", chips: [chip] }])
    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "attachment", chip, label: "docs/adr/0007.md", content: "docs/adr/0007.md\n\nAccepted." },
      { kind: "user", text: "Does this hold?" }
    ])
    const [sent] = agent.last().sent
    expect(sent).toContain("docs/adr/0007.md\n\nAccepted.")
    expect(sent?.endsWith("Does this hold?")).toBe(true)
    expect(chat.session(session.id)?.title).toBe("Does this hold?")
  })

  it("refuses chips in a session without a project", async () => {
    const { chat } = withChips()
    const session = chat.create({ project: null })
    await expect(chat.send(session.id, "Hi", [{ kind: "glossary" }])).rejects.toThrow(/without a project/)
    expect(state.sessionEvents(session.id)).toEqual([])
  })

  it("lists the slash commands from the folders its setting sources load", async () => {
    const { chat } = withChips()
    await mkdir(join(dir, "app", ".claude", "commands"), { recursive: true })
    await writeFile(join(dir, "app", ".claude", "commands", "release.md"), "---\ndescription: Cut a release\n---\n")
    await mkdir(join(dir, "home", ".claude", "skills", "to-spec"), { recursive: true })
    await writeFile(join(dir, "home", ".claude", "skills", "to-spec", "SKILL.md"), "---\ndescription: Write a spec\n---\n")

    const inProject = chat.create({ project: join(dir, "app") })
    const scratch = chat.create({ project: null })

    expect((await chat.commands(inProject.id)).map((c) => c.name)).toEqual(["release", "to-spec"])
    expect((await chat.commands(scratch.id)).map((c) => c.name)).toEqual(["to-spec"])
  })
})
