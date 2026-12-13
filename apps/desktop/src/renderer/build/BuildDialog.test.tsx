import type { Ticket } from "@specwright/core"
import { QueryClient } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { CredentialSummary, ProjectSettingsView, RoundPlan, SandboxStatus } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { activeScreenOf, initialUiState, useUiStore } from "../ui/store"
import { Build } from "./Build"
import { BuildSpec } from "./BuildDialog"

const PROJECT = "/work/shop"
const at = "2026-12-13T10:00:00.000Z"
const run = "2026-12-13T10-00-00Z"

const ticket = (number: number, title: string, touches?: string[]): Ticket => ({
  number,
  title,
  spec: 50,
  open: true,
  labels: ["ticket", "ready-for-agent"],
  blockedBy: [],
  owner: undefined,
  touches: touches && new Set(touches)
})

/** A plan as core's `planRound` and the frontier would give it: one goes, one waits on a Touches clash, one is blocked. */
const PLAN: RoundPlan = {
  goes: [
    { ticket: ticket(51, "Run log", ["desktop:build"]), priority: { number: 51, unblocks: 4, chain: 3, reason: "unblocks 4, chain of 3" } }
  ],
  waits: [
    {
      ticket: ticket(52, "Export", ["desktop:build"]),
      reason: { kind: "touches", clashes: [{ key: "desktop:build", ticket: 51 }], sentence: "touches desktop:build like #51" }
    }
  ],
  waiting: [{ ticket: ticket(53, "Banner"), reasons: [{ kind: "blocked", blockers: [51], sentence: "Blocked by #51" }] }],
  slots: { free: 1, empty: [{ kind: "touches", tickets: [51], sentence: "the rest touch what #51 touches" }] }
}

const RUNNING: SandboxStatus = { runtime: "docker", state: "running", image: { tag: "specwright/shop:1", state: "built" } }
const CLAUDE: CredentialSummary = { kind: "claude", label: "oauthToken", lastFour: "1111" }
const GITHUB: CredentialSummary = { kind: "github", label: "octo", lastFour: "2222" }

const settings = (pr: "github" | "none"): ProjectSettingsView => ({
  questions: [
    { id: "pr", options: [{ value: "github" }, { value: "none" }], recommended: "github", reason: { kind: "noGithubRemote" }, answer: pr }
  ],
  settled: { maxParallel: 2, readyBy: "human", models: { implementer: "opus", reviewer: "opus", fixer: "opus" } },
  models: ["opus"],
  readyBy: ["human"]
})

/** A lane that never ran, ready on every check, with `PLAN`; `overrides` change one thing. */
function renderBuild(overrides: FakeBridgeImpl = {}) {
  const bridge = createFakeBridge({
    runs: async () => [],
    buildPlan: async () => PLAN,
    overview: async () => ({
      source: "github",
      base: "main",
      specs: [{ number: 50, title: "Build, chat and terminal", tickets: 3, open: true }]
    }),
    sandboxStatus: async () => RUNNING,
    credentials: async () => [CLAUDE, GITHUB],
    projectSettings: async () => ({ ok: true, view: settings("github") }),
    refresh: async () => undefined,
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Build />
      </ProjectData>
    </BridgeProvider>
  )
  return bridge
}

async function openDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Build spec #50…" }))
  return screen.findByRole("dialog", { name: "Build spec #50 · Build, chat and terminal" })
}

const startButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Build in background" }) as HTMLButtonElement

beforeEach(() => {
  useUiStore.setState({ ...initialUiState, tabs: [{ kind: "run", ref: "50" }], activeTab: { kind: "run", ref: "50" } })
})
afterEach(cleanup)

