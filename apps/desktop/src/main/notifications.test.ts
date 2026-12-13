import type { LiveRun, RunEvent } from "@specwright/core"
import { describe, expect, it } from "vitest"
import { createRunNotifier, notificationFor, type WindowState } from "./notifications"

const at = "2026-12-13T10:00:00.000Z"
const lane = "spec-7-checkout"
const run = (notify: boolean): LiveRun => ({ project: "/repos/shop", run: "r1", lane, spec: 7, since: at, notify })
const common = { run: "r1", lane, at }

describe("the notification a run event raises (#56)", () => {
  it("tells a run's end with its reason, for the run's lane", () => {
    expect(notificationFor({ kind: "run.finish", ...common, reason: "done" }, run(true))).toEqual({
      project: "/repos/shop",
      spec: 7,
      title: "Spec #7: run ended",
      body: "Done: every ticket is merged."
    })
    expect(notificationFor({ kind: "run.finish", ...common, reason: "stopped" }, run(true))?.body).toBe("Stopped by you.")
  })

  it("adds the engine's message to an end on an error or a conflict", () => {
    const event: RunEvent = { kind: "run.finish", ...common, reason: "lane-conflict", message: "CONFLICT in src/cart.ts" }
    expect(notificationFor(event, run(true))?.body).toBe("The lane conflicts with the base branch. CONFLICT in src/cart.ts")
  })

  it("tells a failed ticket, a raised decision and a red lane-end gate", () => {
    expect(notificationFor({ kind: "worker.failed", ...common, ticket: 12, reason: "tests failed" }, run(true))).toMatchObject({
      title: "Spec #7: ticket #12 failed",
      body: "tests failed"
    })
    expect(notificationFor({ kind: "decision.raised", ...common, ticket: 12, text: "Keep the old API?" }, run(true))).toMatchObject({
      title: "Spec #7: decision needed on #12",
      body: "Keep the old API?"
    })
    expect(notificationFor({ kind: "gate.result", ...common, gate: "lane-end", passed: false }, run(true))).toMatchObject({
      title: "Spec #7: lane-end gate is red",
      body: `The checks on ${lane} failed.`
    })
  })

  it("stays quiet for every other event, a green or merge gate among them", () => {
    const quiet: RunEvent[] = [
      { kind: "run.start", ...common, spec: 7 },
      { kind: "worker.start", ...common, ticket: 12 },
      { kind: "worker.merged", ...common, ticket: 12, commit: "abc" },
      { kind: "gate.result", ...common, gate: "lane-end", passed: true },
      { kind: "gate.result", ...common, gate: "merge", passed: false },
      { kind: "gate.result", ...common, gate: "preflight", passed: false }
    ]
    for (const event of quiet) expect(notificationFor(event, run(true))).toBeUndefined()
  })

  it("stays quiet for a run started with Notify off, and for a run it does not know", () => {
    const failed: RunEvent = { kind: "worker.failed", ...common, ticket: 12, reason: "tests failed" }
    expect(notificationFor(failed, run(false))).toBeUndefined()
    expect(notificationFor({ kind: "run.finish", ...common, reason: "done" }, run(false))).toBeUndefined()
    expect(notificationFor(failed, undefined)).toBeUndefined()
  })
})

describe("where a run's notification goes (#56)", () => {
  const failed: RunEvent = { kind: "worker.failed", ...common, ticket: 12, reason: "tests failed" }

  function notifier(window: WindowState) {
    const seen = { toasts: [] as string[], os: [] as (() => void)[], opened: [] as string[], builds: [] as number[] }
    const state = { window }
    const n = createRunNotifier({
      window: () => state.window,
      toast: (note) => void seen.toasts.push(note.title),
      show: (_note, onClick) => void seen.os.push(onClick),
      open: async (project) => {
        seen.opened.push(project)
        state.window = "focused"
      },
      openBuild: (_project, spec) => void seen.builds.push(spec)
    })
    return { n, seen, state }
  }

  it("is a toast while the project's window is focused", () => {
    const { n, seen } = notifier("focused")
    n.notify("/repos/shop", failed, run(true))
    expect(seen).toMatchObject({ toasts: ["Spec #7: ticket #12 failed"], os: [] })
  })

  it("is an OS notification otherwise, whose click focuses the window and opens the lane's Build tab", async () => {
    const { n, seen } = notifier("blurred")
    n.notify("/repos/shop", failed, run(true))
    expect(seen.toasts).toEqual([])

    await seen.os[0]?.()
    expect(seen.opened).toEqual(["/repos/shop"])
    expect(seen.builds).toEqual([7])
    expect(n.takeBuildToOpen("/repos/shop")).toBeNull()
  })

  it("leaves the Build tab for a window the click opens, taken once", async () => {
    const { n, seen } = notifier("closed")
    n.notify("/repos/shop", failed, run(true))

    await seen.os[0]?.()
    expect(seen.opened).toEqual(["/repos/shop"])
    expect(n.takeBuildToOpen("/repos/shop")).toBe(7)
    expect(n.takeBuildToOpen("/repos/shop")).toBeNull()
  })

  it("raises nothing for a run with Notify off", () => {
    const { n, seen } = notifier("blurred")
    n.notify("/repos/shop", failed, run(false))
    expect(seen).toMatchObject({ toasts: [], os: [] })
  })
})
