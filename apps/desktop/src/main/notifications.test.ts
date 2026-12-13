import type { LiveRun, RunEvent, RunNotice, WindowState } from "@specwright/core"
import { describe, expect, it } from "vitest"
import { createRunNotifier, notificationFor } from "./notifications"

const at = "2026-12-13T10:00:00.000Z"
const lane = "spec-7-checkout"
const run = (notify: boolean): LiveRun => ({ project: "/repos/shop", run: "r1", lane, spec: 7, since: at, notify })
const common = { run: "r1", lane, at }

describe("the words of a run notice (#56)", () => {
  const base = { project: "/repos/shop", spec: 7 }
  const words = (notice: Omit<RunNotice, "project" | "spec"> & Partial<RunNotice>) => notificationFor({ ...base, ...notice } as RunNotice)

  it("tells a run's end with its reason, for the run's lane", () => {
    expect(words({ kind: "finish", reason: "done" })).toEqual({
      ...base,
      title: "Spec #7: run ended",
      body: "Done: every ticket is merged."
    })
    expect(words({ kind: "finish", reason: "stopped" }).body).toBe("Stopped by you.")
  })

  it("adds the engine's message to an end on an error or a conflict", () => {
    expect(words({ kind: "finish", reason: "lane-conflict", message: "CONFLICT in src/cart.ts" }).body).toBe(
      "The lane conflicts with the base branch. CONFLICT in src/cart.ts"
    )
  })

  it("words a failed ticket, a raised decision and a red lane-end gate", () => {
    expect(words({ kind: "failed", ticket: 12, reason: "tests failed" })).toMatchObject({
      title: "Spec #7: ticket #12 failed",
      body: "tests failed"
    })
    expect(words({ kind: "decision", ticket: 12, text: "Keep the old API?" })).toMatchObject({
      title: "Spec #7: decision needed on #12",
      body: "Keep the old API?"
    })
    expect(words({ kind: "gate", lane })).toMatchObject({ title: "Spec #7: lane-end gate is red", body: `The checks on ${lane} failed.` })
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
