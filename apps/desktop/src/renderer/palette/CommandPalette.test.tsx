import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { ChipChoices, SessionListItem, SessionRecord } from "../../shared/bridge"
import { initialArtifactPanel, useArtifactPanel } from "../artifacts/store"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { useComposerInbox } from "../chat/composerInbox"
import { ProjectData } from "../data/ProjectData"
import type { ScreenDefinition } from "../screens/registry"
import { activeScreenOf, initialUiState, useUiStore } from "../ui/store"
import { CommandPalette } from "./CommandPalette"

const PROJECT = "/work/shop"
const Icon = () => <svg aria-hidden="true" />
const Body = () => null
const screens: ScreenDefinition[] = [
  { id: "overview", label: "screen.overview", icon: Icon, component: Body },
  { id: "chat", label: "screen.chat", icon: Icon, component: Body },
  { id: "build", label: "screen.build", icon: Icon, component: Body }
]

const choices: ChipChoices = {
  specs: [
    { number: 50, title: "Build, chat and terminal", tickets: [{ number: 51, title: "Chat screen", state: "ready" }] },
    {
      number: 70,
      title: "Library, sessions and command palette",
      tickets: [
        { number: 84, title: "Command palette", state: "not-ready" },
        { number: 85, title: "Sessions screen", state: "done" }
      ]
    }
  ],
  adrs: []
}

const session = (id: string, title: string, extra: Partial<SessionRecord> = {}): SessionListItem => ({
  session: { id, project: PROJECT, title, permissionMode: "default", created: "t", updated: "t", ...extra },
  status: { working: false, queued: [] }
})

