import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { SessionRecord, SessionView } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ScratchWindow } from "./ScratchWindow"

const idea: SessionRecord = { id: "s-1", project: null, title: "An idea", permissionMode: "default", created: "t", updated: "t" }
const view: SessionView = {
  session: idea,
  status: { working: false, queued: [] },
  events: [{ session: "s-1", seq: 1, at: "t", block: { kind: "user", text: "What if…" } }]
}

function renderScratch(overrides: FakeBridgeImpl = {}) {
  const asked: { name: string; payload: unknown }[] = []
  const bridge = createFakeBridge({
    chatSessions: async (project) => {
      asked.push({ name: "chatSessions", payload: project })
      return project === null ? [{ session: idea, status: view.status }] : []
    },
    chatSession: async () => view,
    chatModel: async () => "claude-opus-5-5",
    chatStartMove: async (payload) => {
      asked.push({ name: "chatStartMove", payload })
      return undefined
    },
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ScratchWindow client={new QueryClient()}>
        <p>Welcome</p>
      </ScratchWindow>
    </BridgeProvider>
  )
  return { bridge, asked }
}

const openIdea = async () => {
  const nav = await screen.findByRole("navigation", { name: "Sessions without a project" })
  fireEvent.click(await within(nav).findByRole("button", { name: "An idea" }))
  return screen.findByRole("region", { name: "Session" })
}

describe("sessions without a project (#63)", () => {
  it("lists only the sessions without a project, and shows one with no chips and no Build", async () => {
    const { asked } = renderScratch()
    expect(screen.getByText("Welcome")).toBeTruthy()

    const pane = await openIdea()

    expect(await within(pane).findByText("What if…")).toBeTruthy()
    expect(asked.filter((a) => a.name === "chatSessions").map((a) => a.payload)).toEqual([null])
    expect(within(pane).queryByRole("button", { name: "Attach" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Build/ })).toBeNull()
    expect(screen.queryByText("Welcome")).toBeNull()
  })

  it("makes a project from the session: picks a folder and opens it to run onboarding, then the move", async () => {
    const { asked } = renderScratch({ chooseFolder: async () => "/work/idea" })
    const pane = await openIdea()

    fireEvent.click(await within(pane).findByRole("button", { name: "Make a project from this session" }))

    expect(await within(pane).findByRole("alert")).toHaveProperty(
      "textContent",
      "Finish onboarding in the window of /work/idea; the session moves there after it."
    )
    expect(asked.filter((a) => a.name === "chatStartMove").map((a) => a.payload)).toEqual([{ session: "s-1", folder: "/work/idea" }])
  })

  it("starts no move when the folder dialog is cancelled", async () => {
    const { asked } = renderScratch({ chooseFolder: async () => null })
    const pane = await openIdea()

    fireEvent.click(await within(pane).findByRole("button", { name: "Make a project from this session" }))

    await waitFor(() =>
      expect((within(pane).getByRole("button", { name: "Make a project from this session" }) as HTMLButtonElement).disabled).toBe(false)
    )
    expect(asked.some((a) => a.name === "chatStartMove")).toBe(false)
  })

  it("drops a session once it moved into a project, and shows Welcome again", async () => {
    const { bridge } = renderScratch()
    await openIdea()

    act(() => bridge.emit("chatUpdated", { kind: "moved", session: { ...idea, project: "/work/idea" } }))

    expect(await screen.findByText("Welcome")).toBeTruthy()
    const nav = screen.getByRole("navigation", { name: "Sessions without a project" })
    expect(within(nav).queryByRole("button", { name: "An idea" })).toBeNull()
  })
})

describe("a session without a project opened from a project's Sessions screen (#81)", () => {
  it("shows the session the window was opened for", async () => {
    renderScratch({ takeSessionToOpen: async (window) => (window === null ? { session: "s-1" } : null) })
    const pane = await screen.findByRole("region", { name: "Session" })
    expect(await within(pane).findByText("What if…")).toBeTruthy()
  })

  it("shows a session another window sent while it is open", async () => {
    const { bridge } = renderScratch()
    expect(screen.getByText("Welcome")).toBeTruthy()
    act(() => bridge.emit("openSession", { session: "s-1" }))
    expect(await within(await screen.findByRole("region", { name: "Session" })).findByText("What if…")).toBeTruthy()
  })
})

describe("the Library in the window without a project (#80)", () => {
  it("opens the Library of global items from the nav, and goes back to Welcome from Projects", async () => {
    const asked: unknown[] = []
    renderScratch({
      knowledge: async (project) => {
        asked.push(project)
        return {
          items: [{ scope: "global", kind: "doc", path: "billing.md", title: "Billing domain" }],
          looked: {
            adr: { path: "docs/adr/", found: false },
            glossary: { path: "GLOSSARY.md", found: false },
            knowledge: { paths: ["docs/"], found: false },
            global: "/home/u/.specwright/knowledge"
          }
        }
      }
    })
    const nav = await screen.findByRole("navigation", { name: "Sessions without a project" })

    fireEvent.click(within(nav).getByRole("button", { name: "Library" }))

    expect(await screen.findByRole("button", { name: /Billing domain/ })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Project" })).toBeNull()
    expect(screen.queryByText("Welcome")).toBeNull()
    expect(asked).toEqual([null])

    fireEvent.click(within(nav).getByRole("button", { name: "Projects" }))
    expect(await screen.findByText("Welcome")).toBeTruthy()
  })
})
