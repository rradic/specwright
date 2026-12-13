import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { describeProject, openAppState } from "./app-state.js"

let dir: string
const dbFile = () => join(dir, "nested", "app.db")

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-app-state-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("appState", () => {
  it("migrates an empty database to the latest schema version", () => {
    const state = openAppState(dbFile())
    expect(state.schemaVersion()).toBe(1)
    expect(state.recentProjects()).toEqual([])
    expect(state.windowsOpenAtQuit()).toEqual([])
    state.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version ORDER BY version").all()
    raw.close()
    expect(versions).toEqual([{ version: 1 }])
  })

  it("reopens an existing database without migrating again or losing rows", () => {
    const first = openAppState(dbFile())
    first.recordOpened({ path: "/repos/app", name: "app", source: "github" }, new Date("2026-12-01T10:00:00Z"))
    first.close()

    const second = openAppState(dbFile())
    expect(second.schemaVersion()).toBe(1)
    expect(second.recentProjects().map((p) => p.path)).toEqual(["/repos/app"])
    second.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version").all()
    raw.close()
    expect(versions).toHaveLength(1)
  })

  it("lists recent projects by last opened, newest first, one row per path", () => {
    const state = openAppState(dbFile())
    state.recordOpened({ path: "/repos/a", name: "a", source: "local" }, new Date("2026-12-01T10:00:00Z"))
    state.recordOpened({ path: "/repos/b", name: "b", source: "github" }, new Date("2026-12-02T10:00:00Z"))
    state.recordOpened({ path: "/repos/c", name: "c", source: "unset" }, new Date("2026-12-03T10:00:00Z"))
    state.recordOpened({ path: "/repos/a", name: "a", source: "github" }, new Date("2026-12-04T10:00:00Z"))

    expect(state.recentProjects()).toEqual([
      { path: "/repos/a", name: "a", source: "github", lastOpened: "2026-12-04T10:00:00.000Z" },
      { path: "/repos/c", name: "c", source: "unset", lastOpened: "2026-12-03T10:00:00.000Z" },
      { path: "/repos/b", name: "b", source: "github", lastOpened: "2026-12-02T10:00:00.000Z" }
    ])
    state.close()
  })

  it("round-trips windows with their bounds and whether they were open at quit", () => {
    const state = openAppState(dbFile())
    state.windowOpened("/repos/a", { x: 10, y: 20, width: 1200, height: 800 })
    state.windowOpened("/repos/b", { x: 300, y: 40, width: 1440, height: 900 })
    state.windowOpened("/repos/c", { x: 0, y: 0, width: 960, height: 600 })
    state.windowMoved("/repos/a", { x: 50, y: 60, width: 1300, height: 850 })
    state.windowClosed("/repos/c")
    state.close()

    const reopened = openAppState(dbFile())
    expect(reopened.windowsOpenAtQuit()).toEqual([
      { project: "/repos/a", bounds: { x: 50, y: 60, width: 1300, height: 850 } },
      { project: "/repos/b", bounds: { x: 300, y: 40, width: 1440, height: 900 } }
    ])
    expect(reopened.lastBounds("/repos/c")).toEqual({ x: 0, y: 0, width: 960, height: 600 })
    expect(reopened.lastBounds("/repos/none")).toBeUndefined()
    reopened.close()
  })
})

describe("describeProject", () => {
  it("names a folder without a project.yaml by its folder and marks it not set up", async () => {
    expect(await describeProject(join(dir, "my-app"))).toEqual({ path: join(dir, "my-app"), name: "my-app", source: "unset" })
  })

  it("reads the source from an existing project.yaml", async () => {
    const root = join(dir, "shop")
    await mkdir(join(root, ".specwright"), { recursive: true })
    await writeFile(join(root, ".specwright", "project.yaml"), "source: github\nbase: main\n")

    expect(await describeProject(root)).toEqual({ path: root, name: "shop", source: "github" })
  })
})
