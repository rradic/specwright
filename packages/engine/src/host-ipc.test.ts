import { EventEmitter } from "node:events"
import { MessageChannel } from "node:worker_threads"
import type { RoundPlan, RunEvent } from "@specwright/core"
import { afterEach, describe, expect, test } from "vitest"
import {
  type Closeable,
  connectEngine,
  type Engine,
  electronPortEndpoint,
  NotFound,
  type Overview,
  type OverviewUpdate,
  portEndpoint,
  type RunHistory,
  type RunSummary,
  serveEngine,
  type WorkerOutput
} from "./index.js"

const LANE = "spec-7-ipc"
const RUN = "2026-12-12T10-30-00Z"

const OVERVIEW: Overview = { source: "local", base: "main", specs: [{ number: 7, title: "IPC", open: true, tickets: 2 }] }

const PLAN: RoundPlan = {
  goes: [],
  waits: [],
  slots: { free: 4, empty: [{ kind: "exhausted", sentence: "frontier exhausted" }] }
}

const AT = "2026-12-12T10:30:00.000Z"
const HISTORY: RunHistory = {
  events: [
    { kind: "run.start", run: "2026-12-12T10-30-00Z", lane: "spec-7-ipc", at: AT, spec: 7, seq: 1 },
    {
      kind: "instruction.delivered",
      run: "2026-12-12T10-30-00Z",
      lane: "spec-7-ipc",
      at: AT,
      ticket: 3,
      text: "Use ISO dates",
      step: "implement",
      seq: 4
    }
  ],
  blocks: [
    { kind: "gate-output", run: "2026-12-12T10-30-00Z", at: AT, seq: 2, role: "gate", chunk: "$ pnpm check\n" },
    {
      kind: "tool-call",
      run: "2026-12-12T10-30-00Z",
      at: AT,
      seq: 3,
      ticket: 3,
      role: "implementer",
      step: "implement",
      name: "Bash",
      input: "ls"
    }
  ]
}
const RUNS: readonly RunSummary[] = [
  { run: "2026-12-12T10-30-00Z", start: AT, merged: [], failed: [] },
  { run: "2026-12-11T10-30-00Z", start: AT, end: AT, reason: "error", message: "process died", merged: [2], failed: [3] }
]

