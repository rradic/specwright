import { QueryClient } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import type { OutputBlock, RoundPlan, RunEvent, RunHistory } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { activeScreenOf, initialUiState, useUiStore } from "../ui/store"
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
    liveRuns: async () => [{ project: PROJECT, run, lane, spec: 50, since: at, notify: true }],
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

describe("Steering a run and how it ends (#55)", () => {
  const finished = (finish: Record<string, unknown>): RunEvent[] => [
    ...started,
    ev(7, { kind: "worker.merged", ticket: 51, commit: "abc" }),
    ev(8, { kind: "worker.failed", ticket: 52, reason: "gate red" }),
    ev(9, { kind: "run.finish", ...finish })
  ]
  /** The lane's latest run, finished, with no run live. */
  const ended = (finish: Record<string, unknown>, overrides: FakeBridgeImpl = {}) =>
    renderBuild({
      liveRuns: async () => [],
      runHistory: async () => ({ events: finished(finish), blocks: [] }),
      buildPlan: async () => ({ goes: [], waits: [], slots: { free: 2, empty: [] } }),
      ...overrides
    })

  it("Stop run asks first and stops only once confirmed; Stop worker stops at once", async () => {
    const stops: unknown[] = []
    renderBuild({
      stopRun: async (request) => void stops.push(["run", request]),
      stopWorker: async (request) => void stops.push(["worker", request])
    })
    fireEvent.click(await screen.findByRole("button", { name: "Stop run" }))
    const confirm = screen.getByRole("alertdialog", { name: "Stop the run?" })
    expect(stops).toEqual([])
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(stops).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "Stop run" }))
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop run" }))
    await waitFor(() => expect(stops).toEqual([["run", { project: PROJECT, run }]]))

    const centre = screen.getByRole("region", { name: "Worker #51" })
    fireEvent.click(within(centre).getByRole("button", { name: "Stop worker" }))
    await waitFor(() =>
      expect(stops).toEqual([
        ["run", { project: PROJECT, run }],
        ["worker", { project: PROJECT, run, ticket: 51 }]
      ])
    )
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("Take over in chat stops the worker into a take-over and opens its session with the take-over's context (#64)", async () => {
    const asked: unknown[] = []
    renderBuild({
      takeOver: async (request) => {
        asked.push(["takeOver", request])
        return { ticket: 51, branch: "issue-51", worktree: "/w", context: "## Ticket #51" }
      },
      chatStartTakeOver: async (request) => {
        asked.push(["chatStartTakeOver", request])
        return { id: "s-9", project: PROJECT, title: "", permissionMode: "default", created: at, updated: at, takeoverTicket: 51 }
      }
    })
    const centre = await screen.findByRole("region", { name: "Worker #51" })
    fireEvent.click(within(centre).getByRole("button", { name: "Take over in chat" }))

    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-9" }))
    expect(asked).toEqual([
      ["takeOver", { project: PROJECT, spec: 50, run, ticket: 51 }],
      [
        "chatStartTakeOver",
        {
          project: PROJECT,
          ticket: 51,
          spec: 50,
          label: "Take-over of #51",
          context: "## Ticket #51",
          text: "Continue #51 where the worker stopped."
        }
      ]
    ])
  })

  it("offers no take-over while the worker is merging", async () => {
    const bridge = renderBuild()
    await screen.findByRole("region", { name: "Worker #51" })
    expect(screen.getByRole("button", { name: "Take over in chat" })).toBeTruthy()
    bridge.emit("runEvent", ev(8, { kind: "step.start", ticket: 51, step: "merge" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Take over in chat" })).toBeNull())
  })

  it("offers no take-over once the run has ended", async () => {
    ended({ reason: "stopped" })
    await screen.findByRole("region", { name: /^Worker #/ })
    expect(screen.queryByRole("button", { name: "Take over in chat" })).toBeNull()
  })

  it("disables the instruction field with the reason: worker not running, merging, run ended", async () => {
    const bridge = renderBuild({
      runHistory: async () => ({
        events: [...started, ev(7, { kind: "round.start", round: 2, tickets: [53] })],
        blocks: []
      })
    })
    const workers = await screen.findByRole("navigation", { name: "Workers" })
    let field = within(await screen.findByRole("region", { name: "Worker #51" })).getByRole("textbox", { name: "Instruction for #51" })
    expect((field as HTMLTextAreaElement).disabled).toBe(false)

    fireEvent.click(within(workers).getByRole("button", { name: /#53/ }))
    const queued = await screen.findByRole("region", { name: "Worker #53" })
    field = within(queued).getByRole("textbox", { name: "Instruction for #53" })
    expect((field as HTMLTextAreaElement).disabled).toBe(true)
    const reason = within(queued).getByText("#53 isn't running, so nothing would read it.")
    expect(field.getAttribute("aria-describedby")).toBe(reason.id)

    fireEvent.click(within(workers).getByRole("button", { name: /#52/ }))
    bridge.emit("runEvent", ev(7, { kind: "step.finish", ticket: 52, step: "implement" }))
    bridge.emit("runEvent", ev(8, { kind: "step.start", ticket: 52, step: "merge" }))
    const merging = await screen.findByRole("region", { name: "Worker #52" })
    expect(await within(merging).findByText("#52 is merging; an instruction can't reach it now.")).toBeTruthy()
    expect((within(merging).getByRole("textbox", { name: "Instruction for #52" }) as HTMLTextAreaElement).disabled).toBe(true)

    bridge.emit("runEvent", ev(9, { kind: "run.finish", reason: "stopped" }))
    expect(await within(merging).findByText("The run has ended.")).toBeTruthy()
  })

  it("shows a sent instruction queued, then delivered at its step or dropped", async () => {
    const sent: unknown[] = []
    const bridge = renderBuild({ instruct: async (request) => void sent.push(request) })
    const centre = await screen.findByRole("region", { name: "Worker #51" })
    const send = (text: string) => {
      fireEvent.change(within(centre).getByRole("textbox", { name: "Instruction for #51" }), { target: { value: text } })
      fireEvent.click(within(centre).getByRole("button", { name: "Send" }))
    }
    send("Use the fake clock")
    await waitFor(() => expect(sent).toEqual([{ project: PROJECT, run, ticket: 51, text: "Use the fake clock" }]))
    send("Rename it")
    const first = await within(centre).findByRole("article", { name: "Instruction: Use the fake clock" })
    expect(within(first).getByText("Queued")).toBeTruthy()
    expect(within(centre).getByRole("textbox", { name: "Instruction for #51" })).toHaveProperty("value", "")

    const block = (text: string) => within(centre).getByRole("article", { name: `Instruction: ${text}` })
    bridge.emit("runEvent", ev(7, { kind: "instruction.delivered", ticket: 51, text: "Use the fake clock", step: "implement" }))
    await waitFor(() => expect(within(block("Use the fake clock")).getByText("Delivered at Implement")).toBeTruthy())
    expect(within(block("Rename it")).getByText("Queued")).toBeTruthy()

    bridge.emit("runEvent", ev(8, { kind: "instruction.dropped", ticket: 51, text: "Rename it" }))
    await waitFor(() => expect(within(block("Rename it")).getByText("Dropped: the worker finished first")).toBeTruthy())
    expect(within(centre).queryByText("Queued")).toBeNull()
  })

  it("done: links the lane's PR", async () => {
    const opened: string[] = []
    ended({ reason: "done", pr: "https://github.com/acme/shop/pull/4" }, { openPullRequest: async (url) => void opened.push(url) })
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("Done: every ticket is merged.")).toBeTruthy()
    fireEvent.click(within(banner).getByRole("button", { name: "Open the PR" }))
    await waitFor(() => expect(opened).toEqual(["https://github.com/acme/shop/pull/4"]))
  })

  it("nothing-ready: says why the rest wait", async () => {
    ended({ reason: "nothing-ready" })
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("Nothing else can start.")).toBeTruthy()
    expect(within(banner).getByText("#52 failed: gate red")).toBeTruthy()
  })

  it("nothing-ready: names each waiting ticket with its blockers", async () => {
    const waiting = [{ ticket: { number: 60 }, reasons: [{ kind: "blocked", blockers: [52], sentence: "blocked by #52" }] }]
    ended(
      { reason: "nothing-ready" },
      { buildPlan: (async () => ({ goes: [], waits: [], slots: { free: 2, empty: [] }, waiting })) as never }
    )
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(await within(banner).findByText(/#60.*blocked by #52/)).toBeTruthy()
  })

  it("round-cap and stopped: Build again starts a new run", async () => {
    const starts: unknown[] = []
    ended(
      { reason: "round-cap" },
      {
        start: async (request) => {
          starts.push(request)
          return { ok: true, run: "next" }
        }
      }
    )
    let banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("The run reached its round limit.")).toBeTruthy()
    fireEvent.click(within(banner).getByRole("button", { name: "Build again" }))
    await waitFor(() => expect(starts).toEqual([{ project: PROJECT, spec: 50 }]))

    cleanup()
    ended({ reason: "stopped" }, { start: async () => ({ ok: false, reason: "A run is active on spec-50" }) })
    banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("Stopped by you.")).toBeTruthy()
    fireEvent.click(within(banner).getByRole("button", { name: "Build again" }))
    expect(await within(banner).findByText("Couldn't start: A run is active on spec-50")).toBeTruthy()
  })

  it("rate-limited: Build again is disabled until the limit lifts, and says until when", async () => {
    const until = new Date(Date.now() + 60 * 60_000)
    const hhmm = `${String(until.getHours()).padStart(2, "0")}:${String(until.getMinutes()).padStart(2, "0")}`
    ended({ reason: "rate-limited", message: "GitHub's rate limit holds requests.", until: until.toISOString() })
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText(`Rate limited until ${hhmm}.`)).toBeTruthy()
    expect((within(banner).getByRole("button", { name: "Build again" }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(banner).getByText(`GitHub holds requests until ${hhmm}.`)).toBeTruthy()
  })

  it("lane-conflict: the message, and Open terminal opens a shell in the project's root with the conflict's merge prepared, not run (#68)", async () => {
    const opened: unknown[] = []
    ended(
      { reason: "lane-conflict", message: "main conflicts with spec-50-build in a.ts" },
      {
        overview: async () => ({ source: "github", base: "main", specs: [] }),
        shellOpen: async (request) => {
          opened.push(request)
          return { id: "shell-1", number: 1, output: "", end: 0, prepared: request.prepared ?? "" }
        }
      }
    )
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("main conflicts with spec-50-build in a.ts")).toBeTruthy()
    fireEvent.click(within(banner).getByRole("button", { name: "Open terminal" }))
    await waitFor(() =>
      expect(opened).toEqual([
        expect.objectContaining({ project: PROJECT, prepared: "git merge-tree --write-tree --name-only spec-50-build main" })
      ])
    )
    // The Build tab now shows the Chat screen, whose terminal panel holds the new shell.
    await waitFor(() => expect(activeScreenOf(useUiStore.getState())).toBe("chat"))
  })

  it("error: the message, with a place for Open log", async () => {
    ended({ reason: "error", message: "The preflight gate is red" })
    const banner = await screen.findByRole("status", { name: "Run ended" })
    expect(within(banner).getByText("The preflight gate is red")).toBeTruthy()
    expect(banner.querySelector('[data-slot="open-log"]')).toBeTruthy()
  })

  it("lists the lane's past runs collapsed, and expanding one shows its rounds and workers", async () => {
    const past = "2026-12-12T09-00-00Z"
    const pastStart = new Date(2026, 11, 12, 9, 0)
    const pastEnd = new Date(2026, 11, 12, 9, 12, 30)
    const asked: unknown[] = []
    renderBuild({
      runs: async () => [
        { run, start: at, merged: [], failed: [] },
        { run: past, start: pastStart.toISOString(), end: pastEnd.toISOString(), reason: "nothing-ready", merged: [41, 42], failed: [43] }
      ],
      runHistory: async (request) => {
        asked.push(request.run)
        if (request.run === run) return { events: started, blocks: [] }
        return {
          events: [
            { run: past, lane, at, seq: 1, kind: "round.start", round: 1, tickets: [41, 43] },
            { run: past, lane, at, seq: 2, kind: "worker.start", ticket: 41 },
            { run: past, lane, at, seq: 3, kind: "worker.merged", ticket: 41, commit: "abc" },
            { run: past, lane, at, seq: 4, kind: "worker.failed", ticket: 43, reason: "gate red" }
          ] as RunEvent[],
          blocks: []
        }
      }
    })
    const list = await screen.findByRole("region", { name: "Past runs" })
    const toggle = within(list).getByRole("button", { name: /Dec 12, 09:00/ })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(toggle.textContent).toContain("12 min")
    expect(toggle.textContent).toContain("Nothing ready")
    expect(toggle.textContent).toContain("Merged #41, #42")
    expect(toggle.textContent).toContain("Failed #43")
    expect(asked).not.toContain(past)

    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(await within(list).findByText("Round 1")).toBeTruthy()
    expect(within(list).getByText("#41, Done")).toBeTruthy()
    expect(within(list).getByText("#43, Failed")).toBeTruthy()
  })
})

describe("The run log (#53)", () => {
  const recorded = {
    events: [
      ...started,
      ev(7, { kind: "lock.takeover", previous: "2026-12-12T09-00-00Z", pid: 4242 }),
      ev(9, { kind: "gate.result", gate: "merge", passed: true }),
      ev(10, { kind: "worker.merged", ticket: 51, commit: "abc1234def" }),
      ev(12, { kind: "worker.failed", ticket: 52, reason: "gate red" }),
      ev(13, { kind: "gate.result", gate: "lane-end", passed: false }),
      ev(14, { kind: "run.finish", reason: "error", message: "The sandbox died" })
    ],
    blocks: [
      text(8, 51, "Writing the failing test"),
      { ...text(11, 52, ""), kind: "gate-output", role: "gate", chunk: "$ pnpm test\n1 failed" } as OutputBlock,
      { ...text(15, 52, ""), kind: "tool-call", name: "Bash", input: "git status" } as OutputBlock
    ]
  }

  const messages = (log: HTMLElement) =>
    within(log)
      .queryAllByRole("listitem")
      .map((li) => li.getAttribute("data-message"))

  it("shows each filter's lines for a recorded run, and Only selected worker narrows them", async () => {
    renderBuild({ liveRuns: async () => [], runHistory: async () => recorded })
    const log = await screen.findByRole("region", { name: "Run log" })
    await waitFor(() => expect(messages(log)).toHaveLength(recorded.events.length + recorded.blocks.length))
    const first = within(log).getAllByRole("listitem")[0]
    expect(first?.textContent).toContain("Run")
    expect(within(log).queryByText("Live")).toBeNull()

    const pick = (name: string) => fireEvent.click(within(log).getByRole("button", { name }))
    pick("Agent")
    expect(messages(log)).toEqual(["Writing the failing test", "Bash git status"])
    pick("Git")
    expect(messages(log)).toEqual(["Took over the lane from run 2026-12-12T09-00-00Z, whose process 4242 had died", "Merged abc1234"])
    pick("Tests")
    expect(messages(log)).toEqual(["Merge gate passed", "$ pnpm test", "Lane-end gate failed"])
    pick("Errors")
    expect(messages(log)).toEqual(["Failed: gate red", "Lane-end gate failed", "Run ended: Error. The sandbox died"])
    expect(within(log).getByRole("button", { name: "Errors" }).getAttribute("aria-pressed")).toBe("true")

    // None runs, so the last round's first worker, #51, is selected; then #52.
    fireEvent.click(within(log).getByRole("checkbox", { name: "Only selected worker" }))
    expect(messages(log)).toEqual([])
    pick("All")
    expect(messages(log)).toEqual(["Worker started", "Implement started", "Writing the failing test", "Merged abc1234"])
    const workers = screen.getByRole("navigation", { name: "Workers" })
    fireEvent.click(within(workers).getByRole("button", { name: /#52/ }))
    expect(messages(log)).toEqual(["Worker started", "Implement started", "$ pnpm test", "Failed: gate red", "Bash git status"])
  })

  it("opens on a red gate's output from Problems: its worker selected and the Tests filter on (#67)", async () => {
    useUiStore.getState().openGateOutput({ spec: 50, run, ticket: 52 })
    renderBuild({ liveRuns: async () => [], runHistory: async () => recorded })
    const log = await screen.findByRole("region", { name: "Run log" })
    expect(await screen.findByRole("region", { name: "Worker #52" })).toBeTruthy()
    expect(within(log).getByRole("button", { name: "Tests" }).getAttribute("aria-pressed")).toBe("true")
    await waitFor(() => expect(messages(log)).toEqual(["Merge gate passed", "$ pnpm test", "Lane-end gate failed"]))
    expect(useUiStore.getState().buildFocus).toBeUndefined()
  })

  it("applies a red gate's click when the run is already on screen (#67)", async () => {
    renderBuild({ liveRuns: async () => [], runHistory: async () => recorded })
    const log = await screen.findByRole("region", { name: "Run log" })
    act(() => useUiStore.getState().openGateOutput({ spec: 50, run, ticket: 52 }))
    await waitFor(() => expect(within(log).getByRole("button", { name: "Tests" }).getAttribute("aria-pressed")).toBe("true"))
    expect(await screen.findByRole("region", { name: "Worker #52" })).toBeTruthy()
  })

  it("marks a live run as live", async () => {
    renderBuild()
    const log = await screen.findByRole("region", { name: "Run log" })
    expect(within(log).getByText("Live")).toBeTruthy()
  })

  it("Export .log asks where to save, then exports the run to the chosen path", async () => {
    const asked: unknown[] = []
    renderBuild({
      runHistory: async () => recorded,
      chooseSavePath: async (request) => {
        asked.push(["chooseSavePath", request])
        return "/home/me/run.log"
      },
      exportRun: async (request) => {
        asked.push(["exportRun", request])
      }
    })
    const log = await screen.findByRole("region", { name: "Run log" })
    fireEvent.click(within(log).getByRole("button", { name: "Export .log" }))
    expect(await within(log).findByText("Saved to /home/me/run.log")).toBeTruthy()
    expect(asked).toEqual([
      ["chooseSavePath", { name: `${lane}-${run}.log` }],
      ["exportRun", { project: PROJECT, spec: 50, run, path: "/home/me/run.log" }]
    ])
  })

  it("exports nothing when the save dialog is cancelled", async () => {
    const exported: unknown[] = []
    renderBuild({
      chooseSavePath: async () => null,
      exportRun: async (request) => {
        exported.push(request)
      }
    })
    const log = await screen.findByRole("region", { name: "Run log" })
    fireEvent.click(within(log).getByRole("button", { name: "Export .log" }))
    await waitFor(() => expect(within(log).getByRole("button", { name: "Export .log" })).toBeTruthy())
    expect(exported).toEqual([])
  })
})
