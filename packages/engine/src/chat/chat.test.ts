import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type AppState, openAppState } from "../app-state/app-state.js"
import { type FakeConnection, fakeChatAgent } from "./agent.fake.js"
import type { SessionBlock } from "./blocks.js"
import { type ChatTracker, type ChatUpdate, createChat } from "./chat.js"
import type { Attachment } from "./context.js"
import type { PublishResult } from "./tracker-tools.js"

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

  it("lists a project's slash commands without a session, for the command palette (#84)", async () => {
    const { chat } = withChips()
    await mkdir(join(dir, "app", ".claude", "commands"), { recursive: true })
    await writeFile(join(dir, "app", ".claude", "commands", "release.md"), "---\ndescription: Cut a release\n---\n")
    await mkdir(join(dir, "home", ".claude", "skills", "to-spec"), { recursive: true })
    await writeFile(join(dir, "home", ".claude", "skills", "to-spec", "SKILL.md"), "---\ndescription: Write a spec\n---\n")

    expect((await chat.projectCommands(join(dir, "app"))).map((c) => c.name)).toEqual(["release", "to-spec"])
    expect((await chat.projectCommands(null)).map((c) => c.name)).toEqual(["to-spec"])
  })
})

describe("file artifacts (#61)", () => {
  /** A project session in a temp folder whose agent plays Write, Edit and MultiEdit through the connection's tool hooks, then ends turns. */
  const project = async () => {
    const root = join(dir, "repo")
    await mkdir(root, { recursive: true })
    const { agent, chat, updates } = setUp()
    const session = chat.create({ project: root })
    chat.send(session.id, "Go")
    const connection = agent.last()
    const tool = async (id: string, name: string, file: string, write: () => Promise<void>) => {
      const call = { id, name, input: { file_path: join(root, file) } }
      await connection.options.tools?.before(call)
      await write()
      await connection.options.tools?.after(call)
    }
    const artifacts = () =>
      state
        .sessionEvents(session.id)
        .map((e) => e.block)
        .filter((b) => b.kind === "artifact")
    return { root, chat, session, connection, tool, artifacts, updates }
  }

  it("snapshots a file before its first edit in a turn and keeps one card per file per turn, updated by later edits", async () => {
    const { root, chat, session, connection, tool, artifacts, updates } = await project()
    await writeFile(join(root, "a.ts"), "one\n")

    await tool("t1", "Edit", "a.ts", () => writeFile(join(root, "a.ts"), "two\n"))
    await tool("t2", "MultiEdit", "a.ts", () => writeFile(join(root, "a.ts"), "three\n"))
    await tool("t3", "Write", "b.md", () => writeFile(join(root, "b.md"), "# New\n"))
    await tool("t4", "Read", "a.ts", async () => undefined)

    expect(artifacts()).toEqual([
      { kind: "artifact", id: "t1", path: join(root, "a.ts"), before: "one\n" },
      { kind: "artifact", id: "t3", path: join(root, "b.md"), before: null }
    ])
    expect(await chat.artifact(session.id, "t1")).toEqual({ id: "t1", path: join(root, "a.ts"), before: "one\n", after: "three\n" })
    expect(updates).toContainEqual({ kind: "artifact", session: session.id, id: "t1", path: join(root, "a.ts") })

    // A later turn's edit of the same file makes a new card, against the file as that turn found it.
    connection.emit({ kind: "turn-end", reason: "done" })
    chat.send(session.id, "Again")
    await tool("t5", "Edit", "a.ts", () => writeFile(join(root, "a.ts"), "four\n"))
    expect(artifacts().at(-1)).toEqual({ kind: "artifact", id: "t5", path: join(root, "a.ts"), before: "three\n" })
  })

  it("Discard restores an edited file and deletes one the turn created; Accept leaves the disk as it is", async () => {
    const { root, chat, session, tool } = await project()
    await writeFile(join(root, "a.ts"), "one\n")
    await writeFile(join(root, "c.ts"), "keep\n")
    await tool("t1", "Edit", "a.ts", () => writeFile(join(root, "a.ts"), "two\n"))
    await tool("t2", "Write", "b.md", () => writeFile(join(root, "b.md"), "# New\n"))
    await tool("t3", "Write", "c.ts", () => writeFile(join(root, "c.ts"), "kept\n"))

    await chat.discard(session.id, "t1")
    await chat.discard(session.id, "t2")
    await chat.accept(session.id, "t3")

    expect(await readFile(join(root, "a.ts"), "utf8")).toBe("one\n")
    expect(existsSync(join(root, "b.md"))).toBe(false)
    expect(await readFile(join(root, "c.ts"), "utf8")).toBe("kept\n")
    expect(await chat.artifact(session.id, "t1")).toMatchObject({ decision: "discarded", after: "one\n" })
    expect(await chat.artifact(session.id, "t2")).toMatchObject({ decision: "discarded", after: null })
    expect(await chat.artifact(session.id, "t3")).toMatchObject({ decision: "accepted", after: "kept\n" })
    await expect(chat.accept(session.id, "t1")).rejects.toThrow(/already/)
  })

  it("a file edited again after its card was decided mid-turn gets a new undecided card", async () => {
    const { root, chat, session, tool, artifacts } = await project()
    await writeFile(join(root, "a.ts"), "one\n")
    await tool("t1", "Edit", "a.ts", () => writeFile(join(root, "a.ts"), "two\n"))
    await chat.discard(session.id, "t1")
    await tool("t2", "Edit", "a.ts", () => writeFile(join(root, "a.ts"), "three\n"))

    expect(artifacts().at(-1)).toEqual({ kind: "artifact", id: "t2", path: join(root, "a.ts"), before: "one\n" })
    expect(await chat.artifact(session.id, "t2")).not.toHaveProperty("decision")
  })

  it("saves a card's file from the artifact panel", async () => {
    const { root, chat, session, tool } = await project()
    await tool("t1", "Write", "b.md", () => writeFile(join(root, "b.md"), "# New\n"))

    await chat.saveFile(session.id, "t1", "# Mine\n")

    expect(await readFile(join(root, "b.md"), "utf8")).toBe("# Mine\n")
    await expect(chat.saveFile(session.id, "nope", "x")).rejects.toThrow(/No artifact/)
  })
})