/** A scripted engine: records each call and answers with the worked values below. */
function scriptedEngine() {
  const calls: unknown[][] = []
  const events = new Set<(e: RunEvent) => void>()
  const outputs = new Set<(o: WorkerOutput) => void>()
  const overviews = new Set<(u: OverviewUpdate) => void>()
  const libraryChanges = new Set<() => void>()
  const engine: Engine = {
    async plan(spec) {
      calls.push(["plan", spec])
      if (spec === 404) throw new NotFound("No spec #404.")
      return PLAN
    },
    async start(spec, options) {
      calls.push(["start", spec, options])
      return spec === 7 ? { ok: true, run: RUN } : { ok: false, reason: "no gates configured" }
    },
    async retry(ticket) {
      calls.push(["retry", ticket])
    },
    async markReady(ticket) {
      calls.push(["markReady", ticket])
    },
    async startOver(ticket) {
      calls.push(["startOver", ticket])
      throw new Error("A worker is building #3: stop it before starting over.")
    },
    async stopRun(run) {
      calls.push(["stopRun", run])
    },
    async stopWorker(run, ticket) {
      calls.push(["stopWorker", run, ticket])
    },
    async takeOver(spec, run, ticket) {
      calls.push(["takeOver", spec, run, ticket])
      return { ticket, branch: `issue-${ticket}`, worktree: `/repo/.specwright/worktrees/takeover-${ticket}`, context: "" }
    },
    async handBack(ticket, message) {
      calls.push(["handBack", ticket, message])
    },
    async discardTakeOver(ticket) {
      calls.push(["discardTakeOver", ticket])
    },
    async instruct(run, ticket, text) {
      calls.push(["instruct", run, ticket, text])
    },
    async buildImage(onOutput) {
      onOutput("Step 1/3\n")
      onOutput("Step 2/3\n")
      return { ok: true, image: "specwright-ipc:abc123" }
    },
    async decisions(spec) {
      calls.push(["decisions", spec])
      return []
    },
    async closeDecision(spec, id, answer) {
      calls.push(["closeDecision", spec, id, answer])
      throw new NotFound(`Spec #${spec}'s lane has no decision ${id}.`)
    },
    async history(spec, run) {
      calls.push(["history", spec, run])
      return HISTORY
    },
    async runs(spec) {
      calls.push(["runs", spec])
      return RUNS
    },
    async exportRun(spec, run, path) {
      calls.push(["exportRun", spec, run, path])
    },
    subscribe(onEvent) {
      events.add(onEvent)
      return () => events.delete(onEvent)
    },
    subscribeOutput(onOutput) {
      outputs.add(onOutput)
      return () => outputs.delete(onOutput)
    },
    async overview() {
      calls.push(["overview"])
      return OVERVIEW
    },
    async chipChoices() {
      calls.push(["chipChoices"])
      return { specs: [], adrs: [] }
    },
    async attachments(chips) {
      calls.push(["attachments", chips])
      return chips.map((chip) => ({ chip, label: "GLOSSARY.md", content: "GLOSSARY.md\n\n# Glossary\n" }))
    },
    async item(number) {
      calls.push(["item", number])
      return { number, title: "Login", body: "Body\n", hash: "h1" }
    },
    async saveItem(number, body, hash) {
      calls.push(["saveItem", number, body, hash])
      return { ok: false, theirs: "Theirs\n", hash: "h2" }
    },
    async problems() {
      calls.push(["problems"])
      return []
    },
    async projectFile(path) {
      calls.push(["projectFile", path])
      return { path, content: "" }
    },
    async knowledge() {
      calls.push(["knowledge"])
      return {
        items: [],
        looked: {
          adr: { path: "docs/adr/", found: false },
          glossary: { path: "GLOSSARY.md", found: false },
          knowledge: { paths: ["docs/"], found: false },
          global: "/home/u/.specwright/knowledge"
        }
      }
    },
    async knowledgeDocument(scope, path) {
      calls.push(["knowledgeDocument", scope, path])
      return { content: "", hash: "h0" }
    },
    async rules() {
      return []
    },
    async ruleDocument() {
      return { content: "", hash: "h0" }
    },
    async skills() {
      return []
    },
    async skillDocument() {
      return { content: "" }
    },
    async inclusion() {
      return { items: [], estimate: {} as Awaited<ReturnType<Engine["inclusion"]>>["estimate"] }
    },
    async setInclusion() {},
    rolesMap: async () => ({ drifted: false, imported: false }),
    async regenerateRolesMap() {},
    async addRolesImport() {},
    async includedItems() {
      return []
    },
    async skillInclusion() {
      return []
    },
    async setSkillInclusion() {},
    async skillAllowlist() {
      return []
    },
    async saveDocument(tab, scope, path, content, hash) {
      calls.push(["saveDocument", tab, scope, path, content, hash])
      return { ok: false, theirs: "Theirs\n", hash: "h2" }
    },
    async createDocument(scope, kind, name) {
      calls.push(["createDocument", scope, kind, name])
      return { tab: "rules", scope, path: ".specwright/agent-rules/ui.md" }
    },
    async deleteDocument(tab, scope, path) {
      calls.push(["deleteDocument", tab, scope, path])
    },
    async customizePrompt(prompt) {
      calls.push(["customizePrompt", prompt])
      return { tab: "rules", scope: "project", path: ".specwright/prompts/reviewer.md" }
    },
    async compareWithDefault(prompt) {
      calls.push(["compareWithDefault", prompt])
      return { default: "Default.\n", customized: "Mine.\n" }
    },
    async revertPrompt(prompt) {
      calls.push(["revertPrompt", prompt])
    },
    subscribeLibrary(onChange) {
      libraryChanges.add(onChange)
      return () => libraryChanges.delete(onChange)
    },
    async trackerTool(name, input) {
      calls.push(["trackerTool", name, input])
      return { text: "#1 Spec: Login (open, 0 tickets)", isError: false }
    },
    async publishProposal(proposal, hash) {
      calls.push(["publishProposal", proposal, hash])
      return { ok: true, numbers: [7] }
    },
    subscribeOverview(onUpdate) {
      overviews.add(onUpdate)
      return () => overviews.delete(onUpdate)
    },
    async refresh() {
      calls.push(["refresh"])
    },
    async pause() {
      calls.push(["pause"])
    },
    async resume() {
      calls.push(["resume"])
    }
  }
  return {
    engine,
    calls,
    emit: (e: RunEvent) => {
      for (const l of events) l(e)
    },
    write: (o: WorkerOutput) => {
      for (const l of outputs) l(o)
    },
    update: (u: OverviewUpdate) => {
      for (const l of overviews) l(u)
    },
    libraryChanged: () => {
      for (const l of libraryChanges) l()
    }
  }
}

