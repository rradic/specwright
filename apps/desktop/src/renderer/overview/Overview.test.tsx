import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { Prerequisite, ProjectOverview } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { Overview } from "./Overview"

const PROJECT = "/repos/app"

const OVERVIEW: ProjectOverview = {
  source: "github",
  base: "main",
  specs: [
    { number: 19, title: "Spec: GitHub tracker and build engine", open: false, tickets: 12 },
    { number: 35, title: "Spec: Desktop shell and onboarding", open: true, tickets: 1 }
  ]
}

/** A fake bridge serving `overview` for the project, counting the calls it gets. */
function fake(overrides: FakeBridgeImpl = {}) {
  const calls = { overview: [] as string[], refresh: [] as string[], pause: [] as string[], resume: [] as string[] }
  const bridge = createFakeBridge({
    overview: async (path) => {
      calls.overview.push(path)
      return OVERVIEW
    },
    refresh: async (path) => {
      calls.refresh.push(path)
      return undefined
    },
    pausePolling: async (path) => {
      calls.pause.push(path)
      return undefined
    },
    resumePolling: async (path) => {
      calls.resume.push(path)
      return undefined
    },
    gitPrerequisites: async () => [],
    ...overrides
  })
  return { bridge, calls }
}

function renderOverview(bridge: FakeBridge) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={client}>
        <Overview />
      </ProjectData>
    </BridgeProvider>
  )
}

const rows = (list: HTMLElement) =>
  within(list)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent)
    )

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state })
  fireEvent(document, new Event("visibilitychange"))
}

describe("Overview", () => {
  it("shows the source and base, and each spec with its ticket count and whether it is open", async () => {
    const { bridge, calls } = fake()
    renderOverview(bridge)

    const list = await screen.findByRole("table", { name: "Specs" })
    expect(rows(list)).toEqual([
      ["#19", "Spec: GitHub tracker and build engine", "12", "Closed"],
      ["#35", "Spec: Desktop shell and onboarding", "1", "Open"]
    ])
    expect(screen.getByText("2 specs, 1 open")).toBeTruthy()
    expect(screen.getByText("GitHub")).toBeTruthy()
    expect(screen.getByText("main")).toBeTruthy()
    expect(calls.overview).toEqual([PROJECT])
  })

  it("takes a change the engine pushes straight into the list, without asking again", async () => {
    const { bridge, calls } = fake()
    renderOverview(bridge)
    await screen.findByRole("table", { name: "Specs" })

    act(() =>
      bridge.emit("overviewUpdated", {
        ok: true,
        overview: { ...OVERVIEW, specs: [...OVERVIEW.specs, { number: 40, title: "Spec: Build screen", open: true, tickets: 0 }] }
      })
    )

    expect(await screen.findByText("3 specs, 2 open")).toBeTruthy()
    expect(rows(screen.getByRole("table", { name: "Specs" })).at(-1)).toEqual(["#40", "Spec: Build screen", "0", "Open"])
    expect(calls.overview).toEqual([PROJECT])
  })

  it("shows the reason an engine error crossed the bridge with, instead of an empty list", async () => {
    const { bridge } = fake({
      overview: async () => {
        throw new Error("No GitHub account is connected, so acme/app's issues can't be read.")
      }
    })
    renderOverview(bridge)

    expect(await screen.findByText("No GitHub account is connected, so acme/app's issues can't be read.")).toBeTruthy()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("shows the reason a pushed change failed with", async () => {
    const { bridge } = fake()
    renderOverview(bridge)
    await screen.findByRole("table", { name: "Specs" })

    act(() => bridge.emit("overviewUpdated", { ok: false, reason: "Can't read /repos/app/specs: EACCES" }))

    expect(await screen.findByText("Can't read /repos/app/specs: EACCES")).toBeTruthy()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("refreshes when the window gets focus and pauses polling while it is hidden", async () => {
    const { bridge, calls } = fake()
    renderOverview(bridge)
    await screen.findByRole("table", { name: "Specs" })

    fireEvent.focus(window)
    setVisibility("hidden")
    setVisibility("visible")

    await expect.poll(() => calls.resume).toEqual([PROJECT])
    expect(calls.refresh).toEqual([PROJECT])
    expect(calls.pause).toEqual([PROJECT])
  })

  it("says nothing can build while the repository has no commits, until Create initial commit makes one", async () => {
    let missing: Prerequisite[] = ["commits"]
    const committed: string[] = []
    const { bridge } = fake({
      gitPrerequisites: async () => missing,
      createInitialCommit: async (path) => {
        committed.push(path)
        missing = []
        return undefined
      }
    })
    renderOverview(bridge)

    const blocked = await screen.findByRole("region", { name: "Nothing can build yet" })
    expect(within(blocked).getByText("The repository has no commits, and a lane branches from the base's first commit.")).toBeTruthy()
    // The specs still show; only building waits for the commit.
    expect(await screen.findByRole("table", { name: "Specs" })).toBeTruthy()

    fireEvent.click(within(blocked).getByRole("button", { name: "Create initial commit" }))

    await waitFor(() => expect(screen.queryByRole("region", { name: "Nothing can build yet" })).toBeNull())
    expect(committed).toEqual([PROJECT])
  })

  it("keeps the reason and says why when the initial commit fails", async () => {
    const { bridge } = fake({
      gitPrerequisites: async () => ["commits"],
      createInitialCommit: async () => {
        throw new Error("Author identity unknown")
      }
    })
    renderOverview(bridge)

    const blocked = await screen.findByRole("region", { name: "Nothing can build yet" })
    fireEvent.click(within(blocked).getByRole("button", { name: "Create initial commit" }))

    expect((await within(blocked).findByRole("alert")).textContent).toBe("The initial commit failed: Author identity unknown")
    expect(screen.getByRole("region", { name: "Nothing can build yet" })).toBeTruthy()
  })

  it("offers no commit while the identity is missing, and points to the identity first", async () => {
    const { bridge } = fake({ gitPrerequisites: async () => ["identity", "commits"] })
    renderOverview(bridge)

    const blocked = await screen.findByRole("region", { name: "Nothing can build yet" })
    expect(within(blocked).queryByRole("button", { name: "Create initial commit" })).toBeNull()
    expect(within(blocked).getByText("Set the git identity first; the initial commit is made under it.")).toBeTruthy()
  })

  it("shows nothing about git for a repository ready to build", async () => {
    const { bridge } = fake()
    renderOverview(bridge)
    await screen.findByRole("table", { name: "Specs" })

    expect(screen.queryByRole("region", { name: "Nothing can build yet" })).toBeNull()
  })
})