describe("Build spec N… dialog (#54)", () => {
  it("shows what goes now, what waits and why each empty slot stays empty, from the round plan", async () => {
    renderBuild()
    const dialog = await openDialog()

    const goes = within(dialog).getByRole("list", { name: "Goes now" })
    expect(within(goes).getByText("#51 Run log")).toBeTruthy()
    expect(within(goes).getByText("Touches desktop:build")).toBeTruthy()
    expect(within(goes).getByText("Unblocks 4, chain of 3")).toBeTruthy()

    const waits = within(dialog).getByRole("list", { name: "Waits" })
    expect(within(waits).getByText("#52 Export")).toBeTruthy()
    expect(within(waits).getByText("Shares desktop:build with #51")).toBeTruthy()
    expect(within(waits).getByText("#53 Banner")).toBeTruthy()
    expect(within(waits).getByText("Blocked by #51")).toBeTruthy()

    const slots = within(dialog).getByRole("list", { name: "Empty slots: 1" })
    expect(within(slots).getByText("The rest share Touches with #51")).toBeTruthy()

    // Ready on every check: the primary button can start the run, and nothing names a command or agent options.
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false))
    expect(within(dialog).queryByText(/sandcastle|parallel|model/i)).toBeNull()
  })

  it.each<[string, FakeBridgeImpl, string, string]>([
    [
      "the sandbox isn't running",
      { sandboxStatus: async () => ({ runtime: "docker", state: "notRunning" }) },
      "Docker is installed but not running.",
      "Start Docker"
    ],
    [
      "the image is out of date",
      { sandboxStatus: async () => ({ ...RUNNING, image: { tag: "specwright/shop:1", state: "stale" } }) },
      "Docker is running. The Dockerfile changed since the image was built.",
      "Rebuild image"
    ],
    [
      "the image isn't built",
      { sandboxStatus: async () => ({ ...RUNNING, image: { tag: "specwright/shop:1", state: "missing" } }) },
      "Docker is running. The image for the current Dockerfile isn't built yet.",
      "Build image"
    ],
    ["there is no Claude credential", { credentials: async () => [GITHUB] }, "No Claude credential for builds.", "Connect"],
    [
      "there is no GitHub account and the lane opens a PR on GitHub",
      { credentials: async () => [CLAUDE] },
      "No GitHub account connected.",
      "Connect"
    ],
    [
      "the GitHub account needs reconnecting",
      { credentials: async () => [CLAUDE, { ...GITHUB, reconnect: true }] },
      "The GitHub account needs reconnecting.",
      "Connect"
    ]
  ])("when %s, disables Build in background with the reason and offers the fix", async (_, override, reason, action) => {
    renderBuild(override)
    const dialog = await openDialog()
    const readiness = within(dialog).getByRole("list", { name: "Ready to build" })

    await waitFor(() =>
      expect(within(dialog).getByText(reason, { selector: `#${startButton(dialog).getAttribute("aria-describedby")}` })).toBeTruthy()
    )
    expect(startButton(dialog).disabled).toBe(true)
    expect(within(readiness).getByRole("button", { name: action })).toBeTruthy()
  })

  it("doesn't ask for GitHub when the lane opens no PR there", async () => {
    renderBuild({ credentials: async () => [CLAUDE], projectSettings: async () => ({ ok: true, view: settings("none") }) })
    const dialog = await openDialog()
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false))
  })

  it("Connect opens Settings", async () => {
    renderBuild({ credentials: async () => [GITHUB] })
    const dialog = await openDialog()
    fireEvent.click(await within(dialog).findByRole("button", { name: "Connect" }))
    expect(activeScreenOf(useUiStore.getState())).toBe("settings")
  })

  it("says nothing can start now, with why each ticket waits, and disables the button with it", async () => {
    renderBuild({ buildPlan: async () => ({ goes: [], waits: [], waiting: PLAN.waiting, slots: { free: 2, empty: [] } }) })
    const dialog = await openDialog()

    expect(await within(dialog).findByText("#53 Banner")).toBeTruthy()
    expect(within(dialog).getByText("Blocked by #51")).toBeTruthy()
    const reason = within(dialog).getByText("Nothing can start now.", {
      selector: `#${startButton(dialog).getAttribute("aria-describedby")}`
    })
    expect(reason).toBeTruthy()
    expect(startButton(dialog).disabled).toBe(true)
  })

  it("says every ticket is done and the lane is ready for its PR, and disables the button with it", async () => {
    renderBuild({
      buildPlan: async () => ({
        goes: [],
        waits: [],
        waiting: [],
        slots: { free: 2, empty: [{ kind: "exhausted", sentence: "frontier exhausted" }] }
      })
    })
    const dialog = await openDialog()

    await waitFor(() =>
      expect(
        within(dialog).getByText("All tickets done, the lane is ready for its PR.", {
          selector: `#${startButton(dialog).getAttribute("aria-describedby")}`
        })
      ).toBeTruthy()
    )
    expect(startButton(dialog).disabled).toBe(true)
    expect(within(dialog).queryByRole("list", { name: "Goes now" })).toBeNull()
  })

  it("starts the run with the Notify choice, then opens the lane's Build tab", async () => {
    useUiStore.setState({ screens: { "run:50": "overview" } })
    const asked: unknown[] = []
    renderBuild({
      start: async (request) => {
        asked.push(request)
        return { ok: true, run }
      }
    })
    const dialog = await openDialog()
    const notify = within(dialog).getByRole("checkbox", { name: "Notify me when the run ends or a ticket fails" }) as HTMLInputElement
    expect(notify.checked).toBe(true)
    fireEvent.click(notify)
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false))
    fireEvent.click(startButton(dialog))

    await waitFor(() => expect(asked).toEqual([{ project: PROJECT, spec: 50, notify: false }]))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const ui = useUiStore.getState()
    expect(ui.activeTab).toEqual({ kind: "run", ref: "50" })
    expect(activeScreenOf(ui)).toBe("build")
  })

  it("keeps the dialog open with the engine's reason when it refuses to start", async () => {
    renderBuild({ start: async () => ({ ok: false, reason: "No git user.name" }) })
    const dialog = await openDialog()
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false))
    fireEvent.click(startButton(dialog))
    expect(await within(dialog).findByText("Couldn't start the run: No git user.name")).toBeTruthy()
  })

  it("a failed settings read is a failed check that disables the button", async () => {
    renderBuild({
      projectSettings: async () => {
        throw new Error("no settings")
      }
    })
    const dialog = await openDialog()
    expect(await within(dialog).findAllByText("Couldn't read the project settings: no settings")).not.toHaveLength(0)
    expect(startButton(dialog).disabled).toBe(true)
  })

  it("Build says why it is disabled when the live runs can't be read", async () => {
    const bridge = createFakeBridge({
      liveRuns: async () => {
        throw new Error("offline")
      }
    })
    render(
      <BridgeProvider bridge={bridge}>
        <ProjectData project={PROJECT} client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <BuildSpec spec={50} />
        </ProjectData>
      </BridgeProvider>
    )
    expect(await screen.findByText("Couldn't check for a live run: offline")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Build spec #50…" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("Cancel closes the dialog without starting", async () => {
    renderBuild()
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("on the Build tab, Build is disabled with the reason while a run is live on the lane", async () => {
    renderBuild({
      liveRuns: async () => [{ project: PROJECT, run, lane: "spec-50-build", spec: 50, since: at, notify: true }],
      runs: async () => [{ run, start: at, merged: [], failed: [] }],
      runHistory: async () => ({ events: [{ kind: "run.start", run, lane: "spec-50-build", at, seq: 1, spec: 50 }], blocks: [] })
    })
    const build = (await screen.findByRole("button", { name: "Build spec #50…" })) as HTMLButtonElement
    expect(build.disabled).toBe(true)
    expect(screen.getByText("A run is active on spec-50-build.", { selector: `#${build.getAttribute("aria-describedby")}` })).toBeTruthy()
  })

  it("on the Build tab of a finished run, Build opens the dialog", async () => {
    renderBuild({
      runs: async () => [{ run, start: at, end: at, reason: "round-cap", merged: [], failed: [] }],
      runHistory: async () => ({
        events: [
          { kind: "run.start", run, lane: "spec-50-build", at, seq: 1, spec: 50 },
          { kind: "run.finish", run, lane: "spec-50-build", at, seq: 2, reason: "round-cap" }
        ],
        blocks: []
      })
    })
    expect(await openDialog()).toBeTruthy()
  })
})
