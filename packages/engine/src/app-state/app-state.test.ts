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
    expect(state.schemaVersion()).toBe(7)
    expect(state.recentProjects()).toEqual([])
    expect(state.windowsOpenAtQuit()).toEqual([])
    state.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version ORDER BY version").all()
    raw.close()
    expect(versions).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
      { version: 7 }
    ])
  })

  it("reopens an existing database without migrating again or losing rows", () => {
    const first = openAppState(dbFile())
    first.recordOpened({ path: "/repos/app", name: "app", source: "github" }, new Date("2026-12-01T10:00:00Z"))
    first.close()

    const second = openAppState(dbFile())
    expect(second.schemaVersion()).toBe(7)
    expect(second.recentProjects().map((p) => p.path)).toEqual(["/repos/app"])
    second.close()

    const raw = new DatabaseSync(dbFile())
    const versions = raw.prepare("SELECT version FROM schema_version").all()
    raw.close()
    expect(versions).toHaveLength(7)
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
    expect(state.schemaVersion()).toBe(7)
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
    expect(state.schemaVersion()).toBe(7)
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
    raw.exec(
      "DROP TABLE session_refs; DROP TABLE sessions; DROP TABLE session_events; DROP TABLE tabs; DROP TABLE session_search; DELETE FROM schema_version WHERE version >= 4"
    )
    raw.close()

    const state = openAppState(dbFile())
    expect(state.schemaVersion()).toBe(7)
    expect(state.recentProjects().map((p) => p.path)).toEqual(["/repos/a"])
    expect(state.tabs("/repos/a")).toEqual({ tabs: [] })
    state.close()
  })
})

