import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { RunNotification } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { activeScreenOf, initialUiState, useUiStore } from "../ui/store"
import { RunToasts } from "./RunToasts"

const PROJECT = "/work/shop"
const FAILED: RunNotification = { project: PROJECT, spec: 7, title: "Spec #7: ticket #12 failed", body: "tests failed" }

function renderToasts(overrides: FakeBridgeImpl = {}) {
  const bridge = createFakeBridge(overrides)
  render(
    <BridgeProvider bridge={bridge}>
      <RunToasts project={PROJECT} />
    </BridgeProvider>
  )
  return bridge
}

const activeBuild = () => {
  const s = useUiStore.getState()
  return { tab: s.activeTab, screen: activeScreenOf(s) }
}

beforeEach(() => useUiStore.setState({ ...initialUiState }))
afterEach(cleanup)

describe("run notifications in a focused window (#56)", () => {
  it("shows a run's notification as a toast, whose Open Build opens the lane's Build tab", async () => {
    const bridge = renderToasts()

    act(() => bridge.emit("runNotification", FAILED))

    const toast = await screen.findByRole("status", { name: FAILED.title })
    expect(toast.textContent).toContain("tests failed")
    fireEvent.click(within(toast).getByRole("button", { name: "Open Build" }))
    expect(activeBuild()).toEqual({ tab: { kind: "run", ref: "7" }, screen: "build" })
    expect(screen.queryByRole("status", { name: FAILED.title })).toBeNull()
  })

  it("closes a toast on Dismiss without opening anything", async () => {
    const bridge = renderToasts()
    act(() => bridge.emit("runNotification", FAILED))

    fireEvent.click(within(await screen.findByRole("status", { name: FAILED.title })).getByRole("button", { name: "Dismiss" }))

    expect(screen.queryByRole("status", { name: FAILED.title })).toBeNull()
    expect(useUiStore.getState().activeTab).toBeUndefined()
  })

  it("opens the Build tab a clicked OS notification asks for, live or as the window loads", async () => {
    const bridge = renderToasts({ takeBuildToOpen: async () => 3 })
    await waitFor(() => expect(activeBuild()).toEqual({ tab: { kind: "run", ref: "3" }, screen: "build" }))

    act(() => bridge.emit("openBuild", 7))

    expect(activeBuild()).toEqual({ tab: { kind: "run", ref: "7" }, screen: "build" })
  })
})
