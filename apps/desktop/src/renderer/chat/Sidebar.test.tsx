import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionListItem, SessionRecord } from "../../shared/bridge"
import { initialArtifactPanel, useArtifactPanel } from "../artifacts/store"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { AgentPicker } from "../shell/AgentPicker"
import { initialUiState, useUiStore } from "../ui/store"
import { Chat } from "./Chat"
import { NewSessionShortcut } from "./NewSessionShortcut"

vi.mock("../artifacts/Editor", () => ({
  CodeEditor: (p: { value: string; label: string }) => <textarea aria-label={p.label} value={p.value} readOnly />
}))

const PROJECT = "/work/shop"
const item = (id: string, title: string, updated: string, working = false): SessionListItem => ({
  session: { id, project: PROJECT, title, permissionMode: "default", model: "claude-opus-5-5", created: updated, updated },
  status: { working, queued: [] }
})

function renderSidebar(overrides: FakeBridgeImpl = {}, { chat = true } = {}) {
  const created: unknown[] = []
  const bridge = createFakeBridge({
    chatCreate: async (payload) => {
      created.push(payload)
      const session: SessionRecord = {
        id: `s-new-${created.length}`,
        project: payload.project,
        title: "",
        permissionMode: "default",
        created: "t",
        updated: "t",
        ...(payload.model === undefined ? {} : { model: payload.model })
      }
      return session
    },
    chatSession: async (id) => ({
      session: { id, project: PROJECT, title: "", permissionMode: "default", created: "t", updated: "t" },
      events: [],
      status: { working: false, queued: [] }
    }),
    chatSetDefaultModel: async (model) => model,
    refresh: async () => undefined,
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <AgentPicker />
        {chat ? <Chat /> : <NewSessionShortcut />}
      </ProjectData>
    </BridgeProvider>
  )
  return { bridge, created, sidebar: chat ? screen.getByRole("navigation", { name: "Sessions and specs" }) : undefined! }
}

beforeEach(() => {
  useArtifactPanel.setState(initialArtifactPanel)
  useUiStore.setState(initialUiState)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the chat sidebar's sessions (#59)", () => {
  it("groups this project's sessions by the day they were last updated: Today, Yesterday, Past 7 days, Older", async () => {
    // Sunday 13 December 2026, mid-afternoon local time.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 11, 13, 15, 0))
    const { sidebar } = renderSidebar({
      chatSessions: async () => [
        item("a", "Fix the login", new Date(2026, 11, 13, 9, 30).toISOString(), true),
        item("b", "Late night idea", new Date(2026, 11, 12, 23, 50).toISOString()),
        item("c", "Rate limits", new Date(2026, 11, 12, 0, 5).toISOString()),
        item("d", "Tracker tools", new Date(2026, 11, 10, 12, 0).toISOString()),
        item("e", "Lane naming", new Date(2026, 11, 6, 8, 0).toISOString()),
        item("f", "First sketch", new Date(2026, 11, 5, 18, 0).toISOString()),
        item("g", "", new Date(2026, 9, 1, 10, 0).toISOString())
      ]
    })

    const titles = async (group: string) =>
      within(await within(sidebar).findByRole("region", { name: group }))
        .getAllByRole("button")
        .map((b) => b.textContent)
    expect(await titles("Today")).toEqual(["Fix the login"])
    expect(await titles("Yesterday")).toEqual(["Late night idea", "Rate limits"])
    expect(await titles("Past 7 days")).toEqual(["Tracker tools", "Lane naming"])
    expect(await titles("Older")).toEqual(["First sketch", "Untitled session"])
    expect(within(sidebar).getByRole("img", { name: "Working" })).toBeTruthy()
  })

  it("searches the sessions by title, ignoring case, and says when none matches", async () => {
    const now = new Date().toISOString()
    const { sidebar } = renderSidebar({
      chatSessions: async () => [item("a", "Fix the login", now), item("b", "Login copy", now), item("c", "Rate limits", now)]
    })
    await within(sidebar).findByRole("button", { name: "Rate limits" })

    fireEvent.change(within(sidebar).getByRole("searchbox", { name: "Search sessions by title" }), { target: { value: "LOGIN" } })
    expect(
      within(sidebar)
        .getAllByRole("button", { name: /login/i })
        .map((b) => b.textContent)
    ).toEqual(["Fix the login", "Login copy"])
    expect(within(sidebar).queryByRole("button", { name: "Rate limits" })).toBeNull()

    fireEvent.change(within(sidebar).getByRole("searchbox", { name: "Search sessions by title" }), { target: { value: "deploy" } })
    expect(within(sidebar).getByText("No session title contains “deploy”")).toBeTruthy()
  })

  it("opens a session in its tab when clicked", async () => {
    const { sidebar } = renderSidebar({ chatSessions: async () => [item("a", "Fix the login", new Date().toISOString())] })
    fireEvent.click(await within(sidebar).findByRole("button", { name: "Fix the login" }))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "a" }))
    expect(within(sidebar).getByRole("button", { name: "Fix the login" }).getAttribute("aria-current")).toBe("page")
  })
})