const open: { close(): void }[] = []
afterEach(() => {
  for (const o of open.splice(0)) o.close()
})

function host() {
  const scripted = scriptedEngine()
  const { port1, port2 } = new MessageChannel()
  const server: Closeable = serveEngine(scripted.engine, portEndpoint(port1))
  const client = connectEngine(portEndpoint(port2))
  open.push(client, server, port1, port2)
  return { ...scripted, client }
}

describe("the IPC adapter", () => {
  test("every call round-trips with the engine's result and arguments", async () => {
    const { client, calls } = host()

    expect(await client.plan(7)).toEqual(PLAN)
    expect(await client.start(7, { credentials: { claude: "c", github: "g" }, notify: false })).toEqual({ ok: true, run: RUN })
    expect(await client.start(8, { credentials: {} })).toEqual({ ok: false, reason: "no gates configured" })
    expect(await client.retry(3)).toBeUndefined()
    expect(await client.stopRun(RUN)).toBeUndefined()
    expect(await client.stopWorker(RUN, 3)).toBeUndefined()
    expect(await client.instruct(RUN, 3, "use the fake clock")).toBeUndefined()
    expect(await client.history(7, RUN)).toEqual(HISTORY)
    expect(await client.runs(7)).toEqual(RUNS)
    expect(await client.exportRun(7, RUN, "/tmp/run.log")).toBeUndefined()
    expect(await client.item(12)).toEqual({ number: 12, title: "Login", body: "Body\n", hash: "h1" })
    expect(await client.saveItem(12, "Mine\n", "h1")).toEqual({ ok: false, theirs: "Theirs\n", hash: "h2" })

    expect(calls).toEqual([
      ["plan", 7],
      ["start", 7, { credentials: { claude: "c", github: "g" }, notify: false }],
      ["start", 8, { credentials: {} }],
      ["retry", 3],
      ["stopRun", RUN],
      ["stopWorker", RUN, 3],
      ["instruct", RUN, 3, "use the fake clock"],
      ["history", 7, RUN],
      ["runs", 7],
      ["exportRun", 7, RUN, "/tmp/run.log"],
      ["item", 12],
      ["saveItem", 12, "Mine\n", "h1"]
    ])
  })

  test("an error crosses as its tag and message", async () => {
    const { client } = host()

    await expect(client.plan(404)).rejects.toMatchObject({ _tag: "NotFound", message: "No spec #404." })
    const untagged = await client.startOver(3).catch((e: unknown) => e)
    expect(untagged).toMatchObject({ message: "A worker is building #3: stop it before starting over." })
    expect((untagged as { _tag?: string })._tag).toBeUndefined()
  })

  test("buildImage streams its output to the caller, then returns its result", async () => {
    const { client } = host()
    const chunks: string[] = []

    expect(await client.buildImage((c) => chunks.push(c))).toEqual({ ok: true, image: "specwright-ipc:abc123" })
    expect(chunks).toEqual(["Step 1/3\n", "Step 2/3\n"])
  })

  test("run events and worker output arrive on their own channels, in order", async () => {
    const { client, emit, write } = host()
    const events: RunEvent[] = []
    const outputs: WorkerOutput[] = []
    client.subscribe((e) => events.push(e))
    client.subscribeOutput((o) => outputs.push(o))

    const at = "2026-12-12T10:30:00.000Z"
    const started: RunEvent = { kind: "run.start", run: RUN, lane: LANE, at, spec: 7 }
    const gate: RunEvent = { kind: "gate.result", run: RUN, lane: LANE, at, gate: "preflight", passed: true }
    const finished: RunEvent = { kind: "run.finish", run: RUN, lane: LANE, at, reason: "nothing-ready" }
    emit(started)
    const gateOut: WorkerOutput = { kind: "gate-output", run: RUN, at, seq: 2, role: "gate", chunk: "pnpm check\n" }
    const said: WorkerOutput = {
      kind: "text",
      run: RUN,
      at,
      seq: 4,
      ticket: 3,
      role: "implementer",
      step: "implement",
      text: "writing a.ts\n"
    }
    write(gateOut)
    emit(gate)
    write(said)
    emit(finished)

    await expect.poll(() => events.length).toBe(3)
    await expect.poll(() => outputs.length).toBe(2)
    expect(events).toEqual([started, gate, finished])
    expect(outputs).toEqual([gateOut, said])
  })

  test("the overview and the poll controls round-trip; overview updates arrive on their own channel (#38)", async () => {
    const { client, calls, update } = host()
    const updates: OverviewUpdate[] = []
    client.subscribeOverview((u) => updates.push(u))

    expect(await client.overview()).toEqual(OVERVIEW)
    await client.refresh()
    await client.pause()
    await client.resume()
    update({ ok: true, overview: OVERVIEW })
    update({ ok: false, reason: "Can't read specs: gone" })

    expect(calls).toEqual([["overview"], ["refresh"], ["pause"], ["resume"]])
    await expect.poll(() => updates.length).toBe(2)
    expect(updates).toEqual([
      { ok: true, overview: OVERVIEW },
      { ok: false, reason: "Can't read specs: gone" }
    ])
  })

  test("the Library's edits round-trip; its changes arrive on their own channel (#73)", async () => {
    const { client, calls, libraryChanged } = host()
    let changes = 0
    client.subscribeLibrary(() => changes++)

    expect(await client.saveDocument("knowledge", "project", "docs/brief.md", "Mine\n", "h1")).toEqual({
      ok: false,
      theirs: "Theirs\n",
      hash: "h2"
    })
    expect(await client.createDocument("project", "rule", "UI")).toEqual({
      tab: "rules",
      scope: "project",
      path: ".specwright/agent-rules/ui.md"
    })
    expect(await client.deleteDocument("rules", "global", ".specwright/agent-rules/solid.md")).toBeUndefined()
    expect(await client.customizePrompt("reviewer")).toEqual({ tab: "rules", scope: "project", path: ".specwright/prompts/reviewer.md" })
    expect(await client.compareWithDefault("reviewer")).toEqual({ default: "Default.\n", customized: "Mine.\n" })
    expect(await client.revertPrompt("reviewer")).toBeUndefined()
    libraryChanged()

    expect(calls).toEqual([
      ["saveDocument", "knowledge", "project", "docs/brief.md", "Mine\n", "h1"],
      ["createDocument", "project", "rule", "UI"],
      ["deleteDocument", "rules", "global", ".specwright/agent-rules/solid.md"],
      ["customizePrompt", "reviewer"],
      ["compareWithDefault", "reviewer"],
      ["revertPrompt", "reviewer"]
    ])
    await expect.poll(() => changes).toBe(1)
  })

  test("an Electron-shaped port delivers each message's data", () => {
    const port = Object.assign(new EventEmitter(), { sent: [] as unknown[], postMessage: (m: unknown) => port.sent.push(m) })
    const endpoint = electronPortEndpoint(port)
    const received: unknown[] = []
    const stop = endpoint.listen((m) => received.push(m))

    port.emit("message", { data: { kind: "call", id: 0 } })
    stop()
    port.emit("message", { data: { kind: "call", id: 1 } })
    endpoint.post({ kind: "result", id: 0 })

    expect(received).toEqual([{ kind: "call", id: 0 }])
    expect(port.sent).toEqual([{ kind: "result", id: 0 }])
  })

  test("an Electron message port is started when listened on", () => {
    let started = 0
    const port = Object.assign(new EventEmitter(), { postMessage: () => undefined, start: () => started++ })
    electronPortEndpoint(port).listen(() => undefined)
    expect(started).toBe(1)
  })

  test("an unknown request kind is answered with an error", async () => {
    const scripted = scriptedEngine()
    const { port1, port2 } = new MessageChannel()
    open.push(serveEngine(scripted.engine, portEndpoint(port1)), port1, port2)
    const replies: unknown[] = []
    port2.on("message", (m) => replies.push(m))

    port2.postMessage({ kind: "bogus", id: 5 })

    await expect.poll(() => replies.length).toBe(1)
    expect(replies[0]).toMatchObject({ kind: "error", id: 5 })
  })

  test("a closed server sends no reply for a call still running", async () => {
    const scripted = scriptedEngine()
    const { port1, port2 } = new MessageChannel()
    const server = serveEngine(scripted.engine, portEndpoint(port1))
    open.push(port1, port2)
    const replies: unknown[] = []
    port2.on("message", (m) => replies.push(m))

    port2.postMessage({ kind: "call", id: 1, method: "plan", args: [7] })
    server.close()
    port2.postMessage({ kind: "call", id: 2, method: "plan", args: [7] })
    await new Promise((r) => setTimeout(r, 50))

    expect(replies).toEqual([])
  })
})
