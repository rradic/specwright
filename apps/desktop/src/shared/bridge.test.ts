import { describe, expect, it } from "vitest"
import { type ChatSessions, createHandlers, forwardChatUpdates, type HandlerDeps } from "../main/handlers"
import {
  type BridgeHandlers,
  type ChatUpdate,
  createBridge,
  eventChannel,
  type KnowledgeList,
  type OverviewUpdate,
  type ProjectOverview,
  type ProjectTabs,
  type PublishResult,
  type RoundPlan,
  type RunHistory,
  type RunSummary,
  registerHandlers,
  type SaveItemResult,
  type SessionEvent,
  type SessionRecord,
  type SettingsResult,
  type Started,
  sendEvent
} from "./bridge"

/** Wires a bridge to handlers the way preload and main do, with maps standing in for IPC. */
function wire(handlers: BridgeHandlers) {
  const listeners = new Map<string, (payload: unknown) => unknown>()
  registerHandlers(handlers, (name, listener) => listeners.set(name, listener))
  const ipcNames = [...listeners.keys()]
  const subscribers = new Map<string, Set<(payload: unknown) => void>>()
  const bridge = createBridge(
    async (name, payload) => {
      const listener = listeners.get(`specwright:${name}`)
      if (!listener) throw new Error(`no handler on specwright:${name}`)
      return listener(payload)
    },
    (channel, listener) => {
      const set = subscribers.get(channel) ?? new Set()
      subscribers.set(channel, set)
      set.add(listener)
      return () => set.delete(listener)
    }
  )
  /** What main's `webContents.send` does: every listener on the channel gets the payload. */
  const send = (channel: string, payload: unknown) => {
    for (const l of subscribers.get(channel) ?? []) l(payload)
  }
  return { bridge, ipcNames, send }
}

const SETTINGS = {
  questions: [],
  settled: { maxParallel: 2, readyBy: "human", models: { implementer: "m", reviewer: "m", fixer: "m" } },
  models: ["m"],
  readyBy: ["human"]
} as const

const OVERVIEW: ProjectOverview = {
  source: "local",
  base: "main",
  specs: [{ number: 35, title: "Spec: Desktop shell", open: true, tickets: 4 }]
}

/** A project engine as main holds it, recording the poll controls it is asked for. */
const ESTIMATE = {
  chat: { tokens: 0, over: false },
  implementer: { tokens: 0, over: false },
  reviewer: { tokens: 0, over: false },
  fixer: { tokens: 0, over: false }
}

function fakeEngine(calls: string[] = []) {
  return {
    overview: async () => OVERVIEW,
    refresh: async () => {
      calls.push("refresh")
    },
    pause: async () => {
      calls.push("pause")
    },
    resume: async () => {
      calls.push("resume")
    },
    start: async (): Promise<Started> => ({ ok: true, run: "run-1" }),
    plan: async (): Promise<RoundPlan> => ({ goes: [], waits: [], slots: { free: 2, empty: [] } }),
    history: async (): Promise<RunHistory> => ({ events: [], blocks: [] }),
    runs: async (): Promise<readonly RunSummary[]> => [],
    exportRun: async () => {},
    chipChoices: async () => ({ specs: [], adrs: [] }),
    attachments: async () => [],
    stopRun: async () => {},
    stopWorker: async () => {},
    instruct: async () => {},
    retry: async () => {},
    markReady: async () => {},
    takeOver: async (_spec: number, _run: string, ticket: number) => ({
      ticket,
      branch: `issue-${ticket}`,
      worktree: `/repos/app/.specwright/worktrees/takeover-${ticket}`,
      context: "## Ticket"
    }),
    handBack: async () => {},
    discardTakeOver: async () => {},
    item: async (number: number) => ({ number, title: "Login", body: "Body\n", hash: "h1" }),
    saveItem: async (): Promise<SaveItemResult> => ({ ok: true, hash: "h2" }),
    trackerTool: async () => ({ text: "", isError: false }),
    publishProposal: async (): Promise<PublishResult> => ({ ok: true, numbers: [] }),
    problems: async () => [],
    projectFile: async (path: string) => ({ path, content: "" }),
    knowledge: async (): Promise<KnowledgeList> => ({
      items: [],
      looked: {
        adr: { path: "docs/adr/", found: false },
        glossary: { path: "GLOSSARY.md", found: false },
        knowledge: { paths: ["docs/"], found: false },
        global: "/home/u/.specwright/knowledge"
      }
    }),
    knowledgeDocument: async () => ({ content: "", hash: "" }),
    rules: async () => [],
    ruleDocument: async () => ({ content: "", hash: "" }),
    skills: async () => [],
    skillDocument: async () => ({ content: "" }),
    inclusion: async () => ({ items: [], estimate: ESTIMATE }),
    setInclusion: async () => {},
    rolesMap: async () => ({ drifted: false, imported: false }),
    regenerateRolesMap: async () => {},
    addRolesImport: async () => {},
    includedItems: async () => [],
    skillInclusion: async () => [],
    setSkillInclusion: async () => {},
    skillAllowlist: async () => [],
    saveDocument: async () => ({ ok: true as const, hash: "" }),
    createDocument: async () => ({ tab: "knowledge" as const, scope: "project" as const, path: "docs/x.md" }),
    deleteDocument: async () => {},
    customizePrompt: async () => ({ tab: "rules" as const, scope: "project" as const, path: ".specwright/prompts/reviewer.md" }),
    compareWithDefault: async () => ({ default: "", customized: "" }),
    revertPrompt: async () => {}
  }
}

