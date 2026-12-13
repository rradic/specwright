import { describe, expect, it } from "vitest"
import type { OverviewUpdate, ProjectOverview } from "../shared/bridge"
import { createProjectEngines, type EngineProcess } from "./engines"

const overview = (base: string): ProjectOverview => ({ source: "local", base, specs: [] })

/** Spawns stand-in engine processes, recording which projects got one and which were stopped. */
function fakeSpawn() {
  const spawned: string[] = []
  const stopped: string[] = []
  const listeners = new Map<string, (u: OverviewUpdate) => void>()
  const exits = new Map<string, (code: number) => void>()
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
        subscribeOverview: (l) => {
          listeners.set(path, l)
          return () => listeners.delete(path)
        }
      },
      stop: () => {
        stopped.push(path)
      }
    }
  }
  return { spawn, spawned, stopped, listeners, exits }
}

describe("project engines (#38)", () => {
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
