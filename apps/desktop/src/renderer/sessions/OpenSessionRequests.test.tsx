import { act, render, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import type { ProjectTabs } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { initialUiState, useUiStore } from "../ui/store"
import { OpenSessionRequests } from "./OpenSessionRequests"

const PROJECT = "/work/shop"

beforeEach(() => {
  useUiStore.setState(initialUiState)
})

describe("a project window asked to open a session (#81)", () => {
  it("opens the session it was opened for beside its saved tabs, and saves them", async () => {
    const saved: ProjectTabs[] = []
    const bridge = createFakeBridge({
      takeSessionToOpen: async (window) => (window === PROJECT ? { session: "s-1", seq: 3 } : null),
      tabs: async () => ({ tabs: [{ kind: "spec", ref: "7" }], active: { kind: "spec", ref: "7" } }),
      saveTabs: async ({ tabs }) => {
        saved.push(tabs)
        return undefined
      }
    })
    render(
      <BridgeProvider bridge={bridge}>
        <OpenSessionRequests project={PROJECT} />
      </BridgeProvider>
    )

    const expected = {
      tabs: [
        { kind: "spec", ref: "7" },
        { kind: "session", ref: "s-1" }
      ],
      active: { kind: "session", ref: "s-1" }
    }
    await waitFor(() => expect(saved).toEqual([expected]))
    expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-1" })
    expect(useUiStore.getState().revealedBlock).toEqual({ session: "s-1", seq: 3 })
  })

  it("opens a session another window sent while it is open", async () => {
    const bridge = createFakeBridge({ takeSessionToOpen: async () => null, saveTabs: async () => undefined })
    render(
      <BridgeProvider bridge={bridge}>
        <OpenSessionRequests project={PROJECT} />
      </BridgeProvider>
    )
    act(() => bridge.emit("openSession", { session: "s-2" }))
    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-2" }))
  })
})
