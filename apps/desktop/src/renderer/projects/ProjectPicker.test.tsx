import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { RecentProject } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { ProjectPicker } from "./ProjectPicker"

const recents: RecentProject[] = [
  { path: "/Users/dev/fresh", name: "fresh", source: "unset", lastOpened: "2026-12-04T10:00:00.000Z" },
  { path: "/Users/dev/shop", name: "shop", source: "github", lastOpened: "2026-12-03T10:00:00.000Z" }
]

function renderPicker() {
  const opened: string[] = []
  const bridge = createFakeBridge({
    projectInfo: async (path) => ({ path, name: "fresh", source: "unset" }),
    recentProjects: async () => recents,
    openProject: async (path) => {
      opened.push(path)
      return undefined
    }
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectPicker project="/Users/dev/fresh" />
    </BridgeProvider>
  )
  return opened
}

describe("ProjectPicker", () => {
  it("shows the project's name, path and a Not set up chip before onboarding", async () => {
    renderPicker()

    const picker = await screen.findByRole("button", { name: "Project fresh, /Users/dev/fresh" })
    expect(within(picker).getByText("Not set up")).toBeTruthy()
  })

  it("lists recent projects and Open folder…, and opens the one chosen", async () => {
    const opened = renderPicker()

    fireEvent.click(await screen.findByRole("button", { name: "Project fresh, /Users/dev/fresh" }))
    const menu = await screen.findByRole("menu", { name: "Recent projects" })
    expect(within(menu).getByRole("menuitem", { name: "Open folder…" })).toBeTruthy()
    fireEvent.click(await within(menu).findByRole("menuitem", { name: /shop/ }))

    await waitFor(() => expect(opened).toEqual(["/Users/dev/shop"]))
    expect(screen.queryByRole("menu")).toBeNull()
  })
})