describe("appState sessions (#57)", () => {
  const created = new Date("2026-12-10T09:00:00Z")

  it("migrates a version 4 database, keeping its tabs, and lets a session open in a tab", () => {
    const first = openAppState(dbFile())
    first.saveTabs("/repos/a", { tabs: [{ kind: "spec", ref: "35" }], active: { kind: "spec", ref: "35" } })
    first.close()
    const raw = new DatabaseSync(dbFile())
    raw.exec(
      "DROP TABLE session_refs; DROP TABLE session_events; DROP TABLE sessions; DROP TABLE session_search; DELETE FROM schema_version WHERE version >= 5"
    )
    // Version 4's tabs refused any kind but spec, run and onboarding.
    raw.exec(`DROP TABLE tabs; CREATE TABLE tabs (
      project TEXT NOT NULL, position INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('spec', 'run', 'onboarding')),
      ref TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project, position), UNIQUE (project, kind, ref))`)
    raw.exec("INSERT INTO tabs (project, position, kind, ref, active) VALUES ('/repos/a', 0, 'spec', '35', 1)")
    raw.close()

    const state = openAppState(dbFile())
    expect(state.schemaVersion()).toBe(7)
    expect(state.tabs("/repos/a")).toEqual({ tabs: [{ kind: "spec", ref: "35" }], active: { kind: "spec", ref: "35" } })
    expect(state.sessions("/repos/a")).toEqual([])
    state.saveTabs("/repos/a", {
      tabs: [
        { kind: "spec", ref: "35" },
        { kind: "session", ref: "s-1" }
      ],
      active: { kind: "session", ref: "s-1" }
    })
    expect(state.tabs("/repos/a").active).toEqual({ kind: "session", ref: "s-1" })
    state.close()
  })

  it("deletes a session's rows, its search entries and its tab, leaving other sessions (#83)", () => {
    const state = openAppState(dbFile())
    for (const id of ["s-1", "s-2"]) {
      state.createSession({ id, project: "/repos/a", title: `Login ${id}`, permissionMode: "default", created: created.toISOString() })
      state.appendSessionEvent(id, { kind: "user", text: "Fix the login" }, created.toISOString())
      state.addSessionRefs(id, [{ kind: "spec", number: 7 }], created.toISOString())
    }
    state.saveTabs("/repos/a", {
      tabs: [
        { kind: "spec", ref: "7" },
        { kind: "session", ref: "s-1" }
      ],
      active: { kind: "session", ref: "s-1" }
    })

    state.deleteSession("s-1")

    expect(state.session("s-1")).toBeUndefined()
    expect(state.sessionEvents("s-1")).toEqual([])
    expect(state.sessionRefs("s-1")).toEqual([])
    expect(state.tabs("/repos/a")).toEqual({ tabs: [{ kind: "spec", ref: "7" }] })
    expect(state.sessionHistory({ scope: "all", project: "/repos/a", search: "login" }).sessions.map((s) => s.session.id)).toEqual(["s-2"])
    state.close()
  })

  it("round-trips a session and its events across a reopen, and keeps each project's sessions apart", () => {
    const state = openAppState(dbFile())
    state.createSession({ id: "s-1", project: "/repos/a", title: "", permissionMode: "default", created: created.toISOString() })
    state.createSession({
      id: "s-2",
      project: null,
      title: "Scratch",
      model: "claude-opus-5-5",
      permissionMode: "plan",
      created: created.toISOString()
    })
    state.updateSession("s-1", { title: "Fix the login", sdkSessionId: "sdk-abc", updated: "2026-12-10T09:05:00.000Z" })
    state.appendSessionEvent("s-1", { kind: "user", text: "Fix the login" }, "2026-12-10T09:01:00.000Z")
    state.appendSessionEvent(
      "s-1",
      { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"a.ts"}' },
      "2026-12-10T09:02:00.000Z"
    )
    state.close()

    const reopened = openAppState(dbFile())
    expect(reopened.session("s-1")).toEqual({
      id: "s-1",
      project: "/repos/a",
      title: "Fix the login",
      permissionMode: "default",
      sdkSessionId: "sdk-abc",
      created: "2026-12-10T09:00:00.000Z",
      updated: "2026-12-10T09:05:00.000Z"
    })
    expect(reopened.sessions("/repos/a").map((s) => s.id)).toEqual(["s-1"])
    expect(reopened.sessions(null)).toEqual([
      {
        id: "s-2",
        project: null,
        title: "Scratch",
        model: "claude-opus-5-5",
        permissionMode: "plan",
        created: "2026-12-10T09:00:00.000Z",
        updated: "2026-12-10T09:00:00.000Z"
      }
    ])
    expect(reopened.sessionEvents("s-1")).toEqual([
      { session: "s-1", seq: 1, at: "2026-12-10T09:01:00.000Z", block: { kind: "user", text: "Fix the login" } },
      {
        session: "s-1",
        seq: 2,
        at: "2026-12-10T09:02:00.000Z",
        block: { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"a.ts"}' }
      }
    ])
    expect(reopened.sessionEvents("s-2")).toEqual([])
    expect(reopened.session("missing")).toBeUndefined()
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

describe("appState session history (#81)", () => {
  const at = (day: string) => `2026-12-${day}T09:00:00.000Z`
  const session = (state: ReturnType<typeof openAppState>, id: string, project: string | null, day: string) => {
    state.createSession({ id, project, title: `Session ${id}`, permissionMode: "default", created: at(day) })
  }

  it("migrates a version 5 database, keeping its sessions: each becomes a Claude Code session with no refs", () => {
    const first = openAppState(dbFile())
    session(first, "s-1", "/repos/a", "10")
    first.appendSessionEvent("s-1", { kind: "user", text: "Fix the login" }, at("10"))
    first.close()
    const raw = new DatabaseSync(dbFile())
    raw.exec(
      "DROP TABLE session_search; DROP TRIGGER session_titles_added; DROP TRIGGER session_titles_renamed; DROP TRIGGER session_events_added; DROP TRIGGER session_events_removed; DROP TRIGGER sessions_removed; DROP TABLE session_refs; ALTER TABLE sessions DROP COLUMN agent; DELETE FROM schema_version WHERE version >= 6"
    )
    raw.close()

    const state = openAppState(dbFile())
    expect(state.schemaVersion()).toBe(7)
    expect(state.sessionHistory({ scope: "all", project: null }).sessions).toEqual([
      { session: state.session("s-1"), agent: "claude-code", lastLine: "Fix the login" }
    ])
    expect(state.sessionRefs("s-1")).toEqual([])
    state.close()
  })

  it("stores a session's refs in the order they were made, each kind with its number, path or name", () => {
    const state = openAppState(":memory:")
    session(state, "s-1", "/repos/a", "10")
    state.addSessionRefs(
      "s-1",
      [
        { kind: "ticket", number: 12 },
        { kind: "spec", number: 7 }
      ],
      at("10")
    )
    state.addSessionRefs("s-1", [{ kind: "adr", path: "docs/adr/0008-knowledge.md" }], at("11"))
    state.addSessionRefs("s-1", [{ kind: "skill", name: "to-tickets" }], at("12"))

    expect(state.sessionRefs("s-1")).toEqual([
      { kind: "ticket", number: 12, at: at("10") },
      { kind: "spec", number: 7, at: at("10") },
      { kind: "adr", path: "docs/adr/0008-knowledge.md", at: at("11") },
      { kind: "skill", name: "to-tickets", at: at("12") }
    ])
    state.close()
  })

  describe("filters and facets", () => {
    let state: ReturnType<typeof openAppState>
    beforeEach(() => {
      state = openAppState(":memory:")
      // a1 and a2 in /repos/a, b1 in /repos/b, n1 without a project; newest first: n1, b1, a2, a1.
      session(state, "a1", "/repos/a", "08")
      session(state, "a2", "/repos/a", "09")
      session(state, "b1", "/repos/b", "10")
      session(state, "n1", null, "11")
      state.addSessionRefs("a1", [{ kind: "spec", number: 7 }], at("08"))
      state.addSessionRefs("a1", [{ kind: "skill", name: "grill-with-docs" }], at("08"))
      state.addSessionRefs(
        "a2",
        [
          { kind: "spec", number: 7 },
          { kind: "spec", number: 9 }
        ],
        at("09")
      )
      state.addSessionRefs(
        "b1",
        [
          { kind: "ticket", number: 3 },
          { kind: "spec", number: 7 }
        ],
        at("10")
      )
      state.addSessionRefs("b1", [{ kind: "skill", name: "to-tickets" }], at("10"))
      state.addSessionRefs("n1", [{ kind: "skill", name: "to-tickets" }], at("11"))
      state.appendSessionEvent("a2", { kind: "user", text: "Plan it" }, at("09"))
      state.appendSessionEvent("a2", { kind: "text", text: "Here is the plan.\n\nShall I write the tickets?" }, at("09"))
      state.appendSessionEvent("a2", { kind: "tool-call", id: "t1", name: "Read", input: "{}" }, at("09"))
    })
    afterEach(() => state.close())

    const ids = (query: Parameters<typeof state.sessionHistory>[0]) => state.sessionHistory(query).sessions.map((s) => s.session.id)

    it("lists every session, newest first, with its latest spec ref, its agent and its last line", () => {
      const { sessions } = state.sessionHistory({ scope: "all", project: "/repos/a" })
      expect(sessions.map((s) => s.session.id)).toEqual(["n1", "b1", "a2", "a1"])
      expect(sessions[2]).toEqual({ session: state.session("a2"), agent: "claude-code", spec: 9, lastLine: "Shall I write the tickets?" })
      expect(sessions[3]).toEqual({ session: state.session("a1"), agent: "claude-code", spec: 7, lastLine: "" })
    })

    it("narrows to this project, to no project, or to sessions that called a skill", () => {
      expect(ids({ scope: "project", project: "/repos/a" })).toEqual(["a2", "a1"])
      expect(ids({ scope: "none", project: "/repos/a" })).toEqual(["n1"])
      expect(ids({ scope: "skills", project: "/repos/a" })).toEqual(["n1", "b1", "a1"])
      expect(ids({ scope: "skills", project: "/repos/a", facets: { skill: "to-tickets" } })).toEqual(["n1", "b1"])
    })

    it("counts each facet over the filter's sessions and the other facets chosen", () => {
      expect(state.sessionHistory({ scope: "all", project: "/repos/a" }).facets).toEqual({
        projects: [
          { project: "/repos/a", count: 2 },
          { project: "/repos/b", count: 1 },
          { project: null, count: 1 }
        ],
        specs: [
          { project: "/repos/a", number: 7, count: 2 },
          { project: "/repos/a", number: 9, count: 1 },
          { project: "/repos/b", number: 7, count: 1 }
        ],
        agents: [{ agent: "claude-code", count: 4 }],
        skills: [
          { name: "to-tickets", count: 2 },
          { name: "grill-with-docs", count: 1 }
        ]
      })

      const drilled = state.sessionHistory({
        scope: "all",
        project: "/repos/a",
        facets: { project: "/repos/a", spec: { project: "/repos/a", number: 9 } }
      })
      expect(drilled.sessions.map((s) => s.session.id)).toEqual(["a2"])
      // The project facet counts as if no project were chosen; the spec facet within /repos/a.
      expect(drilled.facets.projects).toEqual([{ project: "/repos/a", count: 1 }])
      expect(drilled.facets.specs).toEqual([
        { project: "/repos/a", number: 7, count: 2 },
        { project: "/repos/a", number: 9, count: 1 }
      ])
      expect(ids({ scope: "all", project: null, facets: { agent: "claude-code", project: null } })).toEqual(["n1"])
    })
  })
})

describe("appState full-text search (#82)", () => {
  const at = (day: string) => `2026-12-${day}T09:00:00.000Z`
  const session = (state: ReturnType<typeof openAppState>, id: string, project: string | null, day: string, title = `Session ${id}`) => {
    state.createSession({ id, project, title, permissionMode: "default", created: at(day) })
  }
  /** A snippet as text, its matches in brackets. */
  const marked = (parts: readonly { text: string; match: boolean }[] | undefined) =>
    parts?.map((p) => (p.match ? `[${p.text}]` : p.text)).join("")
  const found = (state: ReturnType<typeof openAppState>, search: string, scope: "all" | "project" = "all") =>
    state
      .sessionHistory({ scope, project: "/repos/a", search })
      .sessions.map((s) => ({ id: s.session.id, seq: s.hit?.seq, snippet: marked(s.hit?.snippet) }))

  let state: ReturnType<typeof openAppState>
  beforeEach(() => {
    state = openAppState(":memory:")
    session(state, "a1", "/repos/a", "08", "Alphabet work")
    session(state, "b1", "/repos/b", "09")
    state.appendSessionEvent("a1", { kind: "user", text: "Translate the menu" }, at("08"))
    state.appendSessionEvent("a1", { kind: "text", text: "The labels are now in ćirilica, as the brief asks." }, at("08"))
    state.appendSessionEvent("a1", { kind: "tool-call", id: "t1", name: "Grep", input: '{"pattern":"zanzibar"}' }, at("08"))
    state.appendSessionEvent("a1", { kind: "tool-result", id: "t1", output: "src/zanzibar.ts", isError: false }, at("08"))
    state.appendSessionEvent("b1", { kind: "user", text: "Rename the tokenizer" }, at("09"))
  })
  afterEach(() => state.close())

  it('finds "ćirilica" from "cirilic": diacritics ignored, a word prefix matched, with the snippet and the hit\'s block', () => {
    expect(found(state, "cirilic")).toEqual([{ id: "a1", seq: 2, snippet: "The labels are now in [ćirilica], as the brief asks." }])
    expect(found(state, "token")).toEqual([{ id: "b1", seq: 1, snippet: "Rename the [tokenizer]" }])
  })

  it("finds a word typed with a combining mark (decomposed form)", () => {
    expect(found(state, "c\u0301irilic").map((h) => h.id)).toEqual(["a1"])
  })

  it("matches every word, in any order", () => {
    expect(found(state, "brief labels").map((h) => h.id)).toEqual(["a1"])
    expect(found(state, "brief tokenizer")).toEqual([])
  })

  it("searches tool names but not tool output", () => {
    expect(found(state, "grep").map((h) => h.seq)).toEqual([3])
    expect(found(state, "zanzibar")).toEqual([])
  })

  it("matches a session's title, renamed or not, opening at its top", () => {
    expect(found(state, "alphab")).toEqual([{ id: "a1", seq: undefined, snippet: "[Alphabet] work" }])
    state.updateSession("b1", { title: "Payments", updated: at("09") })
    expect(found(state, "payment").map((h) => h.id)).toEqual(["b1"])
    expect(found(state, "session")).toEqual([])
  })

  it("combines with the filters and facets, counting the facets over the hits", () => {
    expect(found(state, "the", "project").map((h) => h.id)).toEqual(["a1"])
    const { facets } = state.sessionHistory({ scope: "all", project: null, search: "rename" })
    expect(facets.projects).toEqual([{ project: "/repos/b", count: 1 }])
  })

  it("treats quotes and operators as plain words, and a blank search as none", () => {
    expect(found(state, '"labels" OR (zzz')).toEqual([])
    expect(found(state, "labels*").map((h) => h.id)).toEqual(["a1"])
    expect(found(state, "  ").map((h) => h.id)).toEqual(["b1", "a1"])
  })

  it("indexes the sessions a version 6 database already holds", () => {
    const first = openAppState(dbFile())
    session(first, "old", "/repos/a", "05", "Old work")
    first.appendSessionEvent("old", { kind: "user", text: "Ćirilica first" }, at("05"))
    first.close()
    const raw = new DatabaseSync(dbFile())
    raw.exec(
      "DROP TABLE session_search; DROP TRIGGER session_titles_added; DROP TRIGGER session_titles_renamed; DROP TRIGGER session_events_added; DROP TRIGGER session_events_removed; DROP TRIGGER sessions_removed; DELETE FROM schema_version WHERE version = 7"
    )
    raw.close()

    const migrated = openAppState(dbFile())
    expect(migrated.schemaVersion()).toBe(7)
    expect(found(migrated, "cirilic")).toEqual([{ id: "old", seq: 1, snippet: "[Ćirilica] first" }])
    expect(found(migrated, "old work").map((h) => h.seq)).toEqual([undefined])
    migrated.close()
  })
})
