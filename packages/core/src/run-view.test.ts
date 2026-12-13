import { describe, expect, test } from "vitest"
import type { RunEvent } from "./events.js"
import { firstRunning, instructionRefusal, isPullRequestUrl, queuedInstructions, runView } from "./run-view.js"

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
    events.push({ kind: "step.finish", ...base, ticket: 7, step: "implement" }, { kind: "step.start", ...base, ticket: 7, step: "review" })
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

describe("instructions and the run's end (#55)", () => {
  const running: RunEvent[] = [
    { kind: "round.start", ...base, round: 1, tickets: [7, 8] },
    { kind: "worker.start", ...base, ticket: 7 },
    { kind: "step.start", ...base, ticket: 7, step: "implement" }
  ]

  test("a worker lists its instructions' outcomes, delivered with the step or dropped, with their seq", () => {
    const view = runView([
      ...running,
      { kind: "instruction.delivered", ...base, seq: 9, ticket: 7, text: "Use the fake clock", step: "implement" },
      { kind: "instruction.dropped", ...base, seq: 12, ticket: 7, text: "Rename it" }
    ])
    expect(view.rounds[0]?.workers[0]?.instructions).toEqual([
      { seq: 9, text: "Use the fake clock", outcome: { kind: "delivered", step: "implement" } },
      { seq: 12, text: "Rename it", outcome: { kind: "dropped" } }
    ])
    expect(view.rounds[0]?.workers[1]?.instructions).toEqual([])
  })

  test("the run's finish keeps when a rate limit lifts and the lane's PR", () => {
    expect(
      runView([
        { kind: "run.finish", ...base, reason: "rate-limited", message: "GitHub holds requests", until: "2026-12-13T11:20:00.000Z" }
      ]).finish
    ).toEqual({ reason: "rate-limited", message: "GitHub holds requests", until: "2026-12-13T11:20:00.000Z" })
    expect(runView([{ kind: "run.finish", ...base, reason: "done", pr: "https://github.com/acme/shop/pull/4" }]).finish).toEqual({
      reason: "done",
      pr: "https://github.com/acme/shop/pull/4"
    })
  })

  test("an instruction can go to a running worker of a live run, outside its merge step", () => {
    const worker = (events: RunEvent[], ticket = 7) => runView(events).rounds[0]?.workers.find((w) => w.ticket === ticket)
    expect(instructionRefusal(worker(running), true)).toBeUndefined()
    expect(instructionRefusal(worker(running), false)).toBe("run-ended")
    expect(instructionRefusal(worker(running, 8), true)).toBe("not-running")
    expect(instructionRefusal(worker([...running, { kind: "worker.merged", ...base, ticket: 7, commit: "abc" }]), true)).toBe("not-running")
    const merging: RunEvent[] = [
      ...running,
      { kind: "step.finish", ...base, ticket: 7, step: "implement" },
      { kind: "step.start", ...base, ticket: 7, step: "merge" }
    ]
    expect(instructionRefusal(worker(merging), true)).toBe("merging")
  })

  test("a sent instruction stays queued until an outcome with its text arrives after it was sent", () => {
    const delivered = (text: string) => ({ seq: 1, text, outcome: { kind: "delivered", step: "fix" } }) as const
    // "Again" was sent before this window opened and delivered; the one sent now is still queued.
    expect(queuedInstructions([delivered("Again")], [{ text: "Again", after: 1 }])).toEqual(["Again"])
    expect(queuedInstructions([delivered("Again"), delivered("Again")], [{ text: "Again", after: 1 }])).toEqual([])
    // Two sends of one text: the first outcome answers the first.
    expect(
      queuedInstructions(
        [delivered("Other"), delivered("Twice")],
        [
          { text: "Twice", after: 0 },
          { text: "Twice", after: 0 },
          { text: "Other", after: 0 }
        ]
      )
    ).toEqual(["Twice"])
  })

  test("only a GitHub pull request's page counts as the lane's PR link", () => {
    expect(isPullRequestUrl("https://github.com/acme/shop/pull/4")).toBe(true)
    for (const url of [
      "http://github.com/acme/shop/pull/4",
      "https://github.com.evil.io/a/b/pull/4",
      "file:///etc/passwd",
      "https://github.com/acme/shop/pull/4/files"
    ]) {
      expect(isPullRequestUrl(url)).toBe(false)
    }
  })
})
