import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { ProjectTabs } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { ProjectWindow } from "../projects/ProjectWindow"
import type { ScreenDefinition } from "../screens/registry"

const Icon = () => <svg aria-hidden="true" />
const screens: ScreenDefinition[] = [
  { id: "overview", label: "screen.overview", icon: Icon, component: () => <p>Overview body</p> },
  { id: "chat", label: "screen.chat", icon: Icon, component: () => <p>Chat body</p> }
]

let queryClient: QueryClient

function renderWindow(saved: ProjectTabs, overrides: FakeBridgeImpl = {}) {
  queryClient = new QueryClient()
  const saves: ProjectTabs[] = []
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "shop", source: "github" }),
    overview: async () => ({
      source: "github",
      base: "main",
      specs: [
        { number: 35, title: "Desktop shell", open: true, tickets: 12, lane: "spec-35-desktop-shell" },
        { number: 12, title: "Ticket graph", open: false, tickets: 4, lane: "spec-12-ticket-graph" }
      ]
    }),
    tabs: async () => saved,
    saveTabs: async ({ tabs }) => {
      saves.push(tabs)
      return undefined
    },
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project="/work/shop" client={queryClient}>
        <ProjectWindow project="/work/shop" screens={screens} />
      </ProjectData>
    </BridgeProvider>
  )
  return { saves, bridge }
}

const tabsNav = () => screen.getByRole("navigation", { name: "Tabs" })
const activity = () => screen.getByRole("navigation", { name: "Screens" })
const statusBar = () => screen.getByRole("contentinfo", { name: "Status" })

