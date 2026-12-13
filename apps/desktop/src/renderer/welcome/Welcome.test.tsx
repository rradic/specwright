import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { RecentProject } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { Welcome } from "./Welcome"

const recents: RecentProject[] = [
  { path: "/Users/dev/shop", name: "shop", source: "github", lastOpened: "2026-12-04T10:00:00.000Z" },
  { path: "/Users/dev/notes", name: "notes", source: "local", lastOpened: "2026-12-03T10:00:00.000Z" },
  { path: "/Users/dev/new-thing", name: "new-thing", source: "unset", lastOpened: "2026-12-02T10:00:00.000Z" }
]

function renderWelcome(overrides: FakeBridgeImpl = {}) {
  const calls: { channel: string; payload?: unknown }[] = []
  const bridge = createFakeBridge({
    recentProjects: async () => recents,
    openProject: async (path) => {
      calls.push({ channel: "openProject", payload: path })
      return undefined
    },
    openFolder: async () => {
      calls.push({ channel: "openFolder" })
      return undefined
    },
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <Welcome />
    </BridgeProvider>
  )
  return calls
}

describe("Welcome", () => {
  it("lists recent projects with name, path and source, newest first", async () => {
    renderWelcome()

    const list = await screen.findByRole("list", { name: "Recent projects" })
    const items = within(list).getAllByRole("listitem")
    expect(items.map((item) => item.textContent)).toEqual([
      "shop/Users/dev/shopGitHub",
      "notes/Users/dev/notesLocal",
      "new-thing/Users/dev/new-thingNot set up"
    ])
  })

  it("opens the chosen recent project", async () => {
    const calls = renderWelcome()

    fireEvent.click(await screen.findByRole("button", { name: /notes/ }))

    await waitFor(() => expect(calls).toEqual([{ channel: "openProject", payload: "/Users/dev/notes" }]))
  })

  it("asks for a folder from Open folder…", async () => {
    const calls = renderWelcome()

    fireEvent.click(screen.getByRole("button", { name: "Open folder…" }))

    await waitFor(() => expect(calls).toEqual([{ channel: "openFolder" }]))
  })

  it("says there are no recent projects yet on a first launch", async () => {
    renderWelcome({ recentProjects: async () => [] })

    expect(await screen.findByText("No recent projects yet.")).toBeTruthy()
  })
})
