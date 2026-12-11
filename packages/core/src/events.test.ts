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
    { kind: "test.result", ...base, ticket: 9, passed: false },
    { kind: "worker.failed", ...base, ticket: 3, reason: "BLOCKED: open decision" },
    { kind: "worker.merged", ...base, ticket: 9, commit: "5908bc6" },
    { kind: "decision.raised", ...base, ticket: 9, text: "Which timestamp format?" },
    { kind: "round.finish", ...base, round: 1 }
  ]

  test("the cases cover every kind", () => {
    expect(new Set(events.map((e) => e.kind))).toEqual(
      new Set([
        "round.start",
        "worker.start",
        "step.start",
        "step.finish",
        "test.result",
        "worker.failed",
        "worker.merged",
        "decision.raised",
        "round.finish"
      ])
    )
  })

  test.each(events.map((e) => [`${e.kind}${"step" in e ? ` ${e.step}` : ""}`, e] as const))("%s", (_, event) => {
    const line = encodeEventLine(event)
    expect(line).not.toContain("\n")
    expect(decodeEventLine(line)).toEqual({ ok: true, event })
  })
})