describe("Tabs", () => {
  it("opens a spec in a new tab through the picker, switches screens on it, and closes it", async () => {
    const { saves } = renderWindow({ tabs: [] })

    fireEvent.click(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("button", { name: "Open a spec in a new tab" })
    )
    const picker = await screen.findByRole("dialog", { name: "Open a spec" })
    fireEvent.click(await within(picker).findByRole("button", { name: /#35 Desktop shell/ }))

    const tab = await within(tabsNav()).findByRole("tab", { name: "#35 Desktop shell, Open" })
    expect(tab.getAttribute("aria-selected")).toBe("true")
    expect(screen.queryByRole("dialog", { name: "Open a spec" })).toBeNull()
    expect(await within(statusBar()).findByText("spec-35-desktop-shell")).toBeTruthy()
    await waitFor(() => expect(saves.at(-1)).toEqual({ tabs: [{ kind: "spec", ref: "35" }], active: { kind: "spec", ref: "35" } }))

    expect(screen.getByText("Overview body")).toBeTruthy()
    fireEvent.click(within(activity()).getByRole("button", { name: "Chat, specs and artifacts" }))
    expect(screen.getByText("Chat body")).toBeTruthy()
    expect(within(activity()).getByRole("button", { name: "Chat, specs and artifacts" }).getAttribute("aria-pressed")).toBe("true")

    fireEvent.click(within(tabsNav()).getByRole("button", { name: "Close #35 Desktop shell" }))
    expect(within(tabsNav()).queryByRole("tab")).toBeNull()
    expect(within(statusBar()).queryByText("spec-35-desktop-shell")).toBeNull()
    expect(screen.getByText("Overview body")).toBeTruthy()
    await waitFor(() => expect(saves.at(-1)).toEqual({ tabs: [] }))
  })

  it("restores the project's saved tabs with the active one, each dot labelled by its spec's state", async () => {
    renderWindow({
      tabs: [
        { kind: "spec", ref: "35" },
        { kind: "spec", ref: "12" }
      ],
      active: { kind: "spec", ref: "12" }
    })

    const closed = await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("tab", {
      name: "#12 Ticket graph, Closed"
    })
    expect(closed.getAttribute("aria-selected")).toBe("true")
    expect(within(tabsNav()).getByRole("tab", { name: "#35 Desktop shell, Open" }).getAttribute("aria-selected")).toBe("false")
    expect(await within(statusBar()).findByText("spec-12-ticket-graph")).toBeTruthy()
  })

  it("puts the saved tabs back with a notice when saving them fails", async () => {
    renderWindow(
      { tabs: [{ kind: "spec", ref: "12" }], active: { kind: "spec", ref: "12" } },
      { saveTabs: async () => Promise.reject(new Error("disk full")) }
    )

    fireEvent.click(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("button", { name: "Close #12 Ticket graph" })
    )

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Tabs not saved: disk full")
    expect(await within(tabsNav()).findByRole("tab", { name: "#12 Ticket graph, Closed" })).toBeTruthy()
  })

  it("rolls back to the tabs on screen when saving and re-reading both fail", async () => {
    let reads = 0
    renderWindow(
      { tabs: [{ kind: "spec", ref: "12" }], active: { kind: "spec", ref: "12" } },
      {
        tabs: async () => {
          if (reads++ === 0) return { tabs: [{ kind: "spec", ref: "12" }], active: { kind: "spec", ref: "12" } }
          throw new Error("unreadable")
        },
        saveTabs: async () => Promise.reject(new Error("disk full"))
      }
    )

    fireEvent.click(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("button", { name: "Close #12 Ticket graph" })
    )

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Tabs not saved: disk full")
    expect(await within(tabsNav()).findByRole("tab", { name: "#12 Ticket graph, Closed" })).toBeTruthy()
  })

  it("shows a session's tab with its title and whether it is working, on the Chat screen (#57)", async () => {
    const session = { id: "s-1", project: "/work/shop", title: "Fix login", permissionMode: "default", created: "t", updated: "t" } as const
    let working = true
    renderWindow(
      { tabs: [{ kind: "session", ref: "s-1" }], active: { kind: "session", ref: "s-1" } },
      { chatSessions: async () => [{ session, status: { working, queued: [] } }] }
    )

    expect(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("tab", { name: "Fix login, Working" })
    ).toBeTruthy()
    expect(screen.getByText("Chat body")).toBeTruthy()

    working = false
    void queryClient.invalidateQueries({ queryKey: ["chatSessions"] })
    expect(await within(tabsNav()).findByRole("tab", { name: "Fix login, Idle" })).toBeTruthy()
  })

  it("ignores saved tabs that arrive after the user changed the tabs", async () => {
    let release: (saved: ProjectTabs) => void = () => undefined
    const { saves } = renderWindow({ tabs: [] }, { tabs: () => new Promise<ProjectTabs>((resolve) => (release = resolve)) })

    fireEvent.click(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("button", { name: "Open a spec in a new tab" })
    )
    fireEvent.click(
      await within(await screen.findByRole("dialog", { name: "Open a spec" })).findByRole("button", { name: /#35 Desktop shell/ })
    )
    await within(tabsNav()).findByRole("tab", { name: "#35 Desktop shell, Open" })
    release({ tabs: [{ kind: "spec", ref: "12" }] })

    await waitFor(() => expect(saves.length).toBe(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(within(tabsNav()).getByRole("tab", { name: "#35 Desktop shell, Open" })).toBeTruthy()
    expect(within(tabsNav()).queryByRole("tab", { name: "#12 Ticket graph, Closed" })).toBeNull()
  })

  it("labels a run tab Build #N, with a dot while its lane has a live run and none after its run.finish (#52)", async () => {
    const at = "2026-12-13T10:00:00.000Z"
    const lane = "spec-35-desktop-shell"
    const { bridge } = renderWindow(
      { tabs: [{ kind: "run", ref: "35" }] },
      { liveRuns: async () => [{ project: "/work/shop", run: "r1", lane, spec: 35, since: at, notify: true }], runs: async () => [] }
    )
    expect(
      await within(await screen.findByRole("navigation", { name: "Tabs" })).findByRole("tab", { name: "Build #35, Run live" })
    ).toBeTruthy()

    bridge.emit("runEvent", { kind: "run.finish", run: "r1", lane, at, seq: 9, reason: "done" })
    expect(await within(tabsNav()).findByRole("tab", { name: "Build #35, No run live" })).toBeTruthy()
  })
})