describe("approvals and the permission mode (#58)", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0))
  /** The agent's side of `canUseTool`: what the chat answers for a call. */
  const ask = (connection: FakeConnection) => {
    const approve = connection.options.approve
    if (approve === undefined) throw new Error("The chat gave the agent no approve")
    return (id: string, name: string, input: Record<string, unknown>) => approve({ id, name, input }, new AbortController().signal)
  }

  it("shows each request as a block and gives the agent the human's answer, stored as a block", async () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Run the tests")
    const canUseTool = ask(agent.last())

    const once = canUseTool("t1", "Bash", { command: "pnpm test" })
    await settle()
    await chat.approve(session.id, "t1", "once")
    expect(await once).toBe("allow")

    const denied = canUseTool("t2", "Bash", { command: "rm -rf dist" })
    await settle()
    await chat.approve(session.id, "t2", "deny")
    expect(await denied).toBe("deny")

    // "Once" asks again next time.
    const again = canUseTool("t3", "Bash", { command: "pnpm test" })
    await settle()
    await chat.approve(session.id, "t3", "once")
    expect(await again).toBe("allow")

    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "user", text: "Run the tests" },
      { kind: "approval-request", id: "t1", name: "Bash", input: '{"command":"pnpm test"}' },
      { kind: "approval", id: "t1", answer: "once" },
      { kind: "approval-request", id: "t2", name: "Bash", input: '{"command":"rm -rf dist"}' },
      { kind: "approval", id: "t2", answer: "deny" },
      { kind: "approval-request", id: "t3", name: "Bash", input: '{"command":"pnpm test"}' },
      { kind: "approval", id: "t3", answer: "once" }
    ])
    await expect(chat.approve(session.id, "t3", "once")).rejects.toThrow()
  })

  it("does not ask again in the session for what was allowed for the session, even after a restart, nor in another session", async () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Fix it")
    const canUseTool = ask(agent.last())

    const first = canUseTool("t1", "Edit", { file_path: "a.ts", old_string: "a", new_string: "b" })
    await settle()
    await chat.approve(session.id, "t1", "session")
    expect(await first).toBe("allow")
    expect(await canUseTool("t2", "Edit", { file_path: "b.ts", old_string: "x", new_string: "y" })).toBe("allow")

    // A Bash command allowed for the session is that command, not every command.
    const bash = canUseTool("t3", "Bash", { command: "pnpm test" })
    await settle()
    await chat.approve(session.id, "t3", "session")
    await bash
    expect(await canUseTool("t4", "Bash", { command: "pnpm test" })).toBe("allow")
    const other = canUseTool("t5", "Bash", { command: "git push" })
    await settle()
    expect(state.sessionEvents(session.id).at(-1)?.block).toEqual({
      kind: "approval-request",
      id: "t5",
      name: "Bash",
      input: '{"command":"git push"}'
    })
    await chat.approve(session.id, "t5", "deny")
    await other
    agent.last().emit({ kind: "turn-end", reason: "done" })
    chat.close()

    let ids = 8
    const restarted = createChat({ agent, state, scratch: join(dir, "scratch"), now: () => at, newId: () => `s-${++ids}` })
    restarted.send(session.id, "Go on")
    expect(await ask(agent.last())("t6", "Edit", { file_path: "c.ts", old_string: "1", new_string: "2" })).toBe("allow")

    const elsewhere = restarted.create({ project: "/repos/app" })
    restarted.send(elsewhere.id, "Edit c")
    const asked = ask(agent.last())("t7", "Edit", { file_path: "c.ts", old_string: "1", new_string: "2" })
    await settle()
    expect(state.sessionEvents(elsewhere.id).at(-1)?.block.kind).toBe("approval-request")
    await restarted.approve(elsewhere.id, "t7", "deny")
    expect(await asked).toBe("deny")
  })

  it("denies a request still open when the turn ends, marking it cancelled", async () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Run it")
    const pending = ask(agent.last())("t1", "Bash", { command: "make" })
    await settle()
    await chat.interrupt(session.id)
    expect(await pending).toBe("deny")
    expect(state.sessionEvents(session.id).map((e) => e.block)).toContainEqual({ kind: "approval", id: "t1", answer: "cancelled" })
  })

  it("stores the mode chosen for a session, changes it on the live agent and passes it on resume", async () => {
    const { agent, chat } = setUp()
    const session = chat.create({ project: "/repos/app", permissionMode: "plan" })
    expect(state.session(session.id)?.permissionMode).toBe("plan")

    chat.send(session.id, "Plan it")
    const connection = agent.last()
    expect(connection.options.permissionMode).toBe("plan")
    connection.emit({ kind: "session", id: "sdk-1" })
    connection.emit({ kind: "turn-end", reason: "done" })

    expect((await chat.setMode(session.id, "acceptEdits")).permissionMode).toBe("acceptEdits")
    expect(connection.modes).toEqual(["acceptEdits"])
    chat.close()

    const restarted = createChat({ agent, state, scratch: join(dir, "scratch"), now: () => at })
    restarted.send(session.id, "Build it")
    expect(agent.last().options).toMatchObject({ permissionMode: "acceptEdits", resume: "sdk-1" })
  })
})