const deps = (overrides: Partial<HandlerDeps> = {}): HandlerDeps => ({
  version: "1.4.0",
  appState: { recentProjects: () => [], tabs: () => ({ tabs: [] }), saveTabs: () => {} },
  describeProject: async (path) => ({ path, name: "app", source: "unset" }),
  windows: { open: async () => {}, openFolder: async () => {}, chooseFolder: async () => null, chooseSavePath: async () => null },
  setup: {
    view: async () => {
      throw new Error("no view in this test")
    },
    apply: async () => {},
    settings: async () => {
      throw new Error("no settings in this test")
    },
    saveSettings: async () => {
      throw new Error("no settings in this test")
    }
  },
  git: { initialize: async () => {}, setIdentity: async () => {}, missing: async () => [], initialCommit: async () => {} },
  engines: { get: () => fakeEngine(), reload: () => {} },
  noProjectLibrary: fakeEngine(),
  credentials: {
    list: () => [],
    saveClaude: async () => ({ ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: "0000" } }),
    remove: () => {},
    read: async () => ({})
  },
  github: {
    requestCode: async () => ({ ok: false, refusal: { kind: "failed", reason: "no GitHub in this test" } }),
    open: async () => {},
    awaitApproval: async () => ({ ok: false, refusal: { kind: "expired" } }),
    cancel: () => {},
    ghAvailable: async () => false,
    importGh: async () => ({ ok: false, refusal: { kind: "noGh" } }),
    clientId: () => ({ value: "Ov23shipped", custom: false }),
    setClientId: () => {}
  },
  githubChanged: () => {},
  setupToken: { start: () => {}, input: () => {} },
  terminals: {
    open: () => ({ id: "", number: 1, output: "", end: 0 }),
    write: () => {},
    resize: () => {},
    close: () => {},
    list: () => [],
    lastOutput: () => undefined
  },
  sandbox: {
    status: async () => ({ runtime: "docker", state: "notInstalled" }),
    start: async () => {},
    download: async () => {},
    build: async () => ({ ok: false, reason: "no sandbox in this test" })
  },
  agents: async () => ({ claude: true }),
  liveRuns: () => [],
  browser: { open: async () => {} },
  notifications: { takeBuildToOpen: () => null },
  chat: stubChat(),
  sessions: { open: async () => {}, take: () => null },
  ...overrides
})

