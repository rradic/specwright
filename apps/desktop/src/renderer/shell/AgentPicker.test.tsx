import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { AgentPicker } from "./AgentPicker"

function renderPicker(claude: boolean, overrides: FakeBridgeImpl = {}) {
  render(
    <BridgeProvider bridge={createFakeBridge({ agents: async () => ({ claude }), ...overrides })}>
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
    expect(within(picker).getByText("not found")).toBeTruthy()
  })

  it("shows Claude Code as found when claude is on the PATH", async () => {
    const picker = renderPicker(true)
    expect(await within(picker).findByRole("img", { name: "Claude Code found on the PATH" })).toBeTruthy()
    expect(within(picker).getByText("Claude Code")).toBeTruthy()
    expect(within(picker).queryByText("not found")).toBeNull()
  })

  it("chooses the model for new sessions, and puts the stored one back with the reason when the choice does not save (#59)", async () => {
    const chosen: string[] = []
    const picker = renderPicker(true, {
      chatModel: async () => "claude-sonnet-5-5",
      chatSetDefaultModel: async (model) => {
        chosen.push(model)
        if (model === "claude-haiku-5-5") throw new Error("disk full")
        return model
      }
    })
    const select = (await within(picker).findByRole("combobox", { name: "Model for new sessions" })) as HTMLSelectElement
    expect(select.value).toBe("claude-sonnet-5-5")

    fireEvent.change(select, { target: { value: "claude-opus-5-5" } })
    await waitFor(() => expect(select.value).toBe("claude-opus-5-5"))
    fireEvent.change(select, { target: { value: "claude-haiku-5-5" } })

    expect(await within(picker).findByRole("alert")).toHaveProperty("textContent", "Model not changed: disk full")
    await waitFor(() => expect(select.value).toBe("claude-opus-5-5"))
    expect(chosen).toEqual(["claude-opus-5-5", "claude-haiku-5-5"])
  })
})