describe("the model (#59)", () => {
  it("starts a new session on the model chosen for new sessions, Opus until one is chosen, kept across a restart", () => {
    const { agent, chat } = setUp()
    expect(chat.defaultModel()).toBe("claude-opus-5-5")
    expect(chat.create({ project: "/repos/app" }).model).toBe("claude-opus-5-5")

    chat.setDefaultModel("claude-haiku-5-5")
    let ids = 8
    const restarted = createChat({ agent, state, scratch: join(dir, "scratch"), now: () => at, newId: () => `s-${++ids}` })
    expect(restarted.defaultModel()).toBe("claude-haiku-5-5")
    const session = restarted.create({ project: "/repos/app" })
    expect(session.model).toBe("claude-haiku-5-5")
    restarted.send(session.id, "Quick one")
    expect(agent.last().options.model).toBe("claude-haiku-5-5")
    expect(() => chat.setDefaultModel("gpt-4")).toThrow(/Unknown model/)
    expect(restarted.create({ project: "/repos/app", model: "claude-sonnet-5-5" }).model).toBe("claude-sonnet-5-5")
    expect(() => chat.create({ project: "/repos/app", model: "gpt-4" })).toThrow(/Unknown model/)
  })

  it("changes a session's own model: stored, set on its live agent, and passed when it opens again", async () => {
    const { agent, chat, updates } = setUp()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Start")
    const connection = agent.last()
    connection.emit({ kind: "session", id: "sdk-1" })
    connection.emit({ kind: "turn-end", reason: "done" })

    expect((await chat.setModel(session.id, "claude-sonnet-5-5")).model).toBe("claude-sonnet-5-5")
    expect(connection.models).toEqual(["claude-sonnet-5-5"])
    expect(updates.at(-1)).toMatchObject({ kind: "session", session: { id: session.id, model: "claude-sonnet-5-5" } })
    expect(chat.defaultModel()).toBe("claude-opus-5-5")
    await expect(chat.setModel(session.id, "gpt-4")).rejects.toThrow(/Unknown model/)
    chat.close()

    const restarted = createChat({ agent, state, scratch: join(dir, "scratch"), now: () => at })
    restarted.send(session.id, "Go on")
    expect(agent.last().options).toMatchObject({ model: "claude-sonnet-5-5", resume: "sdk-1" })
  })
})

