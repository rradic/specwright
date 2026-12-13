import { describe, expect, test } from "vitest"
import type { RunEvent } from "./events.js"
import { firstRunning, runView } from "./run-view.js"

const at = "2026-12-13T10:00:00.000Z"
const base = { run: "r1", lane: "spec-50-build", at }

describe("run view (#52)", () => {
  test("a round's tickets are queued until their worker starts, then running, then done or failed", () => {
    const view = runView([
      { kind: "run.start", ...base, spec: 50 },
      { kind: "round.start", ...base, round: 1, tickets: [51, 52, 53] },
      { kind: "worker.start", ...base, ticket: 51 },
      { kind: "worker.start", ...base, ticket: 52 },
      { kind: "worker.merged", ...base, ticket: 51, commit: "abc" },
      { kind: "worker.failed", ...base, ticket: 52, reason: "gate red" }
    ])
    expect(view.rounds).toEqual([
      {
        round: 1,
        workers: [
          expect.objectContaining({ ticket: 51, state: "done" }),
          expect.objectContaining({ ticket: 52, state: "failed", reason: "gate red" }),
          expect.objectContaining({ ticket: 53, state: "queued" })
        ]
      }
    ])
    expect(view.finish).toBeUndefined()
  })

  test("a worker's steps follow step.start and step.finish; steps never started are skipped once it ends", () => {
    const events: RunEvent[] = [
      { kind: "round.start", ...base, round: 1, tickets: [7] },
      { kind: "worker.start", ...base, ticket: 7 },
      { kind: "step.start", ...base, ticket: 7, step: "implement" }
    ]
    const steps = (es: RunEvent[]) => runView(es).rounds[0]?.workers[0]?.steps
    expect(steps(events)).toEqual({ implement: "active", review: "pending", fix: "pending", merge: "pending" })
    events.push(
      { kind: "step.finish", ...base, ticket: 7, step: "implement" },
      { kind: "step.start", ...base, ticket: 7, step: "review" }
    )
    expect(steps(events)).toEqual({ implement: "done", review: "active", fix: "pending", merge: "pending" })
    events.push(
      { kind: "step.finish", ...base, ticket: 7, step: "review" },
      { kind: "step.start", ...base, ticket: 7, step: "merge" },
      { kind: "step.finish", ...base, ticket: 7, step: "merge" },
      { kind: "worker.merged", ...base, ticket: 7, commit: "c1" }
    )
    expect(steps(events)).toEqual({ implement: "done", review: "done", fix: "skipped", merge: "done" })
  })

  test("a worker that fails mid-step fails that step", () => {
    const view = runView([
      { kind: "round.start", ...base, round: 1, tickets: [7] },
      { kind: "worker.start", ...base, ticket: 7 },
      { kind: "step.start", ...base, ticket: 7, step: "review" },
      { kind: "worker.failed", ...base, ticket: 7, reason: "stopped" }
    ])
    expect(view.rounds[0]?.workers[0]?.steps.review).toBe("failed")
  })

  test("a run.finish ends the run with its reason", () => {
    const view = runView([
      { kind: "run.start", ...base, spec: 50 },
      { kind: "run.finish", ...base, reason: "rate-limited", message: "until 14:00" }
    ])
    expect(view.finish).toEqual({ reason: "rate-limited", message: "until 14:00" })
  })

  test("the default worker is the first running one, else the first of the last round", () => {
    const view = runView([
      { kind: "round.start", ...base, round: 1, tickets: [1] },
      { kind: "worker.start", ...base, ticket: 1 },
      { kind: "worker.merged", ...base, ticket: 1, commit: "c" },
      { kind: "round.finish", ...base, round: 1 },
      { kind: "round.start", ...base, round: 2, tickets: [2, 3] },
      { kind: "worker.start", ...base, ticket: 3 }
    ])
    expect(firstRunning(view)).toBe(3)
    expect(firstRunning(runView([{ kind: "round.start", ...base, round: 1, tickets: [4, 5] }]))).toBe(4)
    expect(firstRunning(runView([]))).toBeUndefined()
  })
})
