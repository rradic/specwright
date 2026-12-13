import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge } from "../bridge/fakeBridge"
import { AgentPicker } from "./AgentPicker"

function renderPicker(claude: boolean) {
  render(
    <BridgeProvider bridge={createFakeBridge({ agents: async () => ({ claude }) })}>
      <QueryClientProvider client={new QueryClient()}>
        <AgentPicker />
      </QueryClientProvider>
    </BridgeProvider>
  )
  return screen.getByRole("group", { name: "Agent" })
}

describe("the agent picker (#43)", () => {
  it("shows Claude Code as not found, in words, when claude is not on the PATH", async () => {
    const picker = renderPicker(false)
    expect(await within(picker).findByRole("img", { name: "Claude Code not found on the PATH" })).toBeTruthy()
    expect(picker.textContent).toBe("Claude Codenot found")
  })

  it("shows Claude Code as found when claude is on the PATH", async () => {
    const picker = renderPicker(true)
    expect(await within(picker).findByRole("img", { name: "Claude Code found on the PATH" })).toBeTruthy()
    expect(picker.textContent).toBe("Claude Code")
  })
})