describe("tracker tools and proposals (ADR 0007, #62)", () => {
  /** A project tracker that records what it was asked, answering a proposal for `propose_spec`. */
  const withTracker = (publish: PublishResult = { ok: true, numbers: [9] }) => {
    const asked: unknown[][] = []
    const project: ChatTracker = {
      trackerTool: async (name, input) => {
        asked.push(["trackerTool", name, input])
        return name === "propose_spec"
          ? { text: "Proposed.", isError: false, proposal: { kind: "spec", title: "Spec: Search", body: "None.\n" } }
          : { text: "#1 Spec: Login", isError: false }
      },
      publishProposal: async (proposal, hash) => {
        asked.push(["publishProposal", proposal, hash])
        return publish
      }
    }
    const agent = fakeChatAgent()
    let ids = 0
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      tracker: () => project,
      now: () => at,
      newId: () => `s-${++ids}`
    })
    return { agent, chat, asked }
  }
  const tool = (connection: FakeConnection, name: string) => {
    const found = connection.options.inProcessTools?.find((t) => t.name === name)
    if (found === undefined) throw new Error(`No tool ${name}`)
    return found
  }

  it("gives a project session the tracker tools and a session without a project none", () => {
    const { agent, chat } = withTracker()
    chat.send(chat.create({ project: "/repos/app" }).id, "Hi")
    expect(agent.last().options.inProcessTools?.map((t) => t.name)).toEqual([
      "read_item",
      "list_specs",
      "list_tickets",
      "propose_spec",
      "propose_tickets",
      "propose_edit"
    ])
    chat.send(chat.create({ project: null }).id, "Hi")
    expect(agent.last().options.inProcessTools).toBeUndefined()
  })

  it("answers a read from the project's tracker and shows a proposal as a card, publishing nothing", async () => {
    const { agent, chat, asked } = withTracker()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Write a spec")
    const connection = agent.last()
    expect(await tool(connection, "list_specs").run({})).toEqual({ text: "#1 Spec: Login", isError: false })
    expect(await tool(connection, "propose_spec").run({ title: "Spec: Search", body: "None.\n" })).toEqual({
      text: "Proposed.",
      isError: false
    })
    expect(state.sessionEvents(session.id).at(-1)?.block).toEqual({
      kind: "proposal",
      id: "s-2",
      proposal: { kind: "spec", title: "Spec: Search", body: "None.\n" }
    })
    expect(asked.map(([kind]) => kind)).toEqual(["trackerTool", "trackerTool"])
  })

  it("Accept publishes the proposal and decides the card; Discard decides it writing nothing", async () => {
    const { agent, chat, asked } = withTracker()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Write two specs")
    await tool(agent.last(), "propose_spec").run({})
    await tool(agent.last(), "propose_spec").run({})
    expect(await chat.acceptProposal(session.id, "s-2")).toEqual({ ok: true, numbers: [9] })
    await chat.discardProposal(session.id, "s-3")
    expect(
      state
        .sessionEvents(session.id)
        .slice(-2)
        .map((e) => e.block)
    ).toEqual([
      { kind: "proposal-decision", id: "s-2", decision: "accepted", numbers: [9] },
      { kind: "proposal-decision", id: "s-3", decision: "discarded" }
    ])
    expect(asked.filter(([kind]) => kind === "publishProposal")).toHaveLength(1)
    await expect(chat.acceptProposal(session.id, "s-3")).rejects.toThrow("already discarded")
  })

  it("a publish that failed and was rolled back leaves the card undecided, with why", async () => {
    const { agent, chat } = withTracker({ ok: false, failure: { kind: "create", title: "Zoom", error: "down.", takenBack: [7], left: [] } })
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Cut tickets")
    await tool(agent.last(), "propose_spec").run({})
    expect(await chat.acceptProposal(session.id, "s-2")).toEqual({
      ok: false,
      failure: { kind: "create", title: "Zoom", error: "down.", takenBack: [7], left: [] }
    })
    expect(state.sessionEvents(session.id).at(-1)?.block.kind).toBe("proposal")
  })
})

describe("making a project from a session without one (#63)", () => {
  /** A session without a project that ran a turn, the agent's transcript under its scratch folder, and its files. */
  const scratchSession = async () => {
    const setup = setUp()
    const { agent, chat } = setup
    const session = chat.create({ project: null })
    chat.send(session.id, "An idea")
    agent.last().emit({ kind: "session", id: "sdk-1" })
    agent.last().emit({ kind: "turn-end", reason: "done" })
    const folder = join(dir, "scratch", session.id)
    await mkdir(join(folder, "notes"), { recursive: true })
    await writeFile(join(folder, "idea.md"), "# Idea\n")
    await writeFile(join(folder, "notes", "plan.md"), "Plan\n")
    const project = join(dir, "project")
    await mkdir(project, { recursive: true })
    return { ...setup, session, project }
  }

  it("copies the session's files into the project, sets its project, and resumes from the transcript under the new cwd", async () => {
    const { agent, chat, updates, session, project } = await scratchSession()

    const moved = await chat.move(session.id, project, [])

    expect(moved.project).toBe(project)
    // Told apart from a rename, so the windows of sessions without a project drop it from their list.
    expect(updates.at(-1)).toEqual({ kind: "moved", session: moved })
    expect(await readFile(join(project, "idea.md"), "utf8")).toBe("# Idea\n")
    expect(await readFile(join(project, "notes", "plan.md"), "utf8")).toBe("Plan\n")
    expect(chat.sessions(project).map((s) => s.id)).toEqual([session.id])
    expect(chat.sessions(null)).toEqual([])
    expect(agent.hasTranscript(project, "sdk-1")).toBe(true)

    chat.send(session.id, "Go on")
    expect(agent.last().options).toMatchObject({ cwd: project, resume: "sdk-1", settingSources: ["project", "user"] })
  })

  it("asks about each file the project already has with other content, and keeps the project's unless told to replace it", async () => {
    const { chat, session, project } = await scratchSession()
    await mkdir(join(project, "notes"), { recursive: true })
    await writeFile(join(project, "idea.md"), "# Theirs\n")
    await writeFile(join(project, "notes", "plan.md"), "Plan\n")
    await writeFile(join(dir, "scratch", session.id, "README.md"), "Mine\n")
    await writeFile(join(project, "README.md"), "Theirs\n")

    expect(await chat.moveClashes(session.id, project)).toEqual(["README.md", "idea.md"])

    await chat.move(session.id, project, ["README.md"])
    expect(await readFile(join(project, "README.md"), "utf8")).toBe("Mine\n")
    expect(await readFile(join(project, "idea.md"), "utf8")).toBe("# Theirs\n")
  })

  it("holds the move the human started for the project's window to finish after onboarding", async () => {
    const { chat, session, project } = await scratchSession()

    chat.startMove(session.id, project)
    expect(chat.pendingMove(project)).toBe(session.id)
    expect(chat.pendingMove(join(dir, "elsewhere"))).toBeUndefined()

    await chat.move(session.id, project, [])
    expect(chat.pendingMove(project)).toBeUndefined()
  })

  it("refuses to move a session that has a project or is in a turn, leaving it where it was", async () => {
    const { chat, session, project } = await scratchSession()
    const inProject = chat.create({ project: "/repos/app" })
    await expect(chat.move(inProject.id, project, [])).rejects.toThrow(/already/)
    expect(() => chat.startMove(inProject.id, project)).toThrow(/already/)

    chat.send(session.id, "Still thinking")
    await expect(chat.move(session.id, project, [])).rejects.toThrow(/turn/)
    expect(chat.session(session.id)?.project).toBeNull()
    expect(existsSync(join(project, "idea.md"))).toBe(false)
  })
})

