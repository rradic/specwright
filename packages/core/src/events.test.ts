import { describe, expect, test } from "vitest"
import { decodeEventLine, encodeEventLine, type RunEvent } from "./events.js"

const base = { run: "run-1", lane: "spec-1-planning-core", at: "2026-12-11T10:00:00.000Z" }

describe("decodeEventLine", () => {
  test("a valid line gives the typed event", () => {
    const line = `{"kind":"worker.merged","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","ticket":9,"commit":"abc1234"}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "worker.merged", ...base, ticket: 9, commit: "abc1234" }
    })
  })
})

describe("run-level events and gate results", () => {
  test("a run.start line names the spec and its lane", () => {
    const line = `{"kind":"run.start","run":"2026-12-12T10-30-00Z","lane":"spec-19-github-tracker","at":"2026-12-12T10:30:00.000Z","spec":19}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "run.start", run: "2026-12-12T10-30-00Z", lane: "spec-19-github-tracker", at: "2026-12-12T10:30:00.000Z", spec: 19 }
    })
  })

  test("a run.finish line carries its reason and an optional message", () => {
    const withMessage = `{"kind":"run.finish","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","reason":"error","message":"process died"}`
    expect(decodeEventLine(withMessage)).toEqual({
      ok: true,
      event: { kind: "run.finish", ...base, reason: "error", message: "process died" }
    })
    const without = `{"kind":"run.finish","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","reason":"nothing-ready"}`
    expect(decodeEventLine(without)).toEqual({ ok: true, event: { kind: "run.finish", ...base, reason: "nothing-ready" } })
  })

  test("a run.finish with an unknown reason is invalid", () => {
    const decoded = decodeEventLine(
      `{"kind":"run.finish","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z","reason":"bored"}`
    )
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "run.finish" } })
    if (!decoded.ok) expect(decoded.error.message).toContain("reason")
  })

  test("a tracker.waiting line says until when", () => {
    const line = `{"kind":"tracker.waiting","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","until":"2026-12-11T10:05:00.000Z"}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "tracker.waiting", ...base, until: "2026-12-11T10:05:00.000Z" }
    })
  })

  test("a gate.result line names its gate and whether it passed", () => {
    const line = `{"kind":"gate.result","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","gate":"lane-end","passed":false}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "gate.result", ...base, gate: "lane-end", passed: false }
    })
  })

  test("a gate outside preflight, merge and lane-end is invalid", () => {
    const decoded = decodeEventLine(
      `{"kind":"gate.result","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z","gate":"deploy","passed":true}`
    )
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "gate.result" } })
  })

  test("a lock.takeover line names the dead run and its pid", () => {
    const line = `{"kind":"lock.takeover","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","previous":"run-0","pid":4242}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "lock.takeover", ...base, previous: "run-0", pid: 4242 }
    })
  })

  test("an instruction.dropped line names its ticket and the instruction", () => {
    const line = `{"kind":"instruction.dropped","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","ticket":9,"text":"Use ISO dates"}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "instruction.dropped", ...base, ticket: 9, text: "Use ISO dates" }
    })
  })

  test("test.result is no longer a kind", () => {
    const decoded = decodeEventLine(
      `{"kind":"test.result","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z","ticket":9,"passed":true}`
    )
    expect(decoded).toMatchObject({ ok: false, error: { reason: "unknown-kind", kind: "test.result" } })
  })
})

describe("seq and instruction.delivered", () => {
  test("an event carries its seq, the run's running number", () => {
    const line = `{"kind":"worker.start","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","ticket":9,"seq":4}`
    expect(decodeEventLine(line)).toEqual({ ok: true, event: { kind: "worker.start", ...base, ticket: 9, seq: 4 } })
  })

  test("a line written before seq existed still decodes", () => {
    const line = `{"kind":"run.start","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","spec":1}`
    expect(decodeEventLine(line)).toEqual({ ok: true, event: { kind: "run.start", ...base, spec: 1 } })
  })

  test("a seq that is not a positive integer is invalid", () => {
    const decoded = decodeEventLine(
      `{"kind":"round.finish","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z","round":1,"seq":0}`
    )
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "round.finish" } })
  })

  test("an instruction.delivered line names the instruction and the step it reached", () => {
    const line = `{"kind":"instruction.delivered","run":"run-1","lane":"spec-1-planning-core","at":"2026-12-11T10:00:00.000Z","ticket":9,"text":"Use ISO dates","step":"merge","seq":7}`
    expect(decodeEventLine(line)).toEqual({
      ok: true,
      event: { kind: "instruction.delivered", ...base, ticket: 9, text: "Use ISO dates", step: "merge", seq: 7 }
    })
  })
})

