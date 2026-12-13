import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type AppState, type Bounds, describeProject, openAppState } from "@specwright/engine"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { OverviewUpdate } from "../shared/bridge"
import { createProjectWindows, type ProjectEngineHost, type WindowEvents, type WindowFactory } from "./windows"

/** A window factory that records what main would show, standing in for BrowserWindow. */
function fakeFactory() {
  const project: {
    path: string
    bounds: Bounds | undefined
    events: WindowEvents
    focused: number
    hasFocus: boolean
    closed: boolean
    sent: [string, unknown][]
  }[] = []
  const welcome: { closed: boolean; events: WindowEvents; sent: [string, unknown][] }[] = []
  const factory: WindowFactory = {
    project: (path, bounds, events) => {
      const w = { path, bounds, events, focused: 0, hasFocus: false, closed: false, sent: [] as [string, unknown][] }
      project.push(w)
      return {
        send: (ipcName, payload) => {
          w.sent.push([ipcName, payload])
        },
        bounds: () => bounds ?? { x: 0, y: 0, width: 1440, height: 900 },
        focused: () => w.hasFocus,
        focus: () => {
          w.focused++
        },
        close: () => {
          w.closed = true
          events.closed()
        }
      }
    },
    welcome: (events) => {
      const w = { closed: false, events, sent: [] as [string, unknown][] }
      welcome.push(w)
      return {
        send: (ipcName, payload) => {
          w.sent.push([ipcName, payload])
        },
        bounds: () => ({ x: 0, y: 0, width: 960, height: 600 }),
        focused: () => false,
        focus: () => {},
        close: () => {
          w.closed = true
          events.closed()
        }
      }
    }
  }
  return { factory, project, welcome }
}

const noEngines: ProjectEngineHost = { start: () => {}, stop: () => {} }
const noTerminals = { stop: () => {} }

/** Engines that record which projects run one, handing each its update listener. */
function fakeEngines() {
  const running = new Map<string, (update: OverviewUpdate) => void>()
  const host: ProjectEngineHost = {
    start: (path, onUpdate) => {
      running.set(path, onUpdate)
    },
    stop: (path) => {
      running.delete(path)
    }
  }
  return { host, running }
}

let dir: string
let state: AppState
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-windows-"))
  state = openAppState(join(dir, "app.db"))
})
afterEach(async () => {
  state.close()
  await rm(dir, { recursive: true, force: true })
})

const at = { x: 10, y: 20, width: 1200, height: 800 }

