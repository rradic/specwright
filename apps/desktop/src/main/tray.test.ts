import type { LiveRun } from "@specwright/core"
import { describe, expect, it } from "vitest"
import { trayMenu } from "./tray"

const run = (project: string, spec: number): LiveRun => ({
  project,
  run: `run-${spec}`,
  lane: `spec-${spec}-x`,
  spec,
  since: "2026-12-13T10:00:00.000Z",
  notify: true
})

describe("the tray while a run is live (#48)", () => {
  it("is absent with no live run", () => {
    expect(trayMenu([])).toBeUndefined()
  })

  it("lists each live run with its project, each choice opening that project", () => {
    const menu = trayMenu([run("/repos/app", 3), run("/repos/web", 5)])
    expect(menu?.runs).toEqual([
      { label: "app: spec #3 on spec-3-x", project: "/repos/app" },
      { label: "web: spec #5 on spec-5-x", project: "/repos/web" }
    ])
    expect(menu?.title).toBe("Specwright: 2 builds running")
  })
})