describe("the chat sidebar's specs (#59)", () => {
  it("lists the project's specs with their tickets and state badges, and opens one in the artifact panel", async () => {
    const asked: number[] = []
    const { sidebar } = renderSidebar({
      chipChoices: async () => ({
        specs: [
          {
            number: 50,
            title: "Spec: Build, chat and terminal",
            tickets: [
              { number: 57, title: "Chat sessions", state: "done" },
              { number: 59, title: "Sidebar", state: "ready" },
              { number: 60, title: "Chips", state: "blocked" },
              { number: 61, title: "Artifacts", state: "not-ready" }
            ]
          }
        ],
        adrs: []
      }),
      item: async ({ number }) => {
        asked.push(number)
        return { number, title: "Sidebar", body: "## What to build\n", hash: "h" }
      }
    })

    const specs = within(sidebar).getByRole("region", { name: "Specs" })
    expect(await within(specs).findByRole("button", { name: "#50 Spec: Build, chat and terminal" })).toBeTruthy()
    const tickets = within(specs).getByRole("list", { name: "#50 Spec: Build, chat and terminal" })
    expect(
      within(tickets)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label"))
    ).toEqual(["#57 Chat sessions, Done", "#59 Sidebar, Ready", "#60 Chips, Blocked", "#61 Artifacts, Not ready"])
    expect(within(tickets).getByRole("button", { name: "#57 Chat sessions, Done" }).textContent).toBe("#57 Chat sessions✓Done")

    fireEvent.click(within(tickets).getByRole("button", { name: "#59 Sidebar, Ready" }))
    await waitFor(() => expect(asked).toEqual([59]))
  })

  it("reads the specs again when the engine pushes a fresh overview", async () => {
    let reads = 0
    const { bridge, sidebar } = renderSidebar({
      chipChoices: async () => {
        reads += 1
        return { specs: reads === 1 ? [] : [{ number: 70, title: "Spec: Graph", tickets: [] }], adrs: [] }
      }
    })
    expect(await within(sidebar).findByText("No specs yet")).toBeTruthy()

    bridge.emit("overviewUpdated", { ok: true, overview: { source: "local", base: "main", specs: [] } })
    expect(await within(sidebar).findByRole("button", { name: "#70 Spec: Graph" })).toBeTruthy()
  })
})

describe("New session (#59)", () => {
  it("starts a session on ⌘N from any screen, not only Chat, and opens its tab", async () => {
    const { created } = renderSidebar({}, { chat: false })
    await screen.findByRole("combobox", { name: "Model for new sessions" })

    fireEvent.keyDown(window, { key: "n", ctrlKey: true })
    fireEvent.keyDown(window, { key: "n", metaKey: true })

    await waitFor(() => expect(created).toEqual([{ project: PROJECT, model: "claude-opus-5-5" }]))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-new-1" }))
  })

  it("starts a new session on the model chosen in the agent picker", async () => {
    const chosen: string[] = []
    const { created, sidebar } = renderSidebar({
      chatSetDefaultModel: async (model) => {
        chosen.push(model)
        return model
      }
    })
    const picker = await screen.findByRole("combobox", { name: "Model for new sessions" })
    expect(
      within(picker)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["Opus", "Sonnet", "Haiku"])

    fireEvent.change(picker, { target: { value: "claude-haiku-5-5" } })
    fireEvent.click(within(sidebar).getByRole("button", { name: "New session ⌘N" }))

    await waitFor(() => expect(created).toEqual([{ project: PROJECT, model: "claude-haiku-5-5" }]))
    expect(chosen).toEqual(["claude-haiku-5-5"])
  })
})
