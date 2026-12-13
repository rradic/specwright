import { describe, expect, it } from "vitest"
import type { RunEvent } from "./events.js"
import type { LiveRun } from "./live-runs.js"
import { noticeFor, noticeRoute } from "./run-notices.js"

const at = "2026-12-13T10:00:00.000Z"
const lane = "spec-7-checkout"
const run = (notify: boolean): LiveRun => ({ project: "/repos/shop", run: "r1", lane, spec: 7, since: at, notify })
const common = { run: "r1", lane, at }
const base = { project: "/repos/shop", spec: 7 }

describe("the notice a run event raises (#56)", () => {
  it("tells a run's end with its reason, message and time", () => {
    expect(noticeFor({ kind: "run.finish", ...common, reason: "done" }, run(true))).toEqual({ ...base, kind: "finish", reason: "done" })
    const event: RunEvent = { kind: "run.finish", ...common, reason: "rate-limited", until: at, message: "slow down" }
    expect(noticeFor(event, run(true))).toEqual({ ...base, kind: "finish", reason: "rate-limited", until: at, message: "slow down" })
  })

  it("tells a failed ticket, a raised decision and a red lane-end gate", () => {
    expect(noticeFor({ kind: "worker.failed", ...common, ticket: 12, reason: "tests failed" }, run(true))).toEqual({
      ...base,
      kind: "failed",
      ticket: 12,
      reason: "tests failed"
    })
    expect(noticeFor({ kind: "decision.raised", ...common, ticket: 12, text: "Keep it?" }, run(true))).toEqual({
      ...base,
      kind: "decision",
      ticket: 12,
      text: "Keep it?"
    })
    expect(noticeFor({ kind: "gate.result", ...common, gate: "lane-end", passed: false }, run(true))).toEqual({
      ...base,
      kind: "gate",
      lane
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
    for (const event of quiet) expect(noticeFor(event, run(true))).toBeUndefined()
  })

  it("stays quiet for a run started with Notify off, and for a run it does not know", () => {
    const failed: RunEvent = { kind: "worker.failed", ...common, ticket: 12, reason: "tests failed" }
    expect(noticeFor(failed, run(false))).toBeUndefined()
    expect(noticeFor({ kind: "run.finish", ...common, reason: "done" }, run(false))).toBeUndefined()
    expect(noticeFor(failed, undefined)).toBeUndefined()
  })
})

describe("where a notice goes (#56)", () => {
  it("is a toast while the window is focused, the OS otherwise", () => {
    expect(noticeRoute("focused")).toBe("toast")
    expect(noticeRoute("blurred")).toBe("os")
    expect(noticeRoute("closed")).toBe("os")
  })
})
