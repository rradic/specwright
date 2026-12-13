import type { LiveRun, OutputBlock, RunEvent } from "@specwright/core"
import { describe, expect, it } from "vitest"
import type { OverviewUpdate, ProjectOverview } from "../shared/bridge"
import { createProjectEngines, type EngineProcess } from "./engines"
import type { ProjectEngine } from "./handlers"

const overview = (base: string): ProjectOverview => ({ source: "local", base, specs: [] })

/** Spawns stand-in engine processes, recording which projects got one and which were stopped. */
function fakeSpawn() {
  const spawned: string[] = []
  const stopped: string[] = []
  const listeners = new Map<string, (u: OverviewUpdate) => void>()
  const exits = new Map<string, (code: number) => void>()
  const events = new Map<string, (e: RunEvent) => void>()
  const outputs = new Map<string, (b: OutputBlock) => void>()
  const libraryChanges = new Map<string, () => void>()
  const stoppedRuns: string[] = []
  const spawn = (path: string, onExit: (code: number) => void): EngineProcess => {
    spawned.push(path)
    exits.set(path, onExit)
    return {
      engine: {
        overview: async () => {
          if (path === "/revoked") throw Object.assign(new Error("GitHub refused the token (401)."), { _tag: "Unauthorized" })
          return overview(path)
        },
        refresh: async () => {},
        pause: async () => {},
        resume: async () => {},
        start: async () => ({ ok: true, run: "run-1" }),
        chipChoices: async () => ({ specs: [], adrs: [] }),
        attachments: async () => [],
        item: async () => ({ number: 1, title: "", body: "", hash: "" }),
        problems: async () => [],
        projectFile: async (path) => ({ path, content: "" }),
        knowledge: async () => ({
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
        inclusion: async () => ({ items: [], estimate: {} as Awaited<ReturnType<ProjectEngine["inclusion"]>>["estimate"] }),
        setInclusion: async () => {},
        rolesMap: async () => ({ drifted: false, imported: false }),
        regenerateRolesMap: async () => {},
        addRolesImport: async () => {},
        includedItems: async () => [],
        skillInclusion: async () => [],
        setSkillInclusion: async () => {},
        skillAllowlist: async () => [],
        saveDocument: async () => ({ ok: true, hash: "" }),
        createDocument: async (scope) => ({ tab: "knowledge", scope, path: "docs/x.md" }),
        deleteDocument: async () => {},
        customizePrompt: async () => ({ tab: "rules", scope: "project", path: ".specwright/prompts/reviewer.md" }),
        compareWithDefault: async () => ({ default: "", customized: "" }),
        revertPrompt: async () => {},
        saveItem: async () => ({ ok: true, hash: "" }),
        trackerTool: async () => ({ text: "", isError: false }),
        publishProposal: async () => ({ ok: true, numbers: [] }),
        subscribeOverview: (l) => {
          listeners.set(path, l)
          return () => listeners.delete(path)
        },
        subscribe: (l) => {
          events.set(path, l)
          return () => events.delete(path)
        },
        subscribeOutput: (l) => {
          outputs.set(path, l)
          return () => outputs.delete(path)
        },
        subscribeLibrary: (l) => {
          libraryChanges.set(path, l)
          return () => libraryChanges.delete(path)
        },
        plan: async () => ({ goes: [], waits: [], slots: { free: 0, empty: [] } }),
        history: async () => ({ events: [], blocks: [] }),
        runs: async () => [],
        exportRun: async () => {},
        stopRun: async (run) => {
          stoppedRuns.push(`${path} ${run}`)
        },
        stopWorker: async () => {},
        instruct: async () => {},
        retry: async () => {},
        markReady: async () => {},
        takeOver: async () => {
          throw new Error("no take-over in this test")
        },
        handBack: async () => {},
        discardTakeOver: async () => {}
      },
      stop: () => {
        stopped.push(path)
      }
    }
  }
  return { spawn, spawned, stopped, listeners, exits, events, outputs, libraryChanges, stoppedRuns }
}

describe("project engines (#38)", () => {
  it("forwards each engine's run events and output blocks with its project (#52)", () => {
    const fake = fakeSpawn()
    const got: string[] = []
    const engines = createProjectEngines(fake.spawn, {
      onRunEvent: (project, event) => got.push(`${project} ${event.kind}`),
      onOutput: (project, block) => got.push(`${project} ${block.kind} ${block.seq}`)
    })
    engines.start("/a", () => {})
    const at = "2026-12-13T10:00:00.000Z"
    fake.events.get("/a")?.({ kind: "run.start", run: "r", lane: "spec-1-x", at, spec: 1, seq: 1 })
    fake.outputs.get("/a")?.({ kind: "text", run: "r", at, seq: 2, ticket: 3, role: "implementer", step: "implement", text: "hi" })
    expect(got).toEqual(["/a run.start", "/a text 2"])
  })

  it("forwards a Library change outside the app with its project (#73)", () => {
    const fake = fakeSpawn()
    const got: string[] = []
    const engines = createProjectEngines(fake.spawn, { onLibraryChange: (project) => got.push(project) })
    engines.start("/a", () => {})
    engines.start("/b", () => {})
    fake.libraryChanges.get("/b")?.()
    expect(got).toEqual(["/b"])
  })

  it("forwards each run event with its run as it was live before it, so a run's end still knows its Notify choice (#56)", () => {
    const fake = fakeSpawn()
    const got: (string | undefined)[] = []
    const engines = createProjectEngines(fake.spawn, {
      onRunEvent: (_project, event, run) => got.push(run && `${event.kind} spec ${run.spec} notify ${run.notify}`)
    })
    engines.start("/a", () => {})
    const at = "2026-12-13T10:00:00.000Z"
    fake.events.get("/a")?.({ kind: "run.start", run: "r", lane: "spec-1-x", at, spec: 1, notify: false })
    fake.events.get("/a")?.({ kind: "run.finish", run: "r", lane: "spec-1-x", at, reason: "done" })
    expect(got).toEqual([undefined, "run.finish spec 1 notify false"])
    expect(engines.live()).toEqual([])
  })

  it("gives each project its own engine process, forwarding its updates, until it is stopped", async () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    const got: OverviewUpdate[] = []

    engines.start("/a", (u) => got.push(u))
    engines.start("/b", () => {})
    engines.start("/a", () => {})
    fake.listeners.get("/a")?.({ ok: false, reason: "gone" })
    expect(fake.spawned).toEqual(["/a", "/b"])
    expect(await engines.get("/b").overview()).toEqual(overview("/b"))
    expect(got).toEqual([{ ok: false, reason: "gone" }])

    engines.stop("/a")
    expect(fake.stopped).toEqual(["/a"])
    expect(() => engines.get("/a")).toThrow("/a")
  })

  it("reports an engine process that exited to its window, and answers later calls with why", async () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    const got: OverviewUpdate[] = []
    engines.start("/a", (u) => got.push(u))

    fake.exits.get("/a")?.(1)

    expect(got).toEqual([{ ok: false, kind: "engineExited", code: 1 }])
    await expect(engines.get("/a").overview()).rejects.toMatchObject({ _tag: "engineExited", message: "1" })
  })

  it("reload replaces a project's engine with a fresh process that reports to the same window", async () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    const got: OverviewUpdate[] = []

    engines.start("/a", (u) => got.push(u))
    engines.reload("/a")
    engines.reload("/unopened")
    fake.listeners.get("/a")?.({ ok: false, reason: "gone" })

    expect(fake.spawned).toEqual(["/a", "/a"])
    expect(fake.stopped).toEqual(["/a"])
    expect(got).toEqual([{ ok: false, reason: "gone" }])
  })

  it("reports GitHub's 401, from an update or a call, so main marks the account, and passes it on (#42)", async () => {
    const fake = fakeSpawn()
    let unauthorized = 0
    const engines = createProjectEngines(fake.spawn, { onUnauthorized: () => unauthorized++ })
    const got: OverviewUpdate[] = []
    engines.start("/a", (u) => got.push(u))
    engines.start("/revoked", () => {})

    const refused: OverviewUpdate = { ok: false, reason: "GitHub refused the token (401).", tag: "Unauthorized" }
    fake.listeners.get("/a")?.(refused)
    fake.listeners.get("/a")?.({ ok: false, reason: "offline" })
    expect(got).toEqual([refused, { ok: false, reason: "offline" }])
    expect(unauthorized).toBe(1)

    await expect(engines.get("/revoked").overview()).rejects.toMatchObject({ _tag: "Unauthorized" })
    await expect(engines.get("/a").overview()).resolves.toEqual(overview("/a"))
    expect(unauthorized).toBe(2)
  })

  it("reloadAll gives every open project a fresh engine, so a newly connected account reaches its tracker (#42)", () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    engines.start("/a", () => {})
    engines.start("/b", () => {})

    engines.reloadAll()

    expect(fake.spawned).toEqual(["/a", "/b", "/a", "/b"])
    expect(fake.stopped).toEqual(["/a", "/b"])
  })
})