function renderPalette(overrides: FakeBridgeImpl = {}) {
  const saved: unknown[] = []
  const bridge = createFakeBridge({
    overview: async () => ({
      source: "local",
      base: "main",
      specs: [
        { number: 50, title: "Build, chat and terminal", open: true, tickets: 1, lane: "spec-50-build" },
        { number: 70, title: "Library, sessions and command palette", open: true, tickets: 2, lane: "spec-70-library" }
      ]
    }),
    chipChoices: async () => choices,
    chatSessions: async () => [session("s1", "Grill the palette"), session("s2", "Take over #84", { takeoverTicket: 84 })],
    projectCommands: async () => [{ name: "grill-with-docs", description: "Grill a plan against the docs", source: "project" }],
    recentProjects: async () => [],
    saveTabs: async (payload) => {
      saved.push(payload.tabs)
      return undefined
    },
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <CommandPalette screens={screens} />
      </ProjectData>
    </BridgeProvider>
  )
  return { bridge, saved }
}

const pressCmdP = () => fireEvent.keyDown(window, { key: "p", metaKey: true })
const palette = () => screen.getByRole("dialog", { name: "Command palette" })
const search = () => within(palette()).getByRole("combobox", { name: "Search commands, specs, tickets and sessions" })
const group = (name: string) => within(palette()).getByRole("group", { name })
const optionNames = (name: string) =>
  within(group(name))
    .getAllByRole("option")
    .map((o) => o.textContent)
const selected = () =>
  within(palette())
    .getAllByRole("option")
    .find((o) => o.getAttribute("aria-selected") === "true")

beforeEach(() => {
  useUiStore.setState(initialUiState)
  useArtifactPanel.setState(initialArtifactPanel)
})
afterEach(() => {
  useUiStore.setState(initialUiState)
})

describe("the command palette (#84)", () => {
  it("opens with ⌘P and with the top bar's Commands, and closes with Esc", async () => {
    renderPalette()
    expect(screen.queryByRole("dialog")).toBeNull()

    pressCmdP()
    expect(palette()).toBeTruthy()
    fireEvent.keyDown(search(), { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /Commands/ }))
    expect(palette()).toBeTruthy()
  })

  it("lists its commands in the groups Build, Specs & skills, Tickets, Sessions and Navigate", async () => {
    renderPalette()
    pressCmdP()

    await within(palette()).findByRole("group", { name: "Sessions" })
    await within(palette()).findByText("New session with /grill-with-docs")
    expect(
      within(palette())
        .getAllByRole("group")
        .map((g) => g.getAttribute("aria-label"))
    ).toEqual(["Build", "Specs & skills", "Tickets", "Sessions", "Navigate"])
    expect(optionNames("Sessions")).toEqual(["Grill the palette", "Take over #84"])
    expect(optionNames("Navigate")).toEqual([
      "Go to Overview⌘1",
      "Go to Chat, specs and artifacts⌘2",
      "Go to Build: terminal and logs⌘3",
      "Open Settings⌘,",
      "Open a project folder…"
    ])
  })

  it("puts the active tab's spec first and fills in its number", async () => {
    useUiStore.setState({ tabs: [{ kind: "spec", ref: "70" }], activeTab: { kind: "spec", ref: "70" } })
    renderPalette()
    pressCmdP()

    expect((await within(group("Build")).findAllByRole("option"))[0]?.textContent).toMatch(/^Build spec #70…/)
    await within(palette()).findByText("Open spec #50 Build, chat and terminal")
    expect(optionNames("Specs & skills").filter((n) => n?.startsWith("Open spec"))).toEqual([
      "Open spec #70 Library, sessions and command palette",
      "Open spec #50 Build, chat and terminal"
    ])
    await within(palette()).findByText("Open #51 Chat screen")
    expect(optionNames("Tickets")[0]).toBe("Open #84 Command palette")
  })

  it("takes a session's spec from the ticket it took over", async () => {
    useUiStore.setState({ tabs: [{ kind: "session", ref: "s2" }], activeTab: { kind: "session", ref: "s2" } })
    renderPalette()
    pressCmdP()

    expect(await within(group("Build")).findByRole("option", { name: /^Build spec #70…/ })).toBeTruthy()
  })

  it("shows a command that can't run now greyed with its reason, never hidden", async () => {
    renderPalette({
      liveRuns: async () => [{ project: PROJECT, run: "r1", lane: "spec-70-library", spec: 70, since: "t", notify: false }]
    })
    pressCmdP()

    // No spec in the active tab: Build is greyed and says what it needs.
    const build = within(group("Build")).getByRole("option", { name: /^Build spec…/ })
    expect(build.getAttribute("aria-disabled")).toBe("true")
    expect(build.textContent).toContain("Open a spec's tab, or a session about one, first.")

    // A done ticket can't be marked ready-for-agent, and says so.
    const done = await within(palette()).findByRole("option", { name: /Mark #85 ready-for-agent/ })
    expect(done.getAttribute("aria-disabled")).toBe("true")
    expect(done.textContent).toContain("#85 is closed.")
  })

  it("greys Build spec while a run is live on the spec's lane", async () => {
    useUiStore.setState({ tabs: [{ kind: "spec", ref: "70" }], activeTab: { kind: "spec", ref: "70" } })
    renderPalette({
      liveRuns: async () => [{ project: PROJECT, run: "r1", lane: "spec-70-library", spec: 70, since: "t", notify: false }]
    })
    pressCmdP()

    const build = await within(group("Build")).findByRole("option", { name: /Build spec #70…/ })
    await waitFor(() => expect(build.textContent).toContain("A run is active on spec-70-library."))
    expect(build.getAttribute("aria-disabled")).toBe("true")
    expect(
      within(group("Build"))
        .getByRole("option", { name: /Stop run/ })
        .getAttribute("aria-disabled")
    ).toBe("false")
  })

  it("finds specs, tickets and sessions by number and by a fuzzy title", async () => {
    renderPalette()
    pressCmdP()
    await within(palette()).findByText("Open #84 Command palette")

    fireEvent.change(search(), { target: { value: "84" } })
    expect(within(group("Tickets")).getAllByRole("option")[0]?.textContent).toBe("Open #84 Command palette")
    expect(within(palette()).queryByText("Open #51 Chat screen")).toBeNull()

    fireEvent.change(search(), { target: { value: "sesn scrn" } })
    expect(optionNames("Tickets")[0]).toBe("Open #85 Sessions screen")

    fireEvent.change(search(), { target: { value: "grill" } })
    expect(optionNames("Sessions")).toEqual(["Grill the palette"])

    fireEvent.change(search(), { target: { value: "zzzz" } })
    expect(within(palette()).getByText("No command matches.")).toBeTruthy()
  })

  it("moves with ↑↓ and runs the highlighted command with ↵", async () => {
    renderPalette()
    pressCmdP()
    await within(palette()).findByText("Open spec #70 Library, sessions and command palette")

    fireEvent.change(search(), { target: { value: "open spec" } })
    expect(selected()?.textContent).toBe("Open spec #50 Build, chat and terminal")
    fireEvent.keyDown(search(), { key: "ArrowDown" })
    expect(selected()?.textContent).toBe("Open spec #70 Library, sessions and command palette")
    fireEvent.keyDown(search(), { key: "ArrowUp" })
    fireEvent.keyDown(search(), { key: "ArrowDown" })

    fireEvent.keyDown(search(), { key: "Enter" })
    expect(screen.queryByRole("dialog")).toBeNull()
    // ↵ opens the spec in the artifact panel of the Chat screen, in the current tab.
    expect(useArtifactPanel.getState().active).toBe("item:70")
    expect(useUiStore.getState().tabs).toEqual([])
  })

  it("opens what the command opens in a new tab with ⌘↵", async () => {
    const { saved } = renderPalette()
    pressCmdP()
    await within(palette()).findByText("Open spec #70 Library, sessions and command palette")

    fireEvent.change(search(), { target: { value: "spec 70" } })
    fireEvent.keyDown(search(), { key: "Enter", metaKey: true })

    expect(useUiStore.getState().activeTab).toEqual({ kind: "spec", ref: "70" })
    await waitFor(() => expect(saved).toEqual([{ tabs: [{ kind: "spec", ref: "70" }], active: { kind: "spec", ref: "70" } }]))
  })

  it("does nothing on ↵ over a greyed command", async () => {
    renderPalette()
    pressCmdP()

    expect(selected()?.textContent).toMatch(/^Build spec…/)
    fireEvent.keyDown(search(), { key: "Enter" })
    expect(palette()).toBeTruthy()
  })

  it("starts a session with a skill typed but not sent", async () => {
    const sent: unknown[] = []
    renderPalette({
      chatCreate: async ({ project }) => ({ id: "s-new", project, title: "", permissionMode: "default", created: "t", updated: "t" }),
      chatSend: async (p) => {
        sent.push(p)
        return undefined
      }
    })
    pressCmdP()
    fireEvent.click(await within(palette()).findByText("New session with /grill-with-docs"))

    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-new" }))
    expect(useComposerInbox.getState().drafts["s-new"]).toBe("/grill-with-docs ")
    expect(sent).toEqual([])
  })

  it("marks a ticket ready-for-agent at once, and rolls it back with a notice when the write fails", async () => {
    let fail: (e: Error) => void = () => {}
    const asked: unknown[] = []
    renderPalette({
      markReady: (payload) => {
        asked.push(payload)
        return new Promise((_, reject) => {
          fail = reject
        })
      }
    })
    pressCmdP()
    fireEvent.click(await within(palette()).findByRole("option", { name: /Mark #84 ready-for-agent/ }))
    expect(asked).toEqual([{ project: PROJECT, ticket: 84 }])

    // Optimistic: reopened, the palette already reads #84 as ready.
    pressCmdP()
    const marked = within(palette()).getByRole("option", { name: /Mark #84 ready-for-agent/ })
    expect(marked.getAttribute("aria-disabled")).toBe("true")
    expect(marked.textContent).toContain("#84 is ready-for-agent already.")

    await act(async () => fail(new Error("GitHub is unreachable")))

    expect(screen.getByRole("alert").textContent).toBe("#84 was not marked ready-for-agent: GitHub is unreachable")
    expect(
      within(palette())
        .getByRole("option", { name: /Mark #84 ready-for-agent/ })
        .getAttribute("aria-disabled")
    ).toBe("false")
  })
})

describe("the fixed shortcuts (#85)", () => {
  const live = { liveRuns: async () => [] }

  it("opens the Build dialog for the active tab's spec with ⌘⇧B", async () => {
    useUiStore.setState({ tabs: [{ kind: "spec", ref: "70" }], activeTab: { kind: "spec", ref: "70" } })
    renderPalette(live)
    // The command becomes runnable once the overview and the live runs are read.
    pressCmdP()
    await waitFor(() =>
      expect(
        within(group("Build"))
          .getByRole("option", { name: /^Build spec #70…/ })
          .getAttribute("aria-disabled")
      ).toBe("false")
    )
    pressCmdP()

    fireEvent.keyDown(window, { key: "B", metaKey: true, shiftKey: true })

    expect(await screen.findByRole("dialog", { name: /^Build spec #70/ })).toBeTruthy()
  })

  it("does nothing on ⌘⇧B without an active spec, and says why", async () => {
    renderPalette(live)

    fireEvent.keyDown(window, { key: "B", metaKey: true, shiftKey: true })

    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("alert").textContent).toBe("Open a spec's tab, or a session about one, first.")
    // The palette shows the same reason beside the greyed command and its shortcut.
    pressCmdP()
    const build = within(group("Build")).getByRole("option", { name: /^Build spec…/ })
    expect(build.getAttribute("aria-disabled")).toBe("true")
    expect(build.textContent).toContain("Open a spec's tab, or a session about one, first.")
  })

  it("opens the activity bar's screens in its order with ⌘1–⌘8, and Settings with ⌘,", async () => {
    renderPalette(live)

    fireEvent.keyDown(window, { key: "3", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBe("build")
    fireEvent.keyDown(window, { key: "2", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBe("chat")
    fireEvent.keyDown(window, { key: ",", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBe("settings")
    fireEvent.keyDown(window, { key: "1", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBe("overview")
    // No fourth screen in this bar: ⌘4 changes nothing.
    fireEvent.keyDown(window, { key: "4", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBe("overview")
  })

  it("leaves ⌘N to the window's new-session shortcut and binds no chord while the palette is open", async () => {
    const created: unknown[] = []
    renderPalette({
      ...live,
      chatCreate: async (payload) => {
        created.push(payload)
        throw new Error("not here")
      }
    })

    fireEvent.keyDown(window, { key: "n", metaKey: true })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(created).toEqual([])

    pressCmdP()
    fireEvent.keyDown(window, { key: "3", metaKey: true })
    expect(activeScreenOf(useUiStore.getState())).toBeUndefined()
    expect(palette()).toBeTruthy()
  })

  it("lists each command's shortcut beside it", async () => {
    renderPalette(live)
    pressCmdP()

    const shortcutOf = (name: RegExp) => within(within(palette()).getByRole("option", { name })).queryByText(/^[⌘⌃]/)?.textContent
    expect(shortcutOf(/^Build spec…/)).toBe("⌘⇧B")
    expect(shortcutOf(/^New session/)).toBe("⌘N")
    expect(shortcutOf(/^Go to Overview/)).toBe("⌘1")
    expect(shortcutOf(/^Go to Chat, specs and artifacts/)).toBe("⌘2")
    expect(shortcutOf(/^Go to Build: terminal and logs/)).toBe("⌘3")
    expect(shortcutOf(/^Open Settings/)).toBe("⌘,")
    expect(shortcutOf(/^Stop run/)).toBeUndefined()
  })
})
