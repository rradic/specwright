import { describe, expect, test } from "vitest"
import type { RunEvent } from "./events.js"
import type { OutputBlock } from "./output.js"
import { filterRunLog, runLog } from "./run-log.js"

const at = "2026-12-13T10:00:00.000Z"
const base = { run: "r1", lane: "spec-50-build", at }
const b = { run: "r1", at }

const events: RunEvent[] = [
  { kind: "run.start", ...base, seq: 1, spec: 50 },
  { kind: "lock.takeover", ...base, seq: 2, previous: "r0", pid: 42 },
  { kind: "gate.result", ...base, seq: 5, gate: "preflight", passed: true },
  { kind: "worker.merged", ...base, seq: 8, ticket: 51, commit: "abc" },
  { kind: "worker.failed", ...base, seq: 9, ticket: 52, reason: "gate red" },
  { kind: "gate.result", ...base, seq: 10, gate: "lane-end", passed: false },
  { kind: "run.finish", ...base, seq: 11, reason: "error", message: "boom", pr: "https://github.com/o/r/pull/3" }
]
const blocks: OutputBlock[] = [
  { kind: "gate-output", ...b, seq: 3, role: "gate", chunk: "$ pnpm test\n" },
  { kind: "text", ...b, seq: 6, ticket: 51, role: "implementer", step: "implement", text: "On it" },
  { kind: "tool-call", ...b, seq: 7, ticket: 52, role: "implementer", step: "implement", name: "Bash", input: "ls" }
]

const seqs = (lines: ReturnType<typeof runLog>) => lines.map((l) => l.seq)

describe("run log (#53)", () => {
  const log = runLog(events, blocks)

  test("All is every event and block in seq order", () => {
    expect(seqs(filterRunLog(log, "all"))).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 11])
  })

  test("Agent is the agents' output blocks", () => {
    expect(seqs(filterRunLog(log, "agent"))).toEqual([6, 7])
  })

  test("Git is merges, lock take-overs and the run's push and PR", () => {
    expect(seqs(filterRunLog(log, "git"))).toEqual([2, 8, 11])
  })

  test("Tests is gate results and gate output", () => {
    expect(seqs(filterRunLog(log, "tests"))).toEqual([3, 5, 10])
  })

  test("Errors is failed workers, red gates and a run that ended on an error, rate limit or lane conflict", () => {
    expect(seqs(filterRunLog(log, "errors"))).toEqual([9, 10, 11])
    for (const reason of ["rate-limited", "lane-conflict"] as const) {
      const finish: RunEvent = { kind: "run.finish", ...base, seq: 1, reason }
      expect(seqs(filterRunLog(runLog([finish], []), "errors"))).toEqual([1])
    }
    for (const reason of ["done", "stopped", "nothing-ready", "round-cap"] as const) {
      const finish: RunEvent = { kind: "run.finish", ...base, seq: 1, reason }
      expect(filterRunLog(runLog([finish], []), "errors")).toEqual([])
    }
  })

  test("only the selected worker keeps the lines of its ticket", () => {
    expect(seqs(filterRunLog(log, "all", 51))).toEqual([6, 8])
    expect(seqs(filterRunLog(log, "agent", 52))).toEqual([7])
  })

  test("each line names its time and ticket", () => {
    expect(log.find((l) => l.seq === 9)).toMatchObject({ at, ticket: 52 })
    expect(log.find((l) => l.seq === 3)?.ticket).toBeUndefined()
  })
})
