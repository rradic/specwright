import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionHistory, SessionHistoryQuery, SessionRecord, SessionSummary, SessionToOpen } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { initialUiState, useUiStore } from "../ui/store"
import { Sessions } from "./Sessions"

const PROJECT = "/work/shop"
const OTHER = "/work/blog"
const record = (id: string, project: string | null, title: string, updated: string): SessionRecord => ({
  id,
  project,
  title,
  permissionMode: "default",
  created: updated,
  updated
})
const summary = (session: SessionRecord, more: Partial<SessionSummary> = {}): SessionSummary => ({
  session,
  agent: "claude-code",
  lastLine: "",
  ...more
})
const noFacets: SessionHistory["facets"] = { projects: [], specs: [], agents: [], skills: [] }

function renderSessions(history: (query: SessionHistoryQuery) => SessionHistory, overrides: FakeBridgeImpl = {}) {
  const queries: SessionHistoryQuery[] = []
  const opened: SessionToOpen[] = []
  const bridge = createFakeBridge({
    sessionHistory: async (query) => {
      queries.push(query)
      return history(query)
    },
    openSession: async (to) => {
      opened.push(to)
      return undefined
    },
    recentProjects: async () => [
      { path: PROJECT, name: "shop", source: "github", lastOpened: "2026-12-01T00:00:00.000Z" },
      { path: OTHER, name: "blog", source: "local", lastOpened: "2026-12-01T00:00:00.000Z" }
    ],
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <Sessions />
      </ProjectData>
    </BridgeProvider>
  )
  return { bridge, queries, opened }
}

beforeEach(() => {
  useUiStore.setState(initialUiState)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the Sessions screen (#81)", () => {
  it("groups sessions by Today, Yesterday, Last 7 days and then by month", async () => {
    // Sunday 13 December 2026, mid-afternoon local time.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 11, 13, 15, 0))
    const at = (...d: [number, number, number]) => new Date(...d, 10, 0).toISOString()
    renderSessions(() => ({
      sessions: [
        summary(record("a", PROJECT, "Fix the login", at(2026, 11, 13))),
        summary(record("b", PROJECT, "Late idea", at(2026, 11, 12))),
        summary(record("c", PROJECT, "Rate limits", at(2026, 11, 8))),
        summary(record("d", PROJECT, "Lane naming", at(2026, 11, 2))),
        summary(record("e", PROJECT, "Kickoff", at(2026, 10, 20))),
        summary(record("f", PROJECT, "", at(2026, 9, 1)))
      ],
      facets: noFacets
    }))

    const titles = async (group: string) =>
      within(await screen.findByRole("region", { name: group }))
        .getAllByRole("article")
        .map((a) => a.getAttribute("aria-label"))
    expect(await titles("Today")).toEqual(["Fix the login"])
    expect(await titles("Yesterday")).toEqual(["Late idea"])
    expect(await titles("Last 7 days")).toEqual(["Rate limits"])
    expect(await titles("December 2026")).toEqual(["Lane naming"])
    expect(await titles("November 2026")).toEqual(["Kickoff"])
    expect(await titles("October 2026")).toEqual(["Untitled session"])
  })

  it("shows each session's title, project and source, spec, agent, time and last line", async () => {
    const updated = new Date(2026, 11, 13, 9, 30).toISOString()
    renderSessions(() => ({
      sessions: [
        summary(record("a", PROJECT, "Fix the login", updated), { spec: 7, lastLine: "Shall I write the tickets?" }),
        summary(record("n", null, "Scratch idea", updated))
      ],
      facets: noFacets
    }))

    const card = await screen.findByRole("article", { name: "Fix the login" })
    expect(within(card).getByRole("button", { name: "Fix the login" })).toBeTruthy()
    expect(within(card).getByText("shop · GitHub")).toBeTruthy()
    expect(within(card).getByText("Spec #7")).toBeTruthy()
    expect(within(card).getByText("Claude Code")).toBeTruthy()
    expect(within(card).getByText("Dec 13, 09:30").getAttribute("datetime")).toBe(updated)
    expect(within(card).getByText("Shall I write the tickets?")).toBeTruthy()
    const scratch = screen.getByRole("article", { name: "Scratch idea" })
    expect(within(scratch).getByText("No project")).toBeTruthy()
    expect(within(scratch).queryByText(/^Spec #/)).toBeNull()
  })

  it("says workers are not sessions, and that the history is empty", async () => {
    renderSessions(() => ({ sessions: [], facets: noFacets }))
    expect(await screen.findByText("No sessions here yet")).toBeTruthy()
    expect(screen.getByText("Workers are not sessions: their output is on the Build screen.")).toBeTruthy()
  })

  it("asks for All projects first, then each filter chosen, with the window's project", async () => {
    const { queries } = renderSessions(() => ({ sessions: [], facets: noFacets }))
    await screen.findByText("No sessions here yet")
    const filters = screen.getByRole("group", { name: "Filter sessions" })
    expect(within(filters).getByRole("button", { name: "All projects" }).getAttribute("aria-pressed")).toBe("true")

    for (const name of ["This project", "No project", "Skills"]) {
      fireEvent.click(within(filters).getByRole("button", { name }))
      await waitFor(() => expect(within(filters).getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true"))
    }
    await waitFor(() => expect(queries.map((q) => q.scope)).toEqual(["all", "project", "none", "skills"]))
    expect(queries.every((q) => q.project === PROJECT)).toBe(true)
  })

  it("shows facets by project, spec and agent with counts, and a skill facet under Skills; choosing one narrows the list", async () => {
    const { queries } = renderSessions((query) => ({
      sessions: [],
      facets: {
        projects: [
          { project: PROJECT, count: 2 },
          { project: null, count: 1 }
        ],
        specs: [{ project: PROJECT, number: 7, count: 2 }],
        agents: [{ agent: "claude-code", count: 3 }],
        skills: query.scope === "skills" ? [{ name: "to-tickets", count: 2 }] : []
      }
    }))

    const facets = await screen.findByRole("complementary", { name: "Facets" })
    await within(facets).findByRole("button", { name: "shop, 2 sessions" })
    expect(within(facets).getByRole("button", { name: "No project, 1 session" })).toBeTruthy()
    expect(within(facets).getByRole("button", { name: "Claude Code, 3 sessions" })).toBeTruthy()
    expect(within(facets).queryByRole("region", { name: "Skill" })).toBeNull()

    fireEvent.click(within(facets).getByRole("button", { name: "#7 shop, 2 sessions" }))
    await waitFor(() => expect(queries.at(-1)?.facets).toEqual({ spec: { project: PROJECT, number: 7 } }))
    expect(within(facets).getByRole("button", { name: "#7 shop, 2 sessions" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(within(facets).getByRole("button", { name: "shop, 2 sessions" }))
    await waitFor(() => expect(queries.at(-1)?.facets).toEqual({ spec: { project: PROJECT, number: 7 }, project: PROJECT }))
    // Choosing it again clears it.
    fireEvent.click(within(facets).getByRole("button", { name: "#7 shop, 2 sessions" }))
    await waitFor(() => expect(queries.at(-1)?.facets).toEqual({ project: PROJECT }))

    fireEvent.click(screen.getByRole("button", { name: "Skills" }))
    const skill = await within(facets).findByRole("region", { name: "Skill" })
    fireEvent.click(within(skill).getByRole("button", { name: "/to-tickets, 2 sessions" }))
    await waitFor(() => expect(queries.at(-1)).toEqual({ scope: "skills", project: PROJECT, facets: { skill: "to-tickets" } }))
  })

  it("opens a session of this project in its tab, and one of another project or of none through its own window", async () => {
    const updated = new Date().toISOString()
    const { opened } = renderSessions(
      () => ({
        sessions: [
          summary(record("s-a", PROJECT, "Here", updated)),
          summary(record("s-b", OTHER, "Elsewhere", updated)),
          summary(record("s-n", null, "Nowhere", updated))
        ],
        facets: noFacets
      }),
      { saveTabs: async () => undefined }
    )

    fireEvent.click(await screen.findByRole("button", { name: "Here" }))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-a" }))

    fireEvent.click(screen.getByRole("button", { name: "Elsewhere" }))
    fireEvent.click(screen.getByRole("button", { name: "Nowhere" }))
    await waitFor(() => expect(opened).toEqual([{ session: "s-b" }, { session: "s-n" }]))
    expect(useUiStore.getState().tabs).toEqual([{ kind: "session", ref: "s-a" }])
  })

  it("says why a session could not be opened in its window", async () => {
    renderSessions(() => ({ sessions: [summary(record("s-b", OTHER, "Elsewhere", new Date().toISOString()))], facets: noFacets }), {
      openSession: async () => {
        throw new Error("No session s-b")
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: "Elsewhere" }))
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't open the session: No session s-b")
  })

  it("starts a new session in this project and opens its tab", async () => {
    const created: unknown[] = []
    renderSessions(() => ({ sessions: [], facets: noFacets }), {
      chatCreate: async (payload) => {
        created.push(payload)
        return record("s-new", PROJECT, "", "t")
      },
      saveTabs: async () => undefined
    })
    fireEvent.click(await screen.findByRole("button", { name: "New session" }))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-new" }))
    expect(created).toEqual([{ project: PROJECT, model: "claude-opus-5-5" }])
  })
})

describe("searching the Sessions screen (#82)", () => {
  const today = () => new Date().toISOString()
  const hits = (query: SessionHistoryQuery): SessionHistory =>
    query.search === undefined
      ? { sessions: [summary(record("s-a", PROJECT, "Menus", today()), { lastLine: "Done." })], facets: noFacets }
      : query.search === "cirilic"
        ? {
            sessions: [
              summary(record("s-a", PROJECT, "Menus", today()), {
                lastLine: "Done.",
                hit: {
                  seq: 4,
                  snippet: [
                    { text: "labels now in ", match: false },
                    { text: "ćirilica", match: true },
                    { text: ", as asked", match: false }
                  ]
                }
              }),
              summary(record("s-b", OTHER, "Blog alphabet", today()), {
                hit: {
                  snippet: [
                    { text: "Blog ", match: false },
                    { text: "ćirilica", match: true }
                  ]
                }
              })
            ],
            facets: noFacets
          }
        : { sessions: [], facets: noFacets }

  it("shows each hit with its snippet, the words found marked, in place of the last line", async () => {
    const { queries } = renderSessions(hits)
    await screen.findByText("Done.")
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "cirilic" } })

    const card = await screen.findByRole("article", { name: "Menus" })
    expect(await within(card).findByText("ćirilica")).toBeTruthy()
    const mark = within(card).getByText("ćirilica")
    expect(mark.tagName).toBe("MARK")
    expect(mark.parentElement?.textContent).toBe("labels now in ćirilica, as asked")
    expect(within(card).queryByText("Done.")).toBeNull()
    expect(queries.at(-1)).toEqual({ scope: "all", project: PROJECT, search: "cirilic" })
  })

  it("searches within the filter and facets chosen", async () => {
    const { queries } = renderSessions(hits)
    await screen.findByText("Done.")
    fireEvent.click(screen.getByRole("button", { name: "This project" }))
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "cirilic" } })
    await screen.findByRole("article", { name: "Blog alphabet" })
    expect(queries.at(-1)).toEqual({ scope: "project", project: PROJECT, search: "cirilic" })
  })

  it("says when nothing was found", async () => {
    renderSessions(hits)
    await screen.findByText("Done.")
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "zzz" } })
    expect(await screen.findByText("No session says “zzz”")).toBeTruthy()
  })

  it("opens a hit at its block: this project's in its tab, another's in its window", async () => {
    const { opened } = renderSessions(hits, { saveTabs: async () => undefined })
    await screen.findByText("Done.")
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "cirilic" } })

    await screen.findByRole("article", { name: "Blog alphabet" })
    fireEvent.click(screen.getByRole("button", { name: "Menus" }))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-a" }))
    expect(useUiStore.getState().revealedBlock).toEqual({ session: "s-a", seq: 4 })

    fireEvent.click(screen.getByRole("button", { name: "Blog alphabet" }))
    await waitFor(() => expect(opened).toEqual([{ session: "s-b" }]))
  })
})
