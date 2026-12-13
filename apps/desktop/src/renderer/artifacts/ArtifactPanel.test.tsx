import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ArtifactView, ItemView, SaveItemResult } from "../../shared/bridge"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { ArtifactPanel } from "./ArtifactPanel"
import { initialArtifactPanel, useArtifactPanel } from "./store"

// Monaco needs a real browser; a textarea stands in for it with the same props.
vi.mock("./Editor", () => ({
  CodeEditor: (p: { value: string; readOnly: boolean; label: string; onChange?: (v: string) => void }) => (
    <textarea aria-label={p.label} value={p.value} readOnly={p.readOnly} onChange={(e) => p.onChange?.(e.target.value)} />
  )
}))

const PROJECT = "/work/shop"

function renderPanel(overrides: FakeBridgeImpl) {
  const calls: { name: string; payload: unknown }[] = []
  const bridge = createFakeBridge({ refresh: async () => undefined, ...overrides })
  render(
    <BridgeProvider bridge={bridge}>
      <ProjectData project={PROJECT} client={new QueryClient()}>
        <ArtifactPanel />
      </ProjectData>
    </BridgeProvider>
  )
  return { bridge, calls }
}

beforeEach(() => {
  useArtifactPanel.setState(initialArtifactPanel)
})

describe("the artifact panel (#61)", () => {
  it("previews a markdown file rendered, edits it in the editor and saves it", async () => {
    const saved: unknown[] = []
    renderPanel({
      chatArtifact: async ({ id }) => ({ id, path: `${PROJECT}/docs/plan.md`, before: null, after: "# Plan\n\nShip it.\n" }),
      chatSaveFile: async (payload) => {
        saved.push(payload)
        return undefined
      }
    })
    useArtifactPanel.getState().open({ kind: "file", session: "s-1", id: "t1", path: `${PROJECT}/docs/plan.md` })

    expect(await screen.findByRole("heading", { name: "Plan" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: "docs/plan.md" }).getAttribute("aria-selected")).toBe("true")

    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const editor = screen.getByRole("textbox", { name: "docs/plan.md, editor" }) as HTMLTextAreaElement
    expect(editor.value).toBe("# Plan\n\nShip it.\n")
    fireEvent.change(editor, { target: { value: "# Plan\n\nShip it today.\n" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(saved).toEqual([{ session: "s-1", id: "t1", content: "# Plan\n\nShip it today.\n" }]))
  })

  it("previews code read-only in the editor", async () => {
    renderPanel({ chatArtifact: async ({ id }) => ({ id, path: `${PROJECT}/src/a.ts`, before: null, after: "export const a = 1\n" }) })
    useArtifactPanel.getState().open({ kind: "file", session: "s-1", id: "t1", path: `${PROJECT}/src/a.ts` })

    const preview = (await screen.findByRole("textbox", { name: "src/a.ts, read-only" })) as HTMLTextAreaElement
    expect(preview.readOnly).toBe(true)
    expect(preview.value).toBe("export const a = 1\n")
  })

  it('says "Changed by the agent" when the agent writes a file being edited, and keeps the unsaved text', async () => {
    let after = "one\n"
    const { bridge } = renderPanel({
      chatArtifact: async ({ id }): Promise<ArtifactView> => ({ id, path: `${PROJECT}/a.ts`, before: null, after })
    })
    useArtifactPanel.getState().open({ kind: "file", session: "s-1", id: "t1", path: `${PROJECT}/a.ts` })
    await screen.findByRole("textbox", { name: "a.ts, read-only" })
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(screen.getByRole("textbox", { name: "a.ts, editor" }), { target: { value: "mine\n" } })

    after = "agent's\n"
    bridge.emit("chatUpdated", { kind: "artifact", session: "s-1", id: "t1", path: `${PROJECT}/a.ts` })

    expect(await screen.findByText(/Changed by the agent/)).toBeTruthy()
    expect((screen.getByRole("textbox", { name: "a.ts, editor" }) as HTMLTextAreaElement).value).toBe("mine\n")
  })

  it("saves a ticket through the tracker, and on a conflict shows the diff with Overwrite and Load theirs", async () => {
    const saves: { body: string; hash: string }[] = []
    let answer: SaveItemResult = { ok: false, theirs: "Their body\n", hash: "h2" }
    renderPanel({
      item: async ({ number }): Promise<ItemView> => ({ number, title: "Login", body: "Old body\n", hash: "h1" }),
      saveItem: async ({ body, hash }) => {
        saves.push({ body, hash })
        return answer
      }
    })
    useArtifactPanel.getState().open({ kind: "item", number: 7 })

    expect(await screen.findByRole("tab", { name: "#7 Login" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(screen.getByRole("textbox", { name: "#7 Login, editor" }), { target: { value: "My body\n" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const conflict = await screen.findByRole("region", { name: "#7 changed since you opened it" })
    expect(within(conflict).getByText("Their body")).toBeTruthy()
    expect(within(conflict).getByText("My body")).toBeTruthy()

    answer = { ok: true, hash: "h3" }
    fireEvent.click(within(conflict).getByRole("button", { name: "Overwrite" }))
    await waitFor(() =>
      expect(saves).toEqual([
        { body: "My body\n", hash: "h1" },
        { body: "My body\n", hash: "h2" }
      ])
    )
    await waitFor(() => expect(screen.queryByRole("region", { name: "#7 changed since you opened it" })).toBeNull())
  })

  it("Load theirs replaces the edit with their text", async () => {
    renderPanel({
      item: async ({ number }): Promise<ItemView> => ({ number, title: "Login", body: "Old body\n", hash: "h1" }),
      saveItem: async () => ({ ok: false, theirs: "Their body\n", hash: "h2" })
    })
    useArtifactPanel.getState().open({ kind: "item", number: 7 })
    await screen.findByRole("tab", { name: "#7 Login" })
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(screen.getByRole("textbox", { name: "#7 Login, editor" }), { target: { value: "My body\n" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    fireEvent.click(await screen.findByRole("button", { name: "Load theirs" }))

    expect((screen.getByRole("textbox", { name: "#7 Login, editor" }) as HTMLTextAreaElement).value).toBe("Their body\n")
    expect(screen.queryByRole("region", { name: "#7 changed since you opened it" })).toBeNull()
  })

  it("switches tabs, goes fullscreen and closes the active tab", async () => {
    renderPanel({
      chatArtifact: async ({ id }) => ({ id, path: `${PROJECT}/${id}.ts`, before: null, after: "x\n" }),
      item: async ({ number }): Promise<ItemView> => ({ number, title: "Login", body: "Body\n", hash: "h1" })
    })
    useArtifactPanel.getState().open({ kind: "file", session: "s-1", id: "a", path: `${PROJECT}/a.ts` })
    useArtifactPanel.getState().open({ kind: "item", number: 7 })

    fireEvent.click(await screen.findByRole("tab", { name: "a.ts" }))
    expect(await screen.findByRole("textbox", { name: "a.ts, read-only" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }))
    expect(useArtifactPanel.getState().fullscreen).toBe(true)
    expect(screen.getByRole("button", { name: "Exit fullscreen" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Close a.ts" }))
    expect(screen.queryByRole("tab", { name: "a.ts" })).toBeNull()
    expect(screen.getByRole("tab", { name: "#7 Login" }).getAttribute("aria-selected")).toBe("true")
  })
})