describe("project windows", () => {
  it("opens a window per project and focuses it when the project is opened again", async () => {
    const fake = fakeFactory()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: noEngines,
      terminals: noTerminals
    })

    await windows.open(join(dir, "a"))
    await windows.open(join(dir, "a"))

    expect(fake.project.map((w) => w.path)).toEqual([join(dir, "a")])
    expect(fake.project[0]?.focused).toBe(1)
    expect(state.recentProjects().map((p) => [p.name, p.source])).toEqual([["a", "unset"]])
  })

  it("tells whether a project's window is focused, open but not focused, or closed, for notifications (#56)", async () => {
    const fake = fakeFactory()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: noEngines,
      terminals: noTerminals
    })
    const a = join(dir, "a")
    expect(windows.state(a)).toBe("closed")

    await windows.open(a)
    expect(windows.state(a)).toBe("blurred")
    const w = fake.project[0]
    if (w) w.hasFocus = true
    expect(windows.state(a)).toBe("focused")

    w?.events.closed()
    expect(windows.state(a)).toBe("closed")
  })

  it("tells whether Welcome, the window without a project, is open, and sends it an event (#81)", () => {
    const fake = fakeFactory()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: noEngines,
      terminals: noTerminals
    })
    expect(windows.state(null)).toBe("closed")
    windows.send(null, "specwright:event:openSession", "s-1")

    windows.welcome()
    expect(windows.state(null)).toBe("blurred")
    windows.send(null, "specwright:event:openSession", "s-1")
    expect(fake.welcome[0]?.sent).toEqual([["specwright:event:openSession", "s-1"]])
  })

  it("shows Welcome on a first launch and closes it once a project opens", async () => {
    const fake = fakeFactory()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: noEngines,
      terminals: noTerminals
    })

    await windows.restore()
    expect(fake.welcome).toHaveLength(1)

    await windows.open(join(dir, "a"))
    expect(fake.welcome[0]?.closed).toBe(true)
  })

  it("restores the projects open at quit at their bounds, not the ones closed before", async () => {
    const before = fakeFactory()
    const first = createProjectWindows({
      appState: state,
      describeProject,
      factory: before.factory,
      engines: noEngines,
      terminals: noTerminals
    })
    await first.open(join(dir, "a"))
    await first.open(join(dir, "b"))
    await first.open(join(dir, "c"))
    before.project[0]?.events.moved(at)
    before.project[1]?.events.moved({ ...at, x: 400 })
    before.project[2]?.events.closed()
    first.quitting()
    before.project[0]?.events.closed()
    before.project[1]?.events.closed()

    const after = fakeFactory()
    await createProjectWindows({
      appState: state,
      describeProject,
      factory: after.factory,
      engines: noEngines,
      terminals: noTerminals
    }).restore()

    expect(after.welcome).toHaveLength(0)
    expect(after.project.map((w) => [w.path, w.bounds])).toEqual([
      [join(dir, "a"), at],
      [join(dir, "b"), { ...at, x: 400 }]
    ])
  })

  it("does not reorder recents when restoring windows at launch", async () => {
    const before = fakeFactory()
    const first = createProjectWindows({
      appState: state,
      describeProject,
      factory: before.factory,
      engines: noEngines,
      terminals: noTerminals
    })
    await first.open(join(dir, "a"))
    const opened = state.recentProjects()
    first.quitting()
    before.project[0]?.events.closed()

    await createProjectWindows({
      appState: state,
      describeProject,
      factory: fakeFactory().factory,
      engines: noEngines,
      terminals: noTerminals
    }).restore()

    expect(state.recentProjects()).toEqual(opened)
  })

  it("runs an engine per open project while its window is open, its updates sent to that window only (#38)", async () => {
    const fake = fakeFactory()
    const engines = fakeEngines()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: engines.host,
      terminals: noTerminals
    })

    await windows.open(join(dir, "a"))
    await windows.open(join(dir, "b"))
    await windows.open(join(dir, "a"))
    expect([...engines.running.keys()]).toEqual([join(dir, "a"), join(dir, "b")])

    const update: OverviewUpdate = { ok: false, reason: "gone" }
    engines.running.get(join(dir, "b"))?.(update)
    expect(fake.project.map((w) => w.sent)).toEqual([[], [["specwright:event:overviewUpdated", update]]])

    fake.project[1]?.events.closed()
    expect([...engines.running.keys()]).toEqual([join(dir, "a")])
  })

  it("sends a project's terminal events to its window only, and ends its terminal when the window closes (#43)", async () => {
    const fake = fakeFactory()
    const stopped: string[] = []
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: noEngines,
      terminals: { stop: (path) => stopped.push(path) }
    })
    await windows.open(join(dir, "a"))
    await windows.open(join(dir, "b"))

    windows.send(join(dir, "a"), "specwright:event:terminalOutput", "hello")
    windows.send(join(dir, "c"), "specwright:event:terminalOutput", "nobody")
    expect(fake.project.map((w) => w.sent)).toEqual([[["specwright:event:terminalOutput", "hello"]], []])

    fake.project[0]?.events.closed()
    expect(stopped).toEqual([join(dir, "a")])
  })

  it("closeAll closes every window, Welcome included, for Keep in background (#48)", async () => {
    const fake = fakeFactory()
    const engines = fakeEngines()
    const windows = createProjectWindows({
      appState: state,
      describeProject,
      factory: fake.factory,
      engines: engines.host,
      terminals: noTerminals
    })
    await windows.open(join(dir, "a"))
    await windows.open(join(dir, "b"))
    windows.welcome()

    windows.closeAll()

    expect([...fake.project.map((w) => w.closed), ...fake.welcome.map((w) => w.closed)]).toEqual([true, true, true])
    expect(windows.any()).toBe(false)
    expect([...engines.running.keys()]).toEqual([])
  })
})
