import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import type { ScreenDefinition, ScreenId } from "../screens/registry"
import { Shell } from "./Shell"

const Icon = () => <svg aria-hidden="true" />
const Body = () => null
const screenDef = (id: ScreenId): ScreenDefinition => ({ id, label: `screen.${id}`, icon: Icon, component: Body })

function renderShell(props: Partial<Parameters<typeof Shell>[0]> = {}, bridge = createFakeBridge()) {
  return render(
    <BridgeProvider bridge={bridge}>
      <Shell screens={[]} {...props} />
    </BridgeProvider>
  )
}

describe("Shell", () => {
  it("renders the top bar, activity bar and status bar by role and label", async () => {
    renderShell({}, createFakeBridge({ appVersion: async () => "1.2.3" }))

    expect(screen.getByRole("banner", { name: "Project bar" })).toBeTruthy()
    expect(screen.getByRole("navigation", { name: "Screens" })).toBeTruthy()
    const status = screen.getByRole("contentinfo", { name: "Status" })
    expect(await within(status).findByText("Specwright 1.2.3")).toBeTruthy()
  })

  it("shows only Settings in the activity bar when no screen is registered", () => {
    renderShell()

    const bar = screen.getByRole("navigation", { name: "Screens" })
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label"))
    ).toEqual(["Settings"])
  })

  it("shows exactly the registered screens in the prototype's order, Settings last", () => {
    renderShell({ screens: ["sessions", "build", "chat", "library", "graph", "uml", "kanban"].map((id) => screenDef(id as ScreenId)) })

    const bar = screen.getByRole("navigation", { name: "Screens" })
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label"))
    ).toEqual([
      "Chat, specs and artifacts",
      "Ticket graph and rounds",
      "Kanban and lane",
      "Build: terminal and logs",
      "Code and UML",
      "Knowledge, skills and rules",
      "All sessions",
      "Settings"
    ])
  })

  it("hides the decisions counter at zero and shows it when decisions wait", () => {
    const { rerender } = renderShell({ decisionsWaiting: 0 })
    expect(screen.queryByText(/decisions? waiting/)).toBeNull()

    rerender(
      <BridgeProvider bridge={createFakeBridge()}>
        <Shell screens={[]} decisionsWaiting={2} />
      </BridgeProvider>
    )
    expect(screen.getByText("2 decisions waiting")).toBeTruthy()
  })

  it("gives every activity-bar target at least 32 px", () => {
    renderShell({ screens: [screenDef("chat"), screenDef("graph")] })

    for (const button of within(screen.getByRole("navigation", { name: "Screens" })).getAllByRole("button")) {
      const style = getComputedStyle(button)
      expect(Number.parseFloat(style.width)).toBeGreaterThanOrEqual(32)
      expect(Number.parseFloat(style.height)).toBeGreaterThanOrEqual(32)
    }
  })
})
