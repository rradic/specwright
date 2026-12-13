import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type AppState, type Bounds, describeProject, openAppState } from "@specwright/engine"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createProjectWindows, type WindowEvents, type WindowFactory } from "./windows"

/** A window factory that records what main would show, standing in for BrowserWindow. */
function fakeFactory() {
  const project: { path: string; bounds: Bounds | undefined; events: WindowEvents; focused: number; closed: boolean }[] = []
  const welcome: { closed: boolean; events: WindowEvents }[] = []
  const factory: WindowFactory = {
    project: (path, bounds, events) => {
      const w = { path, bounds, events, focused: 0, closed: false }
      project.push(w)
      return {
        bounds: () => bounds ?? { x: 0, y: 0, width: 1440, height: 900 },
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
      const w = { closed: false, events }
      welcome.push(w)
      return {
        bounds: () => ({ x: 0, y: 0, width: 960, height: 600 }),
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
    const windows = createProjectWindows({ appState: state, describeProject, factory: fake.factory })

    await windows.open(join(dir, "a"))
    await windows.open(join(dir, "a"))

    expect(fake.project.map((w) => w.path)).toEqual([join(dir, "a")])
    expect(fake.project[0]?.focused).toBe(1)
    expect(state.recentProjects().map((p) => [p.name, p.source])).toEqual([["a", "unset"]])
  })

  it("shows Welcome on a first launch and closes it once a project opens", async () => {
    const fake = fakeFactory()
    const windows = createProjectWindows({ appState: state, describeProject, factory: fake.factory })

    await windows.restore()
    expect(fake.welcome).toHaveLength(1)

    await windows.open(join(dir, "a"))
    expect(fake.welcome[0]?.closed).toBe(true)
  })

  it("restores the projects open at quit at their bounds, not the ones closed before", async () => {
    const before = fakeFactory()
    const first = createProjectWindows({ appState: state, describeProject, factory: before.factory })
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
    await createProjectWindows({ appState: state, describeProject, factory: after.factory }).restore()

    expect(after.welcome).toHaveLength(0)
    expect(after.project.map((w) => [w.path, w.bounds])).toEqual([
      [join(dir, "a"), at],
      [join(dir, "b"), { ...at, x: 400 }]
    ])
  })

  it("does not reorder recents when restoring windows at launch", async () => {
    const before = fakeFactory()
    const first = createProjectWindows({ appState: state, describeProject, factory: before.factory })
    await first.open(join(dir, "a"))
    const opened = state.recentProjects()
    first.quitting()
    before.project[0]?.events.closed()

    await createProjectWindows({ appState: state, describeProject, factory: fakeFactory().factory }).restore()

    expect(state.recentProjects()).toEqual(opened)
  })
})