/** A chat that stores sessions and echoes each message as a block, telling its subscribers. */
function stubChat(): ChatSessions & { sent: string[] } {
  const sessions = new Map<string, SessionRecord>()
  const events: SessionEvent[] = []
  const listeners = new Set<(u: ChatUpdate) => void>()
  const tell = (u: ChatUpdate) => {
    for (const l of listeners) l(u)
  }
  const sent: string[] = []
  const moves = new Map<string, string>()
  let defaultModel = "claude-opus-5-5"
  return {
    sent,
    create: ({ project }) => {
      const session: SessionRecord = {
        id: `s-${sessions.size + 1}`,
        project,
        title: "",
        permissionMode: "default",
        created: "t",
        updated: "t"
      }
      sessions.set(session.id, session)
      tell({ kind: "session", session })
      return session
    },
    session: (id) => sessions.get(id),
    sessions: (project) => [...sessions.values()].filter((s) => s.project === project),
    events: (id) => events.filter((e) => e.session === id),
    history: () => ({ sessions: [], facets: { projects: [], specs: [], agents: [], skills: [] } }),
    remove: async (ids) => {
      sent.push(`remove ${ids.join(" ")}`)
      return { deleted: ids.filter((id) => sessions.delete(id)), refused: [] }
    },
    exportSession: async (id, path) => {
      sent.push(`export ${id} ${path}`)
    },
    status: () => ({ working: false, queued: [] }),
    send: async (session, text, chips = []) => {
      sent.push(chips.length === 0 ? text : `${JSON.stringify(chips)} ${text}`)
      const event: SessionEvent = { session, seq: events.length + 1, at: "t", block: { kind: "user", text } }
      events.push(event)
      tell({ kind: "event", event })
    },
    interrupt: async () => {},
    commands: async () => [{ name: "to-spec", description: "Write a spec", source: "user" }],
    projectCommands: async (project: string | null) => [
      { name: project === null ? "scratch" : "to-spec", description: "Write a spec", source: "user" as const }
    ],
    rename: (id, title) => {
      const session = { ...(sessions.get(id) as SessionRecord), title }
      sessions.set(id, session)
      return session
    },
    approve: async (session, id, answer) => {
      sent.push(`${session} ${id} ${answer}`)
    },
    defaultModel: () => defaultModel,
    setDefaultModel: (model) => {
      defaultModel = model
      return model
    },
    setModel: async (id, model) => {
      const session = { ...(sessions.get(id) as SessionRecord), model }
      sessions.set(id, session)
      return session
    },
    setMode: async (id, permissionMode) => {
      const session = { ...(sessions.get(id) as SessionRecord), permissionMode }
      sessions.set(id, session)
      return session
    },
    artifact: async (_session, id) => ({ id, path: "/repos/app/a.ts", before: "one\n", after: "two\n" }),
    accept: async () => {},
    discard: async () => {},
    saveFile: async () => {},
    acceptProposal: async (session, id, hash) => {
      sent.push(`accept ${session} ${id} ${hash ?? ""}`.trim())
      return { ok: true, numbers: [7, 8] }
    },
    discardProposal: async (session, id) => {
      sent.push(`discard ${session} ${id}`)
    },
    startMove: (session, folder) => {
      moves.set(folder, session)
    },
    pendingMove: (folder) => moves.get(folder),
    moveClashes: async () => ["README.md"],
    startTakeOver: ({ project, ticket, text }) => {
      sent.push(`takeover ${ticket} ${text}`)
      const session: SessionRecord = {
        id: `s-${sessions.size + 1}`,
        project,
        title: "",
        permissionMode: "default",
        created: "t",
        updated: "t",
        takeoverTicket: ticket
      }
      sessions.set(session.id, session)
      return session
    },
    proposeCommitMessage: async () => "Finish it (#8)",
    endTakeOver: async (id) => {
      const { takeoverTicket: _, ...rest } = sessions.get(id) as SessionRecord
      sessions.set(id, rest)
      return rest
    },
    move: async (id, folder, replace) => {
      sent.push(`move ${id} ${folder} ${replace.join(",")}`)
      const session = { ...(sessions.get(id) as SessionRecord), project: folder }
      sessions.set(id, session)
      tell({ kind: "session", session })
      tell({ kind: "moved", session })
      return session
    },
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    }
  }
}