describe("a take-over session (#64)", () => {
  const PROJECT = "/repos/app"
  const TREE = "/repos/app/.specwright/worktrees/takeover-7"
  const takeOver = () => {
    const setup = setUp()
    const session = setup.chat.startTakeOver({
      project: PROJECT,
      ticket: 7,
      label: "Take-over of #7",
      context: "## Ticket #7\n\nA hello file.",
      text: "Continue #7 where the worker stopped."
    })
    return { ...setup, session }
  }

  it("records the ticket on the session, runs in the take-over worktree and sends the context first", () => {
    const { agent, chat, session } = takeOver()

    expect(chat.session(session.id)).toMatchObject({ project: PROJECT, takeoverTicket: 7 })
    expect(agent.last().options).toMatchObject({ cwd: TREE, settingSources: ["project", "user"] })
    expect(agent.last().sent).toEqual([
      '<attachment label="Take-over of #7">\n## Ticket #7\n\nA hello file.\n</attachment>\n\nContinue #7 where the worker stopped.'
    ])
    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "attachment", chip: { kind: "ticket", number: 7 }, label: "Take-over of #7", content: "## Ticket #7\n\nA hello file." },
      { kind: "user", text: "Continue #7 where the worker stopped." }
    ])
  })

  it("asks the agent for a commit message once its turn is over, and resolves with what it answers", async () => {
    const { agent, chat, session } = takeOver()
    agent.last().emit({ kind: "turn-end", reason: "done" })

    const proposed = chat.proposeCommitMessage(session.id)
    expect(agent.last().sent.at(-1)).toMatch(/commit message/)
    agent.last().emit({ kind: "block", block: { kind: "text", text: "Finish the hello file (#7)\n" } })
    agent.last().emit({ kind: "turn-end", reason: "done" })

    expect(await proposed).toBe("Finish the hello file (#7)")
  })

  it("ends the take-over: the session leaves the ticket, and goes on at the project root from its transcript", async () => {
    const { agent, chat, session } = takeOver()
    agent.last().emit({ kind: "session", id: "sdk-7" })
    agent.last().emit({ kind: "turn-end", reason: "done" })

    const ended = await chat.endTakeOver(session.id)

    expect(ended.takeoverTicket).toBeUndefined()
    expect(agent.hasTranscript(PROJECT, "sdk-7")).toBe(true)
    chat.send(session.id, "Thanks")
    expect(agent.last().options).toMatchObject({ cwd: PROJECT, resume: "sdk-7" })
  })
})

