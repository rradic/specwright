import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import type { OutputBlock, RoundPlan, RunEvent, RunHistory } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { initialUiState, useUiStore } from "../ui/store"
import { Build } from "./Build"

const PROJECT = "/work/shop"
const at = "2026-12-13T10:00:00.000Z"
const lane = "spec-50-build"
const run = "2026-12-13T10-00-00Z"
const ev = (seq: number, e: Record<string, unknown>) => ({ run, lane, at, seq, ...e }) as RunEvent
const text = (seq: number, ticket: number, body: string): OutputBlock => ({
  kind: "text",
  run,
  at,
  seq,
  ticket,
  role: "implementer",
  step: "implement",
  text: body
})

const started: RunEvent[] = [
  ev(1, { kind: "run.start", spec: 50 }),
  ev(2, { kind: "round.start", round: 1, tickets: [51, 52] }),
  ev(3, { kind: "worker.start", ticket: 51 }),
  ev(4, { kind: "worker.start", ticket: 52 }),
  ev(5, { kind: "step.start", ticket: 51, step: "implement" }),
  ev(6, { kind: "step.start", ticket: 52, step: "implement" })
]

function renderBuild(overrides: FakeBridgeImpl = {}) {
  const bridge = createFakeBridge({
    liveRuns: async () => [{ project: PROJECT, run, lane, spec: 50, since: at }],
    runs: async () => [{ run, start: at, merged: [], failed: [] }],
    runHistory: async () => ({ events: started, blocks: [] }),
    refresh: async () => undefined,
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <Build />
      </ProjectData>
    </BridgeProvider>
  )
  return bridge
}

beforeEach(() => {
  useUiStore.setState({ ...initialUiState, tabs: [{ kind: "run", ref: "50" }], activeTab: { kind: "run", ref: "50" } })
})

describe("Build screen (#52)", () => {
  it("replays the run from history, then follows the live stream, showing each block once", async () => {
    let release: (h: RunHistory) => void = () => {}
    const asked: unknown[] = []
    const bridge = renderBuild({
      runHistory: (request) => {
        asked.push(request)
        return new Promise((resolve) => {
          release = resolve
        })
      }
    })
    await waitFor(() => expect(asked).toEqual([{ project: PROJECT, spec: 50, run }]))

    // Live blocks that arrive while history is read: one it also holds, one after it.
    bridge.emit("workerOutput", text(8, 51, "Writing the failing test"))
    bridge.emit("workerOutput", text(9, 51, "The test fails as expected"))
    release({ events: started, blocks: [text(7, 51, "Reading the ticket"), text(8, 51, "Writing the failing test")] })

    const centre = await screen.findByRole("region", { name: "Worker #51" })
    expect(await within(centre).findByText("The test fails as expected")).toBeTruthy()

    // Live after history: a repeat of a seq it has, and a new one.
    bridge.emit("workerOutput", text(9, 51, "The test fails as expected"))
    bridge.emit("workerOutput", { ...text(10, 51, ""), kind: "tool-call", name: "Bash", input: "pnpm test" } as OutputBlock)
    bridge.emit("workerOutput", text(10, 51, "Duplicate of 10"))

    expect(await within(centre).findByText("pnpm test")).toBeTruthy()
    for (const line of ["Reading the ticket", "Writing the failing test", "The test fails as expected"]) {
      expect(within(centre).getAllByText(line)).toHaveLength(1)
    }
    expect(within(centre).queryByText("Duplicate of 10")).toBeNull()
  })

  it("lists the round's workers by state, selects the first running one, and switches on selection", async () => {
    renderBuild({
      runHistory: async () => ({
        events: [
          ...started,
          ev(7, { kind: "round.start", round: 2, tickets: [53] }),
          ev(8, { kind: "worker.failed", ticket: 51, reason: "gate red" })
        ],
        blocks: [text(9, 51, "Work on 51"), text(10, 52, "Work on 52")]
      })
    })
    const workers = await screen.findByRole("navigation", { name: "Workers" })
    expect(within(workers).getByRole("button", { name: /#51.*Failed/ })).toBeTruthy()
    expect(within(workers).getByRole("button", { name: /#53.*Queued/ })).toBeTruthy()

    const centre = await screen.findByRole("region", { name: "Worker #52" })
    expect(within(centre).getByText("issue-52")).toBeTruthy()
    expect(within(centre).getByText("Work on 52")).toBeTruthy()

    fireEvent.click(within(workers).getByRole("button", { name: /#51.*Failed/ }))
    const other = await screen.findByRole("region", { name: "Worker #51" })
    expect(within(other).getByText("Work on 51")).toBeTruthy()
    expect(within(other).queryByText("Work on 52")).toBeNull()
  })

  it("moves the step strip with step.start and step.finish", async () => {
    const bridge = renderBuild()
    const centre = await screen.findByRole("region", { name: "Worker #51" })
    const steps = within(centre).getByRole("list", { name: "Steps" })
    expect(within(steps).getByText("Implement: in progress")).toBeTruthy()
    expect(within(steps).getByText("Review: not started")).toBeTruthy()

    bridge.emit("runEvent", ev(7, { kind: "step.finish", ticket: 51, step: "implement" }))
    bridge.emit("runEvent", ev(8, { kind: "step.start", ticket: 51, step: "review" }))

    expect(await within(steps).findByText("Implement: done")).toBeTruthy()
    expect(within(steps).getByText("Review: in progress")).toBeTruthy()
  })

  it("shows a lane that has never run its round plan", async () => {
    const plan: RoundPlan = {
      goes: [
        {
          ticket: {
            number: 51,
            title: "Worker output as blocks",
            spec: 50,
            open: true,
            labels: [],
            blockedBy: [],
            owner: undefined,
            touches: new Set(["engine:build"])
          },
          priority: { number: 51, chain: 3, unblocks: 4, reason: "unblocks 4, chain of 3" }
        }
      ],
      waits: [
        {
          ticket: {
            number: 52,
            title: "Build screen",
            spec: 50,
            open: true,
            labels: [],
            blockedBy: [],
            owner: undefined,
            touches: new Set(["engine:build"])
          },
          reason: { kind: "touches", clashes: [{ key: "engine:build", ticket: 51 }], sentence: "touches `engine:build` (#51)" }
        }
      ],
      slots: { free: 1, empty: [{ kind: "exhausted", sentence: "frontier exhausted" }] }
    }
    renderBuild({ liveRuns: async () => [], runs: async () => [], buildPlan: async () => plan })

    const section = await screen.findByRole("region", { name: "Round plan" })
    expect(await within(section).findByText("#51 Worker output as blocks")).toBeTruthy()
    expect(within(section).getByText("Unblocks 4, chain of 3")).toBeTruthy()
    expect(within(section).getByText("#52 Build screen")).toBeTruthy()
    expect(within(section).getByText("Shares engine:build with #51")).toBeTruthy()
    expect(within(section).getByText("Nothing else is ready")).toBeTruthy()
  })
})
