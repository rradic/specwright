import { describe, expect, it } from "vitest"
import type { OverviewUpdate, ProjectOverview } from "../shared/bridge"
import { createProjectEngines, type EngineProcess } from "./engines"

const overview = (base: string): ProjectOverview => ({ source: "local", base, specs: [] })

/** Spawns stand-in engine processes, recording which projects got one and which were stopped. */
function fakeSpawn() {
  const spawned: string[] = []
  const stopped: string[] = []
  const listeners = new Map<string, (u: OverviewUpdate) => void>()
  const spawn = (path: string): EngineProcess => {
    spawned.push(path)
    return {
      engine: {
        overview: async () => overview(path),
        refresh: async () => {},
        pause: async () => {},
        resume: async () => {},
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
  return { spawn, spawned, stopped, listeners }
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
})