describe("what a session touched (#81)", () => {
  const refs = (session: string) => state.sessionRefs(session).map(({ at: _, ...ref }) => ref)
  const withRefs = () => {
    const agent = fakeChatAgent()
    let ids = 0
    const project: ChatTracker = {
      trackerTool: async (name) =>
        name === "propose_tickets"
          ? {
              text: "Proposed.",
              isError: false,
              proposal: {
                kind: "tickets",
                spec: 5,
                specTitle: "Spec: Search",
                tickets: [
                  { title: "Index", body: "", blockedBy: [], blockedByProposed: [], warnings: [] },
                  { title: "Query", body: "", blockedBy: [], blockedByProposed: [1], warnings: [] }
                ]
              }
            }
          : { text: "Proposed.", isError: false, proposal: { kind: "spec", title: "Spec: Export", body: "" } },
      publishProposal: async (proposal) => ({ ok: true, numbers: proposal.kind === "tickets" ? [21, 22] : [30] })
    }
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      now: () => at,
      newId: () => `s-${++ids}`,
      tracker: () => project,
      attach: async (_, chips) =>
        chips.map((chip) =>
          chip.kind === "ticket"
            ? { chip, spec: 7, label: `#${chip.number} Login`, content: "…" }
            : { chip, label: chip.kind, content: "…" }
        )
    })
    return { agent, chat }
  }
  const tool = (connection: FakeConnection, name: string) => {
    const found = connection.options.inProcessTools?.find((t) => t.name === name)
    if (found === undefined) throw new Error(`No tool ${name}`)
    return found
  }

  it("stores a ref for each spec, ticket (with its spec) and ADR chip, and for the slash command a message starts with", async () => {
    const { chat } = withRefs()
    const session = chat.create({ project: "/repos/app" })

    await chat.send(session.id, "/to-tickets for these, then /tdd", [
      { kind: "spec", number: 4 },
      { kind: "ticket", number: 12 },
      { kind: "adr", path: "docs/adr/0008-knowledge.md" },
      { kind: "glossary" }
    ])

    expect(refs(session.id)).toEqual([
      { kind: "spec", number: 4 },
      { kind: "ticket", number: 12 },
      { kind: "spec", number: 7 },
      { kind: "adr", path: "docs/adr/0008-knowledge.md" },
      { kind: "skill", name: "to-tickets" }
    ])
  })

  it("stores a proposal's spec, and the specs and tickets an accepted proposal made", async () => {
    const { agent, chat } = withRefs()
    const session = chat.create({ project: "/repos/app" })
    chat.send(session.id, "Plan it")
    await tool(agent.last(), "propose_tickets").run({})
    await tool(agent.last(), "propose_spec").run({})

    await chat.acceptProposal(session.id, "s-2")
    await chat.acceptProposal(session.id, "s-3")

    expect(refs(session.id)).toEqual([
      { kind: "spec", number: 5 },
      { kind: "ticket", number: 21 },
      { kind: "ticket", number: 22 },
      { kind: "spec", number: 5 },
      { kind: "spec", number: 30 }
    ])
  })

  it("stores a take-over's ticket and its spec", () => {
    const { chat } = setUp()
    const session = chat.startTakeOver({
      project: "/repos/app",
      ticket: 7,
      spec: 3,
      label: "Take-over of #7",
      context: "…",
      text: "Go on."
    })

    expect(refs(session.id)).toEqual([
      { kind: "ticket", number: 7 },
      { kind: "spec", number: 3 }
    ])
  })
})

describe("deleting and exporting a session (#83)", () => {
  it("deletes a project session's rows and transcript, leaving the files it wrote in the project", async () => {
    const root = join(dir, "repo")
    await mkdir(root, { recursive: true })
    const { agent, chat } = setUp()
    const session = chat.create({ project: root })
    chat.send(session.id, "Write a.ts")
    const connection = agent.last()
    connection.emit({ kind: "session", id: "sdk-1" })
    const call = { id: "t1", name: "Write", input: { file_path: join(root, "a.ts") } }
    await connection.options.tools?.before(call)
    await writeFile(join(root, "a.ts"), "export {}\n")
    await connection.options.tools?.after(call)
    connection.emit({ kind: "turn-end", reason: "done" })

    expect(await chat.remove([session.id])).toEqual({ deleted: [session.id], refused: [] })

    expect(chat.session(session.id)).toBeUndefined()
    expect(chat.events(session.id)).toEqual([])
    expect(state.sessionRefs(session.id)).toEqual([])
    expect(chat.sessions(root)).toEqual([])
    expect(agent.hasTranscript(root, "sdk-1")).toBe(false)
    expect(await readFile(join(root, "a.ts"), "utf8")).toBe("export {}\n")
  })

  it("counts an unknown id as already deleted without stopping the batch", async () => {
    const { chat } = setUp()
    const session = chat.create({ project: null })

    expect(await chat.remove(["gone", session.id])).toEqual({ deleted: ["gone", session.id], refused: [] })
    expect(chat.session(session.id)).toBeUndefined()
  })

  it("deletes several sessions, a session without a project with its scratch folder", async () => {
    const { agent, chat } = setUp()
    const scratch = chat.create({ project: null })
    chat.send(scratch.id, "Hi")
    agent.last().emit({ kind: "session", id: "sdk-s" })
    agent.last().emit({ kind: "turn-end", reason: "done" })
    const folder = join(dir, "scratch", scratch.id)
    await writeFile(join(folder, "notes.md"), "# Notes\n")
    const other = chat.create({ project: "/repos/app" })

    expect(await chat.remove([scratch.id, other.id])).toEqual({ deleted: [scratch.id, other.id], refused: [] })

    expect(existsSync(folder)).toBe(false)
    expect(agent.hasTranscript(folder, "sdk-s")).toBe(false)
    expect(chat.sessions(null)).toEqual([])
    expect(chat.sessions("/repos/app")).toEqual([])
  })

  it("refuses a session in a turn and one whose take-over worktree exists, deleting the others", async () => {
    const { agent, chat } = setUp()
    const takeOver = chat.startTakeOver({ project: "/repos/app", ticket: 7, label: "Take-over of #7", context: "", text: "Continue" })
    agent.last().emit({ kind: "turn-end", reason: "done" })
    const working = chat.create({ project: "/repos/app" })
    chat.send(working.id, "Go")
    const idle = chat.create({ project: "/repos/app" })

    expect(await chat.remove([working.id, takeOver.id, idle.id])).toEqual({
      deleted: [idle.id],
      refused: [
        { session: working.id, reason: "turn" },
        { session: takeOver.id, reason: "takeover", ticket: 7 }
      ]
    })
    expect(chat.session(working.id)).toBeDefined()
    expect(chat.session(takeOver.id)).toBeDefined()
    expect(chat.session(idle.id)).toBeUndefined()
  })

  it("exports a session as one Markdown file: messages, a line per tool step, file diffs and proposals with their decisions, chips as labels", async () => {
    const root = join(dir, "repo")
    await mkdir(root, { recursive: true })
    await writeFile(join(root, "login.ts"), "one\nthree\n")
    const { chat } = setUp()
    const session = chat.create({ project: root })
    chat.rename(session.id, "Login fix")
    const blocks: SessionBlock[] = [
      { kind: "attachment", chip: { kind: "adr", path: "docs/adr/0007-x.md" }, label: "ADR 0007", content: "# ADR 0007\n" },
      { kind: "user", text: "Why does login fail?" },
      { kind: "text", text: "Let me look." },
      { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"login.ts"}' },
      { kind: "tool-result", id: "t1", output: "export const secret = 1", isError: false },
      { kind: "approval-request", id: "t2", name: "Bash", input: '{"command":"pnpm   test\\n  --run"}' },
      { kind: "approval", id: "t2", answer: "once" },
      { kind: "tool-call", id: "t2", name: "Bash", input: '{"command":"pnpm   test\\n  --run"}' },
      { kind: "artifact", id: "t3", path: join(root, "login.ts"), before: "one\ntwo\n" },
      { kind: "artifact-decision", id: "t3", decision: "accepted" },
      { kind: "proposal", id: "p1", proposal: { kind: "spec", title: "Spec: Search", body: "None.\n" } },
      { kind: "proposal-decision", id: "p1", decision: "discarded" },
      {
        kind: "proposal",
        id: "p2",
        proposal: {
          kind: "tickets",
          spec: 12,
          specTitle: "Spec: Search",
          tickets: [
            { title: "Index", body: "", blockedBy: [], blockedByProposed: [], warnings: [] },
            { title: "Query", body: "", blockedBy: [], blockedByProposed: [], warnings: [] }
          ]
        }
      },
      { kind: "text", text: "Done." },
      { kind: "turn-end", reason: "done" }
    ]
    for (const block of blocks) state.appendSessionEvent(session.id, block, at.toISOString())
    const path = join(dir, "login-fix.md")

    await chat.exportSession(session.id, path)

    expect(await readFile(path, "utf8")).toBe(
      [
        "# Login fix",
        "",
        `Project: ${root}  `,
        "Started: 2026-12-10T09:00:00.000Z",
        "",
        "**Attached:** ADR 0007",
        "",
        "**You:**",
        "",
        "Why does login fail?",
        "",
        "**Agent:**",
        "",
        "Let me look.",
        "",
        "- Tool: Read `login.ts`",
        "- Tool: Bash `pnpm test --run`",
        "",
        "**File:** `login.ts` (accepted)",
        "",
        "```diff",
        " one",
        "-two",
        "+three",
        "```",
        "",
        "**Proposal:** Spec: Search (discarded)",
        "",
        "**Proposal:** Tickets for #12 Spec: Search (undecided)",
        "",
        "- Index",
        "- Query",
        "",
        "**Agent:**",
        "",
        "Done.",
        ""
      ].join("\n")
    )
  })
})