describe("a bad line gives an error value, never a throw", () => {
  test("text that is not JSON is malformed", () => {
    const decoded = decodeEventLine(`{"kind":"round.start",`)
    expect(decoded).toMatchObject({ ok: false, error: { reason: "malformed" } })
  })

  test("JSON that is not an object is malformed", () => {
    expect(decodeEventLine(`[1,2]`)).toMatchObject({ ok: false, error: { reason: "malformed" } })
  })

  test("an unknown kind is named in the error", () => {
    const decoded = decodeEventLine(`{"kind":"worker.exploded","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z"}`)
    expect(decoded).toMatchObject({
      ok: false,
      error: { reason: "unknown-kind", kind: "worker.exploded" }
    })
    if (!decoded.ok) expect(decoded.error.message).toContain("worker.exploded")
  })

  test("a worker event without its ticket names the missing field", () => {
    const decoded = decodeEventLine(`{"kind":"worker.start","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z"}`)
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "worker.start" } })
    if (!decoded.ok) expect(decoded.error.message).toContain("ticket")
  })

  test("a step outside implement, review, fix and merge is invalid", () => {
    const decoded = decodeEventLine(
      `{"kind":"step.start","run":"run-1","lane":"spec-1-x","at":"2026-12-11T10:00:00.000Z","ticket":3,"step":"deploy"}`
    )
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "step.start" } })
  })

  test("a timestamp that is not ISO 8601 is invalid", () => {
    const decoded = decodeEventLine(`{"kind":"round.finish","run":"run-1","lane":"spec-1-x","at":"yesterday","round":1}`)
    expect(decoded).toMatchObject({ ok: false, error: { reason: "invalid", kind: "round.finish" } })
    if (!decoded.ok) expect(decoded.error.message).toContain("at")
  })
})

describe("encoding then decoding returns the same event", () => {
  const events: ReadonlyArray<RunEvent> = [
    { kind: "round.start", ...base, round: 1, tickets: [3, 9] },
    { kind: "worker.start", ...base, ticket: 9 },
    { kind: "step.start", ...base, ticket: 9, step: "implement" },
    { kind: "step.finish", ...base, ticket: 9, step: "review" },
    { kind: "step.start", ...base, ticket: 9, step: "fix" },
    { kind: "step.finish", ...base, ticket: 9, step: "merge" },
    { kind: "run.start", ...base, spec: 1 },
    { kind: "gate.result", ...base, gate: "preflight", passed: true },
    { kind: "gate.result", ...base, gate: "merge", passed: false },
    { kind: "tracker.waiting", ...base, until: "2026-12-11T11:00:00.000Z" },
    { kind: "run.finish", ...base, reason: "rate-limited", message: "rate limit resets in 40 minutes" },
    { kind: "run.finish", ...base, reason: "done" },
    { kind: "worker.failed", ...base, ticket: 3, reason: "BLOCKED: open decision" },
    { kind: "worker.merged", ...base, ticket: 9, commit: "5908bc6" },
    { kind: "decision.raised", ...base, ticket: 9, text: "Which timestamp format?" },
    { kind: "round.finish", ...base, round: 1 },
    { kind: "lock.takeover", ...base, previous: "run-0", pid: 4242 },
    { kind: "instruction.dropped", ...base, ticket: 9, text: "Use ISO dates" },
    { kind: "instruction.delivered", ...base, ticket: 9, text: "Use ISO dates", step: "implement", seq: 12 }
  ]

  test("the cases cover every kind", () => {
    expect(new Set(events.map((e) => e.kind))).toEqual(
      new Set([
        "round.start",
        "worker.start",
        "step.start",
        "step.finish",
        "run.start",
        "gate.result",
        "tracker.waiting",
        "run.finish",
        "worker.failed",
        "worker.merged",
        "decision.raised",
        "round.finish",
        "lock.takeover",
        "instruction.dropped",
        "instruction.delivered"
      ])
    )
  })

  test.each(
    events.map(
      (e) =>
        [`${e.kind}${"step" in e ? ` ${e.step}` : ""}${"gate" in e ? ` ${e.gate}` : ""}${"reason" in e ? ` ${e.reason}` : ""}`, e] as const
    )
  )("%s", (_, event) => {
    const line = encodeEventLine(event)
    expect(line).not.toContain("\n")
    expect(decodeEventLine(line)).toEqual({ ok: true, event })
  })
})
