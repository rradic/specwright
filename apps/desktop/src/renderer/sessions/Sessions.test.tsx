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

describe("deleting and exporting sessions (#83)", () => {
  const today = () => new Date().toISOString()
  /** A history whose sessions go once deleted, with the calls the screen made. */
  const withSessions = (sessions: SessionRecord[], overrides: FakeBridgeImpl = {}) => {
    const live = new Map(sessions.map((s) => [s.id, s]))
    const asked: unknown[] = []
    const rendered = renderSessions(() => ({ sessions: [...live.values()].map((s) => summary(s)), facets: noFacets }), {
      deleteSessions: async (ids) => {
        asked.push(["deleteSessions", ids])
        for (const id of ids) live.delete(id)
        return { deleted: ids, refused: [] }
      },
      ...overrides
    })
    return { ...rendered, asked, live }
  }

  it("deletes the sessions selected after a confirmation, and they leave the list", async () => {
    const { asked } = withSessions([
      record("s-a", PROJECT, "Menus", today()),
      record("s-b", PROJECT, "Search", today()),
      record("s-c", null, "Scratch", today())
    ])
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Menus" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Scratch" }))
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 sessions" }))

    const confirm = await screen.findByRole("alertdialog", { name: "Delete 2 sessions?" })
    expect(within(confirm).getByText(/Files they wrote into a project stay/)).toBeTruthy()
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }))

    await waitFor(() => expect(screen.queryByRole("article", { name: "Menus" })).toBeNull())
    expect(asked).toEqual([["deleteSessions", ["s-a", "s-c"]]])
    expect(screen.queryByRole("article", { name: "Scratch" })).toBeNull()
    expect(screen.getByRole("article", { name: "Search" })).toBeTruthy()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("deletes nothing when the confirmation is cancelled", async () => {
    const { asked } = withSessions([record("s-a", PROJECT, "Menus", today())])
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Menus" }))
    fireEvent.click(screen.getByRole("button", { name: "Delete 1 session" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }))

    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(asked).toEqual([])
  })

  it("shows a refusal with Hand back and Discard take-over for a session whose take-over worktree exists", async () => {
    const takeOver = { ...record("s-t", PROJECT, "Take-over of #7", today()), takeoverTicket: 7 }
    const asked: unknown[] = []
    withSessions([takeOver, record("s-w", PROJECT, "Busy", today())], {
      deleteSessions: async () => ({
        deleted: [],
        refused: [
          { session: "s-t", reason: "takeover", ticket: 7 },
          { session: "s-w", reason: "turn" }
        ]
      }),
      chatSession: async (id) => ({
        session: id === "s-t" ? takeOver : record(id, PROJECT, "Busy", today()),
        events: [],
        status: { working: false, queued: [] }
      }),
      chatProposeCommit: async (id) => {
        asked.push(["chatProposeCommit", id])
        return "Finish #7"
      },
      discardTakeOver: async (request) => {
        asked.push(["discardTakeOver", request])
        return undefined
      },
      chatEndTakeOver: async (id) => {
        asked.push(["chatEndTakeOver", id])
        return { ...takeOver, takeoverTicket: undefined }
      }
    })
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Take-over of #7" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Busy" }))
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 sessions" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }))

    const refusal = await screen.findByRole("alertdialog", { name: "Not deleted" })
    expect(within(refusal).getByText("“Busy” is in a turn; delete it once the turn ends.")).toBeTruthy()
    expect(
      within(refusal).getByText("“Take-over of #7” has a take-over of #7 in progress. Hand it back or discard it, then delete the session.")
    ).toBeTruthy()

    fireEvent.click(await within(refusal).findByRole("button", { name: "Hand back" }))
    await waitFor(() => expect(asked).toEqual([["chatProposeCommit", "s-t"]]))
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Hand #7 back" })).getByRole("button", { name: "Cancel" }))

    fireEvent.click(within(refusal).getByRole("button", { name: "Discard take-over" }))
    const discard = await screen.findByRole("alertdialog", { name: "Discard the take-over?" })
    fireEvent.click(within(discard).getByRole("button", { name: "Discard take-over" }))
    await waitFor(() =>
      expect(asked.slice(1)).toEqual([
        ["discardTakeOver", { project: PROJECT, ticket: 7 }],
        ["chatEndTakeOver", "s-t"]
      ])
    )
    expect(await within(refusal).findByText("The take-over has ended: the session can be deleted now.")).toBeTruthy()
  })

  it("exports a session as Markdown to the path the save dialog gives", async () => {
    const asked: unknown[] = []
    withSessions([record("s-a", PROJECT, "Menus: labels/ćirilica", today())], {
      chooseSavePath: async ({ name }) => {
        asked.push(["chooseSavePath", name])
        return "/home/me/Downloads/menus.md"
      },
      exportSession: async (request) => {
        asked.push(["exportSession", request])
        return undefined
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: "Export Menus: labels/ćirilica as Markdown" }))

    expect(await screen.findByText("Exported to /home/me/Downloads/menus.md")).toBeTruthy()
    expect(asked).toEqual([
      ["chooseSavePath", "Menus- labels-ćirilica.md"],
      ["exportSession", { session: "s-a", path: "/home/me/Downloads/menus.md" }]
    ])
  })

  it("exports nothing when the save dialog is cancelled", async () => {
    const asked: unknown[] = []
    withSessions([record("s-a", PROJECT, "", today())], {
      chooseSavePath: async ({ name }) => {
        asked.push(name)
        return null
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: "Export Untitled session as Markdown" }))
    await waitFor(() => expect(asked).toEqual(["session.md"]))
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