describe("knowledge in chat sessions (#77)", () => {
  const ALL = ["chat", "implementer", "reviewer", "fixer"] as const
  const ADR = {
    scope: "project",
    kind: "adr",
    path: "docs/adr/0014-use-sqlite.md",
    where: "docs/adr/0014-use-sqlite.md",
    title: "Use SQLite",
    inclusion: { include: "mentioned", roles: ALL },
    content: "# Use SQLite\n\nWe store sessions in SQLite."
  } as const
  const UI = {
    scope: "project",
    kind: "rule",
    path: ".specwright/agent-rules/ui.md",
    where: ".specwright/agent-rules/ui.md",
    title: "How we build UI",
    inclusion: { include: "always", roles: ["chat", "reviewer"] },
    content: "Buttons say what they do."
  } as const
  const SOLID = {
    scope: "global",
    kind: "rule",
    path: ".specwright/agent-rules/solid.md",
    where: "~/.specwright/agent-rules/solid.md",
    title: "SOLID",
    inclusion: { include: "always", roles: ["implementer"] },
    content: "Follow SOLID."
  } as const
  const BILLING = {
    scope: "global",
    kind: "doc",
    path: "billing.md",
    where: "~/.specwright/knowledge/billing.md",
    title: "Billing domain",
    inclusion: { include: "mentioned", roles: ["chat"] },
    content: "Invoices are monthly."
  } as const
  const items = [ADR, UI, SOLID, BILLING]
  const withKnowledge = (attached: readonly Attachment[] = []) => {
    const agent = fakeChatAgent()
    let ids = 0
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      now: () => at,
      newId: () => `s-${++ids}`,
      knowledge: async () => items,
      attach: async () => [...attached]
    })
    return { agent, chat }
  }

  it("appends the chat role's Always items to a project session's system prompt, and not an implementer-only one", async () => {
    const { agent, chat } = withKnowledge()
    const session = chat.create({ project: "/repos/app" })

    await chat.send(session.id, "Hello")

    const prompt = agent.last().options.appendSystemPrompt ?? ""
    expect(prompt).toContain("How we build UI")
    expect(prompt).toContain(".specwright/agent-rules/ui.md")
    expect(prompt).toContain("Buttons say what they do.")
    expect(prompt).not.toContain("Follow SOLID.")
    expect(agent.last().sent).toEqual(["Hello"])
  })

  it("gives a take-over session the implementer's Always items as well as chat's", async () => {
    const { agent, chat } = withKnowledge()
    chat.startTakeOver({ project: "/repos/app", ticket: 7, label: "Take-over of #7", context: "…", text: "Go on." })

    await vi.waitFor(() => expect(agent.connections).toHaveLength(1))

    const prompt = agent.last().options.appendSystemPrompt ?? ""
    expect(prompt).toContain("Buttons say what they do.")
    expect(prompt).toContain("Follow SOLID.")
    expect(prompt).toContain("~/.specwright/agent-rules/solid.md")
  })

  it("attaches a mentioned item as an auto chip above the message that names it, also when a chip's content names it", async () => {
    const terminal = {
      chip: { kind: "terminal", label: "Output", text: "billing.md failed" },
      label: "Output",
      content: "billing.md failed"
    } as const
    const { agent, chat } = withKnowledge([terminal])
    const session = chat.create({ project: "/repos/app" })

    await chat.send(session.id, "Does ADR 0014 still hold?", [terminal.chip])

    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "attachment", ...terminal },
      { kind: "attachment", chip: { kind: "adr", path: ADR.path }, label: "Use SQLite", content: ADR.content, auto: true },
      {
        kind: "attachment",
        chip: { kind: "knowledge", scope: "global", path: "billing.md" },
        label: "Billing domain",
        content: BILLING.content,
        auto: true
      },
      { kind: "user", text: "Does ADR 0014 still hold?" }
    ])
    expect(agent.last().sent[0]).toContain(`<attachment label="Use SQLite">\n${ADR.content}\n</attachment>`)
  })

  it("adds no auto chip for an item attached by hand", async () => {
    const hand = { chip: { kind: "adr", path: ADR.path }, label: "0014-use-sqlite.md", content: ADR.content } as const
    const { chat } = withKnowledge([hand])
    const session = chat.create({ project: "/repos/app" })

    await chat.send(session.id, "Does ADR 0014 still hold?", [hand.chip])

    expect(state.sessionEvents(session.id).map((e) => e.block)).toEqual([
      { kind: "attachment", ...hand },
      { kind: "user", text: "Does ADR 0014 still hold?" }
    ])
  })
})

