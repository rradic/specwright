import type { LiveRun } from "@specwright/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createQuitGuard, type QuitChoice, quitDialog } from "./quit"

const run = (project: string, spec: number): LiveRun => ({
  project,
  run: `run-${spec}`,
  lane: `spec-${spec}-x`,
  spec,
  since: "2026-12-13T10:00:00.000Z",
  notify: true
})

/** A guard over stand-ins for the engines, the dialog and the app, recording what it did. */
function guard(live: LiveRun[], options: { stopRuns?: () => Promise<void> } = {}) {
  const did: string[] = []
  let answer: (choice: QuitChoice) => void = () => {}
  const quit = createQuitGuard({
    live: () => live,
    ask: (runs) => {
      did.push(`ask ${runs.length}`)
      return new Promise((resolve) => {
        answer = resolve
      })
    },
    stopRuns:
      options.stopRuns ??
      (async () => {
        did.push("stop runs")
        live.splice(0)
      }),
    closeWindows: () => did.push("close windows"),
    quit: () => did.push("quit"),
    stopTimeoutMs: 10_000
  })
  return { quit, did, answer: (choice: QuitChoice) => answer(choice) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.useRealTimers()
})

describe("⌘Q with a live run (#48)", () => {
  it("quits at once when no run is live", () => {
    const g = guard([])
    expect(g.quit.mayQuit()).toBe(true)
    expect(g.did).toEqual([])
  })

  it("asks once, and Stop stops every live run, then quits", async () => {
    const g = guard([run("/a", 3), run("/b", 5)])
    expect(g.quit.mayQuit()).toBe(false)
    expect(g.quit.mayQuit()).toBe(false)
    g.answer("stop")
    await settle()
    expect(g.did).toEqual(["ask 2", "stop runs", "quit"])
    expect(g.quit.mayQuit()).toBe(true)
  })

  it("Keep in background closes the windows and does not quit; a later ⌘Q asks again", async () => {
    const g = guard([run("/a", 3)])
    expect(g.quit.mayQuit()).toBe(false)
    g.answer("keep")
    await settle()
    expect(g.did).toEqual(["ask 1", "close windows"])
    expect(g.quit.mayQuit()).toBe(false)
    expect(g.did.at(-1)).toBe("ask 1")
  })

  it("Stop quits anyway when a run does not end in time", async () => {
    vi.useFakeTimers()
    const g = guard([run("/a", 3)], { stopRuns: () => new Promise(() => {}) })
    g.quit.mayQuit()
    g.answer("stop")
    await vi.advanceTimersByTimeAsync(9_999)
    expect(g.did).toEqual(["ask 1"])
    await vi.advanceTimersByTimeAsync(1)
    expect(g.did).toEqual(["ask 1", "quit"])
  })

  it("the dialog names the live runs and offers Stop, then Keep in background", () => {
    const dialog = quitDialog([run("/repos/app", 3), run("/repos/web", 5)])
    expect(dialog.buttons).toEqual(["Stop", "Keep in background"])
    expect(dialog.message).toBe("2 builds are running")
    expect(dialog.detail).toContain("app: spec #3 on spec-3-x")
    expect(dialog.detail).toContain("web: spec #5 on spec-5-x")
  })
})
