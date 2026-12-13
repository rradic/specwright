import { describe, expect, test } from "vitest"
import type { RunEvent } from "./events.js"
import { hasLiveRun, liveRuns, type RunsInput } from "./live-runs.js"

const at = "2026-12-13T10:00:00.000Z"
const start = (project: string, run: string, spec: number): RunsInput => ({
  kind: "event",
  project,
  event: { kind: "run.start", run, lane: `spec-${spec}-x`, at, spec }
})
const event = (project: string, e: RunEvent): RunsInput => ({ kind: "event", project, event: e })

describe("live runs (#48)", () => {
  test("a run is live from its run.start until its run.finish, per project", () => {
    const inputs: RunsInput[] = [
      start("/a", "run-1", 3),
      start("/b", "run-2", 7),
      event("/a", { kind: "round.start", run: "run-1", lane: "spec-3-x", at, round: 1, tickets: [4] }),
      event("/a", { kind: "run.finish", run: "run-1", lane: "spec-3-x", at, reason: "done" })
    ]
    expect(liveRuns(inputs)).toEqual([{ project: "/b", run: "run-2", lane: "spec-7-x", spec: 7, since: at, notify: true }])
  })

  test("a run started with Notify on or off carries the choice; one written before Notify counts as on (#54)", () => {
    const begin = (run: string, notify?: boolean): RunsInput => ({
      kind: "event",
      project: "/a",
      event: { kind: "run.start", run, lane: "spec-3-x", at, spec: 3, ...(notify === undefined ? {} : { notify }) }
    })
    expect(liveRuns([begin("quiet", false), begin("loud", true), begin("old")]).map((r) => [r.run, r.notify])).toEqual([
      ["quiet", false],
      ["loud", true],
      ["old", true]
    ])
  })

  test("the same run id in two projects are two runs", () => {
    const inputs = [
      start("/a", "run-1", 3),
      start("/b", "run-1", 3),
      event("/b", { kind: "run.finish", run: "run-1", lane: "spec-3-x", at, reason: "stopped" })
    ]
    expect(liveRuns(inputs).map((r) => r.project)).toEqual(["/a"])
  })

  test("a run whose process died is no longer live, though its run.finish never came", () => {
    const inputs: RunsInput[] = [
      start("/a", "run-1", 3),
      start("/a", "run-2", 5),
      start("/b", "run-3", 2),
      { kind: "exited", project: "/a" }
    ]
    expect(liveRuns(inputs).map((r) => r.run)).toEqual(["run-3"])
  })

  test("a run whose lock a later start took over is no longer live", () => {
    const inputs: RunsInput[] = [
      start("/a", "run-1", 3),
      start("/a", "run-2", 3),
      event("/a", { kind: "lock.takeover", run: "run-2", lane: "spec-3-x", at, previous: "run-1", pid: 4242 })
    ]
    expect(liveRuns(inputs).map((r) => r.run)).toEqual(["run-2"])
  })

  test("nothing is live before any event", () => {
    expect(liveRuns([])).toEqual([])
  })

  test("hasLiveRun asks across every project or about one", () => {
    const live = liveRuns([start("/a", "run-1", 3)])
    expect([hasLiveRun(live), hasLiveRun(live, "/a"), hasLiveRun(live, "/b"), hasLiveRun([])]).toEqual([true, true, false, false])
  })
})