describe("skills in chat sessions (#78)", () => {
  const withSkills = () => {
    const agent = fakeChatAgent()
    const asked: (readonly string[])[] = []
    let ids = 0
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      now: () => at,
      newId: () => `s-${++ids}`,
      skills: async (_project, roles) => {
        asked.push(roles)
        return roles.includes("implementer") ? ["grill-with-docs", "tdd"] : ["grill-with-docs"]
      }
    })
    return { agent, chat, asked }
  }

  it("passes the skills included for chat as a project session's allowlist", async () => {
    const { agent, chat, asked } = withSkills()
    const session = chat.create({ project: "/repos/app" })

    await chat.send(session.id, "Hello")

    expect(asked).toEqual([["chat"]])
    expect(agent.last().options.skills).toEqual(["grill-with-docs"])
    expect(agent.last().sent).toEqual(["Hello"])
  })

  it("gives a take-over session the skills included for the implementer as well", async () => {
    const { agent, chat } = withSkills()
    chat.startTakeOver({ project: "/repos/app", ticket: 7, label: "Take-over of #7", context: "…", text: "Go on." })

    await vi.waitFor(() => expect(agent.connections).toHaveLength(1))

    expect(agent.last().options.skills).toEqual(["grill-with-docs", "tdd"])
  })
})

describe("the Library in sessions without a project (#80)", () => {
  it("gives a session without a project the no-project Library's Always items and skill allowlist", async () => {
    const agent = fakeChatAgent()
    const asked: (string | null)[] = []
    const scratchRule = {
      scope: "global",
      kind: "rule",
      path: ".specwright/agent-rules/notes.md",
      where: "~/.specwright/agent-rules/notes.md",
      title: "Scratch notes",
      inclusion: { include: "always", roles: ["chat"] },
      content: "Keep it short."
    } as const
    const chat = createChat({
      agent,
      state,
      scratch: join(dir, "scratch"),
      now: () => at,
      newId: () => "s-1",
      knowledge: async (project) => {
        asked.push(project)
        return project === null ? [scratchRule] : []
      },
      skills: async (project) => (project === null ? ["tdd"] : ["grill-with-docs"])
    })
    const session = chat.create({ project: null })

    await chat.send(session.id, "Hello")

    expect(asked).toEqual([null])
    expect(agent.last().options.appendSystemPrompt).toContain("Keep it short.")
    expect(agent.last().options.skills).toEqual(["tdd"])
    expect(agent.last().sent).toEqual(["Hello"])
  })
})