const at = "2026-12-13T10:00:00.000Z"
const runStart = (run: string, spec: number): RunEvent => ({ kind: "run.start", run, lane: `spec-${spec}-x`, at, spec })
const runFinish = (run: string, spec: number): RunEvent => ({ kind: "run.finish", run, lane: `spec-${spec}-x`, at, reason: "done" })

describe("project engines with a live run (#48)", () => {
  it("report the live runs of every project as their events come, and a dead process ends its runs", () => {
    const fake = fakeSpawn()
    const reported: (readonly LiveRun[])[] = []
    const engines = createProjectEngines(fake.spawn, { onRuns: (live) => reported.push(live) })
    engines.start("/a", () => {})
    engines.start("/b", () => {})

    fake.events.get("/a")?.(runStart("run-1", 3))
    fake.events.get("/b")?.(runStart("run-2", 5))
    fake.events.get("/b")?.(runFinish("run-2", 5))
    fake.exits.get("/a")?.(1)

    expect(reported.map((live) => live.map((r) => `${r.project} ${r.run}`))).toEqual([
      ["/a run-1"],
      ["/a run-1", "/b run-2"],
      ["/a run-1"],
      []
    ])
    expect(engines.live()).toEqual([])
  })

  it("end a run whose engine is replaced by a reload, since the old process takes it down", () => {
    const fake = fakeSpawn()
    const reported: (readonly LiveRun[])[] = []
    const engines = createProjectEngines(fake.spawn, { onRuns: (live) => reported.push(live) })
    engines.start("/a", () => {})
    fake.events.get("/a")?.(runStart("run-1", 3))

    engines.reload("/a")

    expect(engines.live()).toEqual([])
    expect(reported.at(-1)).toEqual([])
  })

  it("keep a closed project's engine while its run is live, and stop it once the run ends", () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    const got: OverviewUpdate[] = []
    engines.start("/a", (u) => got.push(u))
    fake.events.get("/a")?.(runStart("run-1", 3))

    engines.stop("/a")
    fake.listeners.get("/a")?.({ ok: false, reason: "nobody sees this" })
    expect(fake.stopped).toEqual([])
    expect(engines.live().map((r) => r.run)).toEqual(["run-1"])

    fake.events.get("/a")?.(runFinish("run-1", 3))
    expect(fake.stopped).toEqual(["/a"])
    expect(got).toEqual([])
  })

  it("give a project reopened during its run the engine that plays it, reporting to the new window", () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    engines.start("/a", () => {})
    fake.events.get("/a")?.(runStart("run-1", 3))
    engines.stop("/a")

    const got: OverviewUpdate[] = []
    engines.start("/a", (u) => got.push(u))
    fake.listeners.get("/a")?.({ ok: false, reason: "gone" })
    fake.events.get("/a")?.(runFinish("run-1", 3))

    expect(fake.spawned).toEqual(["/a"])
    expect(fake.stopped).toEqual([])
    expect(got).toEqual([{ ok: false, reason: "gone" }])
  })

  it("stopRuns stops each live run and settles once none is live", async () => {
    const fake = fakeSpawn()
    const engines = createProjectEngines(fake.spawn)
    engines.start("/a", () => {})
    engines.start("/b", () => {})
    fake.events.get("/a")?.(runStart("run-1", 3))
    fake.events.get("/b")?.(runStart("run-2", 5))
    engines.stop("/b")

    let settled = false
    const stopping = engines.stopRuns().then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(fake.stoppedRuns).toEqual(["/a run-1", "/b run-2"])
    fake.events.get("/a")?.(runFinish("run-1", 3))
    await Promise.resolve()
    expect(settled).toBe(false)

    fake.exits.get("/b")?.(0)
    await stopping
    expect(settled).toBe(true)
  })
})
