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
    expect(state.schemaVersion()).toBe(4)
    expect(state.recentProjects()).toEqual([])
    expect(state.windowsOpenAtQuit()).toEqual([])
    state.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version ORDER BY version").all()
    raw.close()
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }])
  })

  it("reopens an existing database without migrating again or losing rows", () => {
    const first = openAppState(dbFile())
    first.recordOpened({ path: "/repos/app", name: "app", source: "github" }, new Date("2026-12-01T10:00:00Z"))
    first.close()

    const second = openAppState(dbFile())
    expect(second.schemaVersion()).toBe(4)
    expect(second.recentProjects().map((p) => p.path)).toEqual(["/repos/app"])
    second.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version").all()
    raw.close()
    expect(versions).toHaveLength(4)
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

describe("appState credentials", () => {
  const blob = (text: string) => new TextEncoder().encode(text)

  it("round-trips a credential blob with its label and last four, across a reopen", () => {
    const state = openAppState(dbFile())
    state.saveCredential({ kind: "claude", blob: blob("sealed-1"), label: "oauthToken", lastFour: "a1b2" })
    state.close()

    const reopened = openAppState(dbFile())
    expect(reopened.credential("claude")).toEqual({ kind: "claude", blob: blob("sealed-1"), label: "oauthToken", lastFour: "a1b2" })
    expect(reopened.credentials()).toEqual([{ kind: "claude", label: "oauthToken", lastFour: "a1b2" }])
    expect(reopened.credential("github")).toBeUndefined()
    reopened.close()
  })

  it("keeps one row per kind when a credential is replaced", () => {
    const state = openAppState(dbFile())
    state.saveCredential({ kind: "claude", blob: blob("sealed-1"), label: "oauthToken", lastFour: "a1b2" })
    state.saveCredential({ kind: "github", blob: blob("sealed-gh"), label: "ada", lastFour: "9z9z" })
    state.saveCredential({ kind: "claude", blob: blob("sealed-2"), label: "apiKey", lastFour: "c3d4" })

    expect(state.credentials()).toEqual([
      { kind: "claude", label: "apiKey", lastFour: "c3d4" },
      { kind: "github", label: "ada", lastFour: "9z9z" }
    ])
    expect(state.credential("claude")?.blob).toEqual(blob("sealed-2"))
    state.close()
  })

  it("deletes a removed credential and leaves the other kinds", () => {
    const state = openAppState(dbFile())
    state.saveCredential({ kind: "claude", blob: blob("sealed-1"), label: "oauthToken", lastFour: "a1b2" })
    state.saveCredential({ kind: "github", blob: blob("sealed-gh"), label: "ada", lastFour: "9z9z" })
    state.removeCredential("claude")

    expect(state.credential("claude")).toBeUndefined()
    expect(state.credentials().map((c) => c.kind)).toEqual(["github"])
    state.close()
  })

  it("migrates a version 1 database, keeping its rows", () => {
    const raw = new DatabaseSync(join(dir, "v1.db"))
    raw.exec("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
    raw.exec("CREATE TABLE recent_projects (path TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, last_opened TEXT NOT NULL)")
    raw.exec(
      "CREATE TABLE windows (project TEXT PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, open_at_quit INTEGER NOT NULL DEFAULT 0)"
    )
    raw.exec("INSERT INTO schema_version VALUES (1, '2026-12-01T00:00:00Z')")
    raw.exec("INSERT INTO recent_projects VALUES ('/repos/a', 'a', 'local', '2026-12-01T00:00:00.000Z')")
    raw.close()

    const state = openAppState(join(dir, "v1.db"))
    expect(state.schemaVersion()).toBe(4)
    expect(state.recentProjects().map((p) => p.path)).toEqual(["/repos/a"])
    expect(state.credentials()).toEqual([])
    state.close()
  })

  it("keeps a GitHub account's avatar, marks it as needing reconnection, and clears the mark when it is replaced", () => {
    const state = openAppState(dbFile())
    const github = {
      kind: "github",
      blob: blob("sealed-gh"),
      label: "ada",
      lastFour: "9z9z",
      avatar: "https://avatars.example/ada"
    } as const
    state.saveCredential(github)
    state.markReconnect("github")

    expect(state.credentials()).toEqual([
      { kind: "github", label: "ada", lastFour: "9z9z", avatar: "https://avatars.example/ada", reconnect: true }
    ])
    state.saveCredential({ ...github, blob: blob("sealed-gh-2") })
    expect(state.credentials()).toEqual([{ kind: "github", label: "ada", lastFour: "9z9z", avatar: "https://avatars.example/ada" }])
    state.close()
  })

  it("migrates a version 2 database, keeping its credentials", () => {
    const raw = new DatabaseSync(join(dir, "v2.db"))
    raw.exec("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
    raw.exec("CREATE TABLE recent_projects (path TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, last_opened TEXT NOT NULL)")
    raw.exec(
      "CREATE TABLE windows (project TEXT PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, open_at_quit INTEGER NOT NULL DEFAULT 0)"
    )
    raw.exec("CREATE TABLE credentials (kind TEXT PRIMARY KEY, blob BLOB NOT NULL, label TEXT NOT NULL, last_four TEXT NOT NULL)")
    raw.exec("INSERT INTO schema_version VALUES (1, '2026-12-01T00:00:00Z'), (2, '2026-12-02T00:00:00Z')")
    raw.exec("INSERT INTO credentials VALUES ('claude', x'00', 'apiKey', 'c3d4')")
    raw.close()

    const state = openAppState(join(dir, "v2.db"))
    expect(state.schemaVersion()).toBe(4)
    expect(state.credentials()).toEqual([{ kind: "claude", label: "apiKey", lastFour: "c3d4" }])
    state.close()
  })
})

describe("appState settings", () => {
  it("round-trips a setting across a reopen, and forgets a removed one", () => {
    const state = openAppState(dbFile())
    expect(state.setting("githubClientId")).toBeUndefined()
    state.saveSetting("githubClientId", "Iv1.custom")
    state.close()

    const reopened = openAppState(dbFile())
    expect(reopened.setting("githubClientId")).toBe("Iv1.custom")
    reopened.saveSetting("githubClientId", undefined)
    expect(reopened.setting("githubClientId")).toBeUndefined()
    reopened.close()
  })
})

describe("appState tabs (#47)", () => {
  it("round-trips each project's tabs in order with the active one, across a reopen", () => {
    const state = openAppState(dbFile())
    state.saveTabs("/repos/a", {
      tabs: [
        { kind: "spec", ref: "35" },
        { kind: "run", ref: "run-1" },
        { kind: "spec", ref: "12" }
      ],
      active: { kind: "run", ref: "run-1" }
    })
    state.saveTabs("/repos/b", { tabs: [{ kind: "onboarding", ref: "" }], active: { kind: "onboarding", ref: "" } })
    state.close()

    const reopened = openAppState(dbFile())
    expect(reopened.tabs("/repos/a")).toEqual({
      tabs: [
        { kind: "spec", ref: "35" },
        { kind: "run", ref: "run-1" },
        { kind: "spec", ref: "12" }
      ],
      active: { kind: "run", ref: "run-1" }
    })
    expect(reopened.tabs("/repos/b")).toEqual({ tabs: [{ kind: "onboarding", ref: "" }], active: { kind: "onboarding", ref: "" } })
    expect(reopened.tabs("/repos/none")).toEqual({ tabs: [] })
    reopened.close()
  })

  it("replaces a project's tabs on save, closing those left out, and keeps no active tab when none is", () => {
    const state = openAppState(dbFile())
    state.saveTabs("/repos/a", {
      tabs: [
        { kind: "spec", ref: "35" },
        { kind: "spec", ref: "12" }
      ],
      active: { kind: "spec", ref: "35" }
    })
    state.saveTabs("/repos/a", { tabs: [{ kind: "spec", ref: "12" }] })

    expect(state.tabs("/repos/a")).toEqual({ tabs: [{ kind: "spec", ref: "12" }] })
    state.close()
  })

  it("migrates a version 3 database, keeping its rows, with no tabs", () => {
    const first = openAppState(dbFile())
    first.recordOpened({ path: "/repos/a", name: "a", source: "local" }, new Date("2026-12-01T10:00:00Z"))
    first.close()
    const raw = new DatabaseSync(dbFile())
    raw.exec("DROP TABLE tabs; DELETE FROM schema_version WHERE version = 4")
    raw.close()

    const state = openAppState(dbFile())
    expect(state.schemaVersion()).toBe(4)
    expect(state.recentProjects().map((p) => p.path)).toEqual(["/repos/a"])
    expect(state.tabs("/repos/a")).toEqual({ tabs: [] })
    state.close()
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
