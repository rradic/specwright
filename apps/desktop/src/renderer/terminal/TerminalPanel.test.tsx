import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { ShellView } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { Chat } from "../chat/Chat"
import { ProjectData } from "../data/ProjectData"

const PROJECT = "/work/shop"

/** The Chat screen over a fake main that opens shells in order and records the shell calls made. */
function renderPanel(open: readonly ShellView[] = [], overrides: FakeBridgeImpl = {}) {
  const calls: { name: string; payload: unknown }[] = []
  let opened = open.length
  const bridge = createFakeBridge({
    shells: async () => open,
    shellOpen: async (payload) => {
      calls.push({ name: "open", payload })
      opened += 1
      return { id: `shell-${opened}`, number: opened, output: "", end: 0 }
    },
    shellClose: async (payload) => {
      calls.push({ name: "close", payload })
      return undefined
    },
    shellInput: async () => undefined,
    shellResize: async () => undefined,
    refresh: async () => undefined,
    ...overrides
  })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <Chat />
      </ProjectData>
    </BridgeProvider>
  )
  return { bridge, calls }
}

const panel = () => screen.getByRole("region", { name: "Terminal panel" })
const shellTabs = () =>
  within(screen.getByRole("tablist", { name: "Shells" }))
    .queryAllByRole("tab")
    .map((tab) => tab.textContent)

describe("the terminal panel (#65)", () => {
  it("sits under the artifact panel beside the chat, with Terminal and Problems tabs", async () => {
    renderPanel()
    const side = screen.getByRole("complementary", { name: "Artifacts and terminal" })
    expect(within(side).getByRole("region", { name: "Artifacts" })).toBeTruthy()
    expect(within(side).getByRole("region", { name: "Terminal panel" })).toBeTruthy()

    const terminalTab = within(panel()).getByRole("tab", { name: "Terminal" })
    expect(terminalTab.getAttribute("aria-selected")).toBe("true")
    fireEvent.click(within(panel()).getByRole("tab", { name: "Problems" }))
    expect(within(panel()).getByRole("tabpanel", { name: "Problems" }).textContent).toContain("No problems.")
    expect(within(panel()).queryByRole("tablist", { name: "Shells" })).toBeNull()
  })

  it("opens a new shell in the project's root on New shell, as a tab of its own, and closes it", async () => {
    const { calls } = renderPanel()
    fireEvent.click(await within(panel()).findByRole("button", { name: "New shell" }))
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))
    fireEvent.click(within(panel()).getByRole("button", { name: "New shell" }))
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1", "Shell 2"]))
    expect(screen.getByRole("tab", { name: "Shell 2" }).getAttribute("aria-selected")).toBe("true")
    expect(calls.filter((c) => c.name === "open").map((c) => (c.payload as { project: string }).project)).toEqual([PROJECT, PROJECT])

    fireEvent.click(screen.getByRole("button", { name: "Close Shell 1" }))
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 2"]))
    expect(calls.at(-1)).toEqual({ name: "close", payload: "shell-1" })
  })

  it("shows the shells still open from before, and drops one when it exits by itself", async () => {
    const { bridge } = renderPanel([
      { id: "shell-1", number: 1, output: "$ ", end: 2 },
      { id: "shell-4", number: 4, output: "$ ", end: 2 }
    ])
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1", "Shell 4"]))
    act(() => bridge.emit("shellEvent", { kind: "exit", shell: "shell-1", code: 0 }))
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 4"]))
  })

  it("hides to a bar and comes back, and maximizes over the artifact panel but never over the chat", async () => {
    renderPanel([{ id: "shell-1", number: 1, output: "", end: 0 }])
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))

    fireEvent.click(within(panel()).getByRole("button", { name: "Maximize terminal" }))
    expect(screen.queryByRole("region", { name: "Artifacts" })).toBeNull()
    expect(screen.getByRole("region", { name: "Session" })).toBeTruthy()
    fireEvent.click(within(panel()).getByRole("button", { name: "Restore terminal" }))
    expect(screen.getByRole("region", { name: "Artifacts" })).toBeTruthy()

    fireEvent.click(within(panel()).getByRole("button", { name: "Hide terminal" }))
    expect(within(panel()).queryByRole("tablist", { name: "Shells" })).toBeNull()
    expect(screen.getByRole("region", { name: "Artifacts" })).toBeTruthy()
    fireEvent.click(within(panel()).getByRole("button", { name: "Show terminal" }))
    expect(shellTabs()).toEqual(["Shell 1"])
  })

  it("toggles with ⌃`, opening a shell when it shows with none open", async () => {
    const { calls } = renderPanel()
    await within(panel()).findByRole("button", { name: "New shell" })
    fireEvent.keyDown(window, { key: "`", code: "Backquote", ctrlKey: true })
    expect(within(panel()).queryByRole("tab", { name: "Terminal" })).toBeNull()
    expect(calls).toEqual([])
    fireEvent.keyDown(window, { key: "`", code: "Backquote", ctrlKey: true })
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))
    expect(calls.map((c) => c.name)).toEqual(["open"])
  })

  it("toggles with ⌃` even when a focused element stops the key from bubbling, as xterm's textarea does", async () => {
    renderPanel()
    await within(panel()).findByRole("button", { name: "New shell" })
    const field = document.createElement("textarea")
    field.addEventListener("keydown", (event) => event.stopPropagation())
    document.body.append(field)
    field.focus()
    fireEvent.keyDown(field, { key: "`", code: "Backquote", ctrlKey: true })
    expect(within(panel()).queryByRole("tab", { name: "Terminal" })).toBeNull()
    field.remove()
  })
})