describe("the typed bridge", () => {
  it("carries the app version from main's handler to the renderer's call", async () => {
    const { bridge } = wire(createHandlers(deps()))

    expect(await bridge.appVersion()).toBe("1.4.0")
  })

  it("registers every channel on its own specwright: IPC name", () => {
    const { ipcNames } = wire(createHandlers(deps()))

    expect(ipcNames).toEqual([
      "specwright:appVersion",
      "specwright:recentProjects",
      "specwright:openProject",
      "specwright:openFolder",
      "specwright:projectInfo",
      "specwright:onboarding",
      "specwright:applyOnboarding",
      "specwright:initializeGit",
      "specwright:setGitIdentity",
      "specwright:gitPrerequisites",
      "specwright:createInitialCommit",
      "specwright:projectSettings",
      "specwright:saveProjectSettings",
      "specwright:overview",
      "specwright:refresh",
      "specwright:pausePolling",
      "specwright:resumePolling",
      "specwright:tabs",
      "specwright:saveTabs",
      "specwright:credentials",
      "specwright:saveClaudeCredential",
      "specwright:removeCredential",
      "specwright:githubDeviceCode",
      "specwright:githubDeviceOpen",
      "specwright:githubDeviceWait",
      "specwright:githubDeviceCancel",
      "specwright:githubGhAvailable",
      "specwright:githubImportGh",
      "specwright:githubClientId",
      "specwright:saveGithubClientId",
      "specwright:setupTokenStart",
      "specwright:terminalInput",
      "specwright:shells",
      "specwright:shellOpen",
      "specwright:shellInput",
      "specwright:shellResize",
      "specwright:shellClose",
      "specwright:shellOutput",
      "specwright:sandboxStatus",
      "specwright:startSandbox",
      "specwright:openSandboxDownload",
      "specwright:buildImage",
      "specwright:agents",
      "specwright:start",
      "specwright:chatSessions",
      "specwright:sessionHistory",
      "specwright:deleteSessions",
      "specwright:exportSession",
      "specwright:openSession",
      "specwright:takeSessionToOpen",
      "specwright:chatSession",
      "specwright:chatCreate",
      "specwright:chooseFolder",
      "specwright:chatStartMove",
      "specwright:chatPendingMove",
      "specwright:chatMoveClashes",
      "specwright:chatMove",
      "specwright:chatStartTakeOver",
      "specwright:chatProposeCommit",
      "specwright:chatEndTakeOver",
      "specwright:chatSend",
      "specwright:chatCommands",
      "specwright:projectCommands",
      "specwright:chipChoices",
      "specwright:chatInterrupt",
      "specwright:chatRename",
      "specwright:chatApprove",
      "specwright:chatSetMode",
      "specwright:chatModel",
      "specwright:chatSetDefaultModel",
      "specwright:chatSetModel",
      "specwright:chatArtifact",
      "specwright:chatAccept",
      "specwright:chatDiscard",
      "specwright:chatSaveFile",
      "specwright:chatAcceptProposal",
      "specwright:chatDiscardProposal",
      "specwright:problems",
      "specwright:projectFile",
      "specwright:knowledge",
      "specwright:knowledgeDocument",
      "specwright:rules",
      "specwright:ruleDocument",
      "specwright:skills",
      "specwright:skillDocument",
      "specwright:inclusion",
      "specwright:setInclusion",
      "specwright:rolesMap",
      "specwright:regenerateRolesMap",
      "specwright:addRolesImport",
      "specwright:skillInclusion",
      "specwright:setSkillInclusion",
      "specwright:saveDocument",
      "specwright:createDocument",
      "specwright:deleteDocument",
      "specwright:customizePrompt",
      "specwright:compareWithDefault",
      "specwright:revertPrompt",
      "specwright:item",
      "specwright:saveItem",
      "specwright:markReady",
      "specwright:buildPlan",
      "specwright:runs",
      "specwright:runHistory",
      "specwright:liveRuns",
      "specwright:stopRun",
      "specwright:stopWorker",
      "specwright:instruct",
      "specwright:takeOver",
      "specwright:handBack",
      "specwright:discardTakeOver",
      "specwright:retry",
      "specwright:chooseSavePath",
      "specwright:exportRun",
      "specwright:openPullRequest",
      "specwright:takeBuildToOpen"
    ])
  })

  it("asks that project's engine for a lane's plan, runs and a run's history, and main for its live runs (#52)", async () => {
    const asked: unknown[] = []
    const at = "2026-12-13T10:00:00.000Z"
    const history: RunHistory = {
      events: [{ kind: "run.start", run: "r1", lane: "spec-7-x", at, spec: 7, seq: 1 }],
      blocks: [{ kind: "text", run: "r1", at, seq: 2, ticket: 8, role: "implementer", step: "implement", text: "hi" }]
    }
    const summary: RunSummary = { run: "r1", start: at, merged: [], failed: [] }
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              history: async (spec, run) => {
                asked.push(["history", project, spec, run])
                return history
              },
              runs: async (spec) => {
                asked.push(["runs", project, spec])
                return [summary]
              }
            })
          },
          liveRuns: () => [
            { project: "/repos/app", run: "r1", lane: "spec-7-x", spec: 7, since: at, notify: true },
            { project: "/repos/other", run: "r9", lane: "spec-1-y", spec: 1, since: at, notify: true }
          ]
        })
      )
    )

    expect(await bridge.runHistory({ project: "/repos/app", spec: 7, run: "r1" })).toEqual(history)
    expect(await bridge.runs({ project: "/repos/app", spec: 7 })).toEqual([summary])
    expect((await bridge.buildPlan({ project: "/repos/app", spec: 7 })).slots.free).toBe(2)
    expect((await bridge.liveRuns("/repos/app")).map((r) => r.run)).toEqual(["r1"])
    expect(asked).toEqual([
      ["history", "/repos/app", 7, "r1"],
      ["runs", "/repos/app", 7]
    ])
  })

  it("stops a run or a worker and sends an instruction through that project's engine (#55)", async () => {
    const asked: unknown[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              stopRun: async (run) => {
                asked.push(["stopRun", project, run])
              },
              stopWorker: async (run, ticket) => {
                asked.push(["stopWorker", project, run, ticket])
              },
              instruct: async (run, ticket, text) => {
                asked.push(["instruct", project, run, ticket, text])
              }
            })
          }
        })
      )
    )
    await bridge.stopRun({ project: "/repos/app", run: "r1" })
    await bridge.stopWorker({ project: "/repos/app", run: "r1", ticket: 8 })
    await bridge.instruct({ project: "/repos/app", run: "r1", ticket: 8, text: "Use the fake clock" })
    expect(asked).toEqual([
      ["stopRun", "/repos/app", "r1"],
      ["stopWorker", "/repos/app", "r1", 8],
      ["instruct", "/repos/app", "r1", 8, "Use the fake clock"]
    ])
  })

  it("takes a ticket over, hands it back or discards it, and retries it through that project's engine and the chat (#64)", async () => {
    const asked: unknown[] = []
    const chat = stubChat()
    const { bridge } = wire(
      createHandlers(
        deps({
          chat,
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              takeOver: async (spec, run, ticket) => {
                asked.push(["takeOver", project, spec, run, ticket])
                return { ticket, branch: `issue-${ticket}`, worktree: "/w", context: "ctx" }
              },
              handBack: async (ticket, message) => {
                asked.push(["handBack", project, ticket, message])
              },
              discardTakeOver: async (ticket) => {
                asked.push(["discardTakeOver", project, ticket])
              },
              retry: async (ticket) => {
                asked.push(["retry", project, ticket])
              }
            })
          }
        })
      )
    )
    expect(await bridge.takeOver({ project: "/repos/app", spec: 50, run: "r1", ticket: 8 })).toMatchObject({ context: "ctx" })
    const session = await bridge.chatStartTakeOver({ project: "/repos/app", ticket: 8, label: "#8", context: "ctx", text: "Go on" })
    expect(session.takeoverTicket).toBe(8)
    expect(await bridge.chatProposeCommit(session.id)).toBe("Finish it (#8)")
    await bridge.handBack({ project: "/repos/app", ticket: 8, message: "Finish it (#8)" })
    await bridge.discardTakeOver({ project: "/repos/app", ticket: 8 })
    expect((await bridge.chatEndTakeOver(session.id)).takeoverTicket).toBeUndefined()
    await bridge.retry({ project: "/repos/app", ticket: 8 })
    expect(chat.sent).toEqual(["takeover 8 Go on"])
    expect(asked).toEqual([
      ["takeOver", "/repos/app", 50, "r1", 8],
      ["handBack", "/repos/app", 8, "Finish it (#8)"],
      ["discardTakeOver", "/repos/app", 8],
      ["retry", "/repos/app", 8]
    ])
  })

  it("asks main's save dialog for a path and exports the run there through that project's engine (#53)", async () => {
    const asked: unknown[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          windows: {
            open: async () => {},
            openFolder: async () => {},
            chooseFolder: async () => null,
            chooseSavePath: async (name) => {
              asked.push(["chooseSavePath", name])
              return "/tmp/run.log"
            }
          },
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              exportRun: async (spec, run, path) => {
                asked.push(["exportRun", project, spec, run, path])
              }
            })
          }
        })
      )
    )
    const path = await bridge.chooseSavePath({ name: "r1.log" })
    expect(path).toBe("/tmp/run.log")
    await bridge.exportRun({ project: "/repos/app", spec: 7, run: "r1", path: "/tmp/run.log" })
    expect(asked).toEqual([
      ["chooseSavePath", "r1.log"],
      ["exportRun", "/repos/app", 7, "r1", "/tmp/run.log"]
    ])
  })

  it("opens a GitHub pull request's page in the browser, and nothing else (#55)", async () => {
    const opened: string[] = []
    const { bridge } = wire(createHandlers(deps({ browser: { open: async (url) => void opened.push(url) } })))
    await bridge.openPullRequest("https://github.com/acme/shop/pull/4")
    await expect(bridge.openPullRequest("file:///etc/passwd")).rejects.toThrow(/not a GitHub pull request/)
    await expect(bridge.openPullRequest("https://github.com.evil.io/acme/shop/pull/4")).rejects.toThrow(/not a GitHub pull request/)
    expect(opened).toEqual(["https://github.com/acme/shop/pull/4"])
  })

  it("holds a session's move while the folder's window opens, then moves it and tells both kinds of window (#63)", async () => {
    const chat = stubChat()
    const opened: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          chat,
          windows: {
            open: async (path) => void opened.push(path),
            openFolder: async () => {},
            chooseFolder: async () => "/repos/idea",
            chooseSavePath: async () => null
          }
        })
      )
    )
    const forwarded: [string | null, ChatUpdate["kind"]][] = []
    forwardChatUpdates(chat, (project, update) => forwarded.push([project, update.kind]))
    const session = await bridge.chatCreate({ project: null })
    forwarded.length = 0

    const folder = await bridge.chooseFolder()
    expect(folder).toBe("/repos/idea")
    await bridge.chatStartMove({ session: session.id, folder: "/repos/idea" })
    expect(opened).toEqual(["/repos/idea"])
    expect(await bridge.chatPendingMove("/repos/idea")).toBe(session.id)
    expect(await bridge.chatPendingMove("/repos/other")).toBeNull()
    expect(await bridge.chatMoveClashes({ session: session.id, folder: "/repos/idea" })).toEqual(["README.md"])
    expect(await bridge.chatMove({ session: session.id, folder: "/repos/idea", replace: ["README.md"] })).toMatchObject({
      project: "/repos/idea"
    })
    expect(chat.sent).toEqual([`move ${session.id} /repos/idea README.md`])
    expect(forwarded).toEqual([
      ["/repos/idea", "session"],
      [null, "moved"],
      ["/repos/idea", "moved"]
    ])
    expect((await bridge.chatSessions(null)).map((s) => s.session.id)).toEqual([])
  })

  it("creates a session, sends to it and reads it back, and forwards its updates to its project's window (#57)", async () => {
    const chat = stubChat()
    const { bridge } = wire(createHandlers(deps({ chat })))
    const forwarded: [string | null, ChatUpdate["kind"]][] = []
    forwardChatUpdates(chat, (project, update) => forwarded.push([project, update.kind]))

    const session = await bridge.chatCreate({ project: "/repos/app" })
    await bridge.chatSend({ session: session.id, text: "Hello" })
    const view = await bridge.chatSession(session.id)

    expect(view.events.map((e) => e.block)).toEqual([{ kind: "user", text: "Hello" }])
    expect(view.status).toEqual({ working: false, queued: [] })
    expect((await bridge.chatSessions("/repos/app")).map((s) => s.session.id)).toEqual([session.id])
    expect(await bridge.chatRename({ session: session.id, title: "Greeting" })).toMatchObject({ title: "Greeting" })
    expect(forwarded).toEqual([
      ["/repos/app", "session"],
      ["/repos/app", "event"]
    ])
    await expect(bridge.chatSession("missing")).rejects.toMatchObject({ message: "No session missing" })
  })

  it("sends a message's chips to the chat, lists its commands and asks the project's engine what can be attached (#60)", async () => {
    const chat = stubChat()
    const { bridge } = wire(
      createHandlers(
        deps({
          chat,
          engines: {
            reload: () => {},
            get: () => ({ ...fakeEngine(), chipChoices: async () => ({ specs: [], adrs: ["docs/adr/0001.md"] }) })
          }
        })
      )
    )
    const session = await bridge.chatCreate({ project: "/repos/app" })

    await bridge.chatSend({ session: session.id, text: "Read this", chips: [{ kind: "glossary" }] })

    expect(chat.sent).toEqual(['[{"kind":"glossary"}] Read this'])
    expect(await bridge.chatCommands(session.id)).toEqual([{ name: "to-spec", description: "Write a spec", source: "user" }])
    expect(await bridge.chipChoices("/repos/app")).toEqual({ specs: [], adrs: ["docs/adr/0001.md"] })
  })

  it("lists a project's commands without a session and marks a ticket ready-for-agent through that project's engine (#84)", async () => {
    const asked: unknown[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          chat: stubChat(),
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              markReady: async (ticket) => {
                asked.push([project, ticket])
              }
            })
          }
        })
      )
    )
    expect((await bridge.projectCommands("/repos/app")).map((c) => c.name)).toEqual(["to-spec"])
    expect((await bridge.projectCommands(null)).map((c) => c.name)).toEqual(["scratch"])
    await bridge.markReady({ project: "/repos/app", ticket: 8 })
    expect(asked).toEqual([["/repos/app", 8]])
  })

  it("deletes sessions and exports one through the chat (#83)", async () => {
    const chat = stubChat()
    const { bridge } = wire(createHandlers(deps({ chat })))
    const session = await bridge.chatCreate({ project: "/repos/app" })

    await bridge.exportSession({ session: session.id, path: "/tmp/s.md" })
    expect(await bridge.deleteSessions([session.id])).toEqual({ deleted: [session.id], refused: [] })

    expect(chat.sent).toEqual([`export ${session.id} /tmp/s.md`, `remove ${session.id}`])
  })

  it("asks the project's engine for its problems and for a problem's file (#67)", async () => {
    const asked: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            reload: () => {},
            get: (project) => ({
              ...fakeEngine(),
              problems: async () => {
                asked.push(project)
                return [{ source: "placeholder", level: "warning", name: "STYLE", target: { kind: "file", path: ".specwright/rules.md" } }]
              },
              projectFile: async (path: string) => ({ path, content: `${project}:${path}` })
            })
          }
        })
      )
    )

    expect(await bridge.problems("/repos/app")).toEqual([
      { source: "placeholder", level: "warning", name: "STYLE", target: { kind: "file", path: ".specwright/rules.md" } }
    ])
    expect(asked).toEqual(["/repos/app"])
    expect(await bridge.projectFile({ project: "/repos/app", path: ".specwright/rules.md" })).toEqual({
      path: ".specwright/rules.md",
      content: "/repos/app:.specwright/rules.md"
    })
  })

  it("reads and sets the Welcome window's Library for no project, never a project's engine (#80)", async () => {
    const set: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            reload: () => {},
            get: () => {
              throw new Error("no project engine for the Welcome window")
            }
          },
          noProjectLibrary: {
            ...fakeEngine(),
            skills: async () => [{ scope: "global", kind: "skill", name: "tdd", path: ".claude/skills/tdd/SKILL.md", readOnly: false }],
            setSkillInclusion: async (_scope, path) => {
              set.push(path)
            }
          }
        })
      )
    )

    expect((await bridge.skills(null)).map((s) => s.name)).toEqual(["tdd"])
    await bridge.setSkillInclusion({
      project: null,
      scope: "global",
      path: ".claude/skills/tdd/SKILL.md",
      inclusion: { include: "never", roles: [] }
    })
    expect(set).toEqual([".claude/skills/tdd/SKILL.md"])
  })

  it("answers a session's approval card and changes its permission mode through the chat (#58)", async () => {
    const chat = stubChat()
    const { bridge } = wire(createHandlers(deps({ chat })))
    const session = await bridge.chatCreate({ project: "/repos/app" })

    await bridge.chatApprove({ session: session.id, id: "t1", answer: "session" })

    expect(chat.sent).toEqual([`${session.id} t1 session`])
    expect(await bridge.chatSetMode({ session: session.id, mode: "plan" })).toMatchObject({ permissionMode: "plan" })
  })

  it("reads and chooses the model for new sessions, and changes a session's own model, through the chat (#59)", async () => {
    const chat = stubChat()
    const { bridge } = wire(createHandlers(deps({ chat })))
    const session = await bridge.chatCreate({ project: "/repos/app" })

    expect(await bridge.chatModel()).toBe("claude-opus-5-5")
    expect(await bridge.chatSetDefaultModel("claude-haiku-5-5")).toBe("claude-haiku-5-5")
    expect(await bridge.chatModel()).toBe("claude-haiku-5-5")
    expect(await bridge.chatSetModel({ session: session.id, model: "claude-sonnet-5-5" })).toMatchObject({ model: "claude-sonnet-5-5" })
  })

  it("publishes or discards a proposal card through the chat, giving back what publishing made (#62)", async () => {
    const chat = stubChat()
    const { bridge } = wire(createHandlers(deps({ chat })))
    expect(await bridge.chatAcceptProposal({ session: "s-1", id: "p1", hash: "h2" })).toEqual({ ok: true, numbers: [7, 8] })
    await bridge.chatDiscardProposal({ session: "s-1", id: "p2" })
    expect(chat.sent).toEqual(["accept s-1 p1 h2", "discard s-1 p2"])
  })

  it("reads and saves a project's tabs in app state, under that project (#47)", async () => {
    const saved = new Map<string, ProjectTabs>()
    const { bridge } = wire(
      createHandlers(
        deps({
          appState: {
            recentProjects: () => [],
            tabs: (project) => saved.get(project) ?? { tabs: [] },
            saveTabs: (project, tabs) => {
              saved.set(project, tabs)
            }
          }
        })
      )
    )

    const tabs: ProjectTabs = { tabs: [{ kind: "spec", ref: "35" }], active: { kind: "spec", ref: "35" } }
    await bridge.saveTabs({ project: "/repos/app", tabs })

    expect(await bridge.tabs("/repos/app")).toEqual(tabs)
    expect(await bridge.tabs("/repos/other")).toEqual({ tabs: [] })
  })

  it("hands openProject's folder to the project windows", async () => {
    const opened: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          windows: {
            open: async (path) => {
              opened.push(path)
            },
            openFolder: async () => {},
            chooseFolder: async () => null,
            chooseSavePath: async () => null
          }
        })
      )
    )

    await bridge.openProject("/repos/app")

    expect(opened).toEqual(["/repos/app"])
  })

  it("restarts the project's engine after a saved settings change, not after a refused one", async () => {
    const reloaded: string[] = []
    let result: SettingsResult = { ok: true, view: SETTINGS }
    const { bridge } = wire(
      createHandlers(
        deps({
          setup: { ...deps().setup, saveSettings: async () => result },
          engines: { get: () => fakeEngine(), reload: (path) => reloaded.push(path) }
        })
      )
    )

    await bridge.saveProjectSettings({ project: "/repos/app", change: { maxParallel: 2 } })
    result = { ok: false, refusal: "parallelLimit" }
    expect(await bridge.saveProjectSettings({ project: "/repos/app", change: { maxParallel: 0 } })).toEqual(result)

    expect(reloaded).toEqual(["/repos/app"])
  })

  it("asks the project's own engine for its overview and passes it the poll controls (#38)", async () => {
    const calls: string[] = []
    const asked: string[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            get: (path) => {
              asked.push(path)
              return fakeEngine(calls)
            },
            reload: () => {}
          }
        })
      )
    )

    expect(await bridge.overview("/repos/app")).toEqual(OVERVIEW)
    await bridge.refresh("/repos/app")
    await bridge.pausePolling("/repos/app")
    await bridge.resumePolling("/repos/app")

    expect(asked).toEqual(["/repos/app", "/repos/app", "/repos/app", "/repos/app"])
    expect(calls).toEqual(["refresh", "pause", "resume"])
  })

  it("decrypts the credentials only when a run starts, hands them to that project's engine and returns only the run (#41)", async () => {
    let stored = "sk-ant-oat01-first1111"
    let reads = 0
    const handed: unknown[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          credentials: {
            list: () => [{ kind: "claude", label: "oauthToken", lastFour: stored.slice(-4) }],
            saveClaude: async (secret) => {
              stored = secret
              return { ok: true, summary: { kind: "claude", label: "oauthToken", lastFour: secret.slice(-4) } }
            },
            remove: () => {},
            read: async () => {
              reads++
              return { claude: stored }
            }
          },
          engines: {
            reload: () => {},
            get: () => ({
              ...fakeEngine(),
              start: async (spec, options) => {
                handed.push({ spec, ...options })
                return { ok: true, run: "spec-7-run-1" }
              }
            })
          }
        })
      )
    )

    expect(await bridge.credentials()).toEqual([{ kind: "claude", label: "oauthToken", lastFour: "1111" }])
    await bridge.saveClaudeCredential("sk-ant-oat01-second2222")
    expect(reads).toBe(0)

    expect(await bridge.start({ project: "/repos/app", spec: 7 })).toEqual({ ok: true, run: "spec-7-run-1" })
    expect(reads).toBe(1)
    expect(handed).toEqual([{ spec: 7, credentials: { claude: "sk-ant-oat01-second2222" } }])

    // The dialog's "Notify me" choice goes with the run (#54).
    await bridge.start({ project: "/repos/app", spec: 7, notify: false })
    expect(handed[1]).toEqual({ spec: 7, credentials: { claude: "sk-ant-oat01-second2222" }, notify: false })
  })

  it("hands the terminal's start, keys and size to that project's terminal, and says whether claude is installed (#43)", async () => {
    const calls: unknown[] = []
    const { bridge } = wire(
      createHandlers(
        deps({
          setupToken: {
            start: (project, size) => calls.push(["start", project, size]),
            input: (project, data) => calls.push(["input", project, data])
          },
          agents: async () => ({ claude: false })
        })
      )
    )
    await bridge.setupTokenStart({ project: "/repos/app", size: { cols: 80, rows: 20 } })
    await bridge.terminalInput({ project: "/repos/app", data: "abc\r" })

    expect(calls).toEqual([
      ["start", "/repos/app", { cols: 80, rows: 20 }],
      ["input", "/repos/app", "abc\r"]
    ])
    expect(await bridge.agents()).toEqual({ claude: false })
  })

  it("tells every engine and window when a GitHub account is connected or removed, not when an attempt is refused (#42)", async () => {
    let changed = 0
    const summary = { kind: "github", label: "octocat", lastFour: "ABCD", avatar: "https://avatars.example/octocat" } as const
    let approve = false
    const { bridge } = wire(
      createHandlers(
        deps({
          github: {
            ...deps().github,
            awaitApproval: async () => (approve ? { ok: true, summary } : { ok: false, refusal: { kind: "denied" } })
          },
          githubChanged: () => changed++
        })
      )
    )

    expect(await bridge.githubDeviceWait()).toEqual({ ok: false, refusal: { kind: "denied" } })
    expect(changed).toBe(0)
    approve = true
    expect(await bridge.githubDeviceWait()).toEqual({ ok: true, summary })
    expect(changed).toBe(1)
    await bridge.removeCredential("claude")
    await bridge.removeCredential("github")
    expect(changed).toBe(2)
  })

  it("rejects the renderer's call with the reason main's handler failed with, unwrapped", async () => {
    const failing = Object.assign(new Error("Cannot read /repos/app/.specwright/project.yaml: ENOENT"), { _tag: "ConfigError" })
    const { bridge } = wire(
      createHandlers(
        deps({
          engines: {
            reload: () => {},
            get: () => ({
              ...fakeEngine(),
              overview: async () => {
                throw failing
              }
            })
          }
        })
      )
    )

    const error = await bridge.overview("/repos/app").catch((e: unknown) => e)

    expect(error).toMatchObject({ message: "Cannot read /repos/app/.specwright/project.yaml: ENOENT", tag: "ConfigError" })
  })

  it("delivers an event main sends to each listener until it unsubscribes", () => {
    const { bridge, send } = wire(createHandlers(deps()))
    const got: OverviewUpdate[] = []
    const off = bridge.on("overviewUpdated", (u) => got.push(u))

    sendEvent(send, "overviewUpdated", { ok: true, overview: OVERVIEW })
    off()
    sendEvent(send, "overviewUpdated", { ok: false, reason: "gone" })

    expect(got).toEqual([{ ok: true, overview: OVERVIEW }])
    expect(eventChannel("overviewUpdated")).toBe("specwright:event:overviewUpdated")
  })

  it("rejects a mismatched payload or result at typecheck", () => {
    const { bridge } = wire(createHandlers(deps()))
    // @ts-expect-error appVersion takes no payload
    void bridge.appVersion("x")
    // @ts-expect-error a handler must return the channel's result type
    const wrong: BridgeHandlers = { appVersion: () => 42 }
    // @ts-expect-error every channel needs a handler
    const missing: BridgeHandlers = {}
    expect([wrong, missing]).toHaveLength(2)
  })
})
