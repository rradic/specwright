import { QueryClient } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import type { Problem, ShellOutput, ShellView } from "../../shared/bridge"
import { initialArtifactPanel, useArtifactPanel } from "../artifacts/store"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { Chat } from "../chat/Chat"
import { ProjectData } from "../data/ProjectData"
import { initialUiState, useUiStore } from "../ui/store"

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

beforeEach(() => {
  useUiStore.setState(initialUiState)
  useArtifactPanel.setState(initialArtifactPanel)
})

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

  it("labels a shell Specwright opened with a prepared command, and only that one (#68)", async () => {
    renderPanel([
      { id: "shell-1", number: 1, output: "$ ", end: 2 },
      { id: "shell-2", number: 2, output: "$ git merge-tree", end: 16, prepared: "git merge-tree" }
    ])
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1", "Shell 2"]))
    expect(within(panel()).getByText("Prepared command, press Enter to run")).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Shell 1" }))
    expect(within(panel()).queryByText("Prepared command, press Enter to run")).toBeNull()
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

describe("⌘I (#66)", () => {
  const session = { id: "s-1", project: PROJECT, title: "Fix tests", permissionMode: "default", created: "t", updated: "t" } as const

  /** The panel with one open shell, the session s-1 active, and main answering `shellOutput` with `output`. */
  function renderWithSession(output: ShellOutput | undefined) {
    useUiStore.setState({ ...initialUiState, tabs: [{ kind: "session", ref: "s-1" }], activeTab: { kind: "session", ref: "s-1" } })
    const sent: unknown[] = []
    renderPanel([{ id: "shell-1", number: 1, output: "$ ", end: 2 }], {
      chatSession: async () => ({ session, status: { working: false, queued: [] }, events: [] }),
      chatSessions: async () => [{ session, status: { working: false, queued: [] } }],
      chatSend: async (payload) => {
        sent.push(payload)
        return undefined
      },
      shellOutput: async (shell) => (shell === "shell-1" ? output : undefined)
    })
    return { sent }
  }
  const pressCmdI = () =>
    fireEvent.keyDown(within(panel()).getByRole("tabpanel", { name: "Terminal" }), { key: "i", code: "KeyI", metaKey: true })

  it("puts the last command's output in the active session's composer as an attachment, without sending it", async () => {
    const { sent } = renderWithSession({ source: "command", command: "pnpm test", exitCode: 1, text: "1 failed" })
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))
    const composer = await screen.findByRole("textbox", { name: "Message" })

    pressCmdI()

    const attached = await screen.findByRole("list", { name: "Attached" })
    expect(within(attached).getByText("Shell 1: pnpm test")).toBeTruthy()
    expect(sent).toEqual([])

    fireEvent.change(composer, { target: { value: "Why does it fail?" } })
    fireEvent.keyDown(composer, { key: "Enter" })
    await waitFor(() =>
      expect(sent).toEqual([
        {
          session: "s-1",
          text: "Why does it fail?",
          chips: [{ kind: "terminal", label: "Shell 1: pnpm test", text: "1 failed", command: "pnpm test", exitCode: 1 }]
        }
      ])
    )
  })

  it("attaches the shell's last lines when it runs without integration", async () => {
    renderWithSession({ source: "lines", text: "a\nb" })
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))
    await screen.findByRole("textbox", { name: "Message" })
    pressCmdI()
    const attached = await screen.findByRole("list", { name: "Attached" })
    expect(within(attached).getByText("Shell 1: last 200 lines")).toBeTruthy()
  })

  it("says why nothing was attached when no session is open", async () => {
    renderPanel([{ id: "shell-1", number: 1, output: "$ ", end: 2 }], {
      shellOutput: async () => ({ source: "lines", text: "a" })
    })
    await waitFor(() => expect(shellTabs()).toEqual(["Shell 1"]))
    pressCmdI()
    expect((await within(panel()).findByRole("alert")).textContent).toBe("Open a session to ask about this output.")
  })
})

/** One of each kind the engine collects, as `problems` returns them. */
const PROBLEMS: readonly Problem[] = [
  {
    source: "tracker",
    level: "error",
    kind: "malformed",
    target: { kind: "file", path: "specs/1-chat/4-sidebar.md" }
  },
  { source: "tracker", level: "warning", kind: "orphan", target: { kind: "file", path: "specs/9-stray.md" } },
  {
    source: "touches",
    level: "warning",
    ticket: 7,
    warning: { kind: "new-key", key: "desktop:chatt", suggestion: "desktop:chat" },
    target: { kind: "item", number: 7 }
  },
  { source: "placeholder", level: "warning", name: "STYLE_GUIDE", target: { kind: "file", path: ".specwright/prompts/implementer.md" } },
  {
    source: "gate",
    level: "error",
    spec: 1,
    lane: "spec-1-chat",
    gate: "merge",
    at: "2026-12-01T10:00:05.000Z",
    ticket: 4,
    target: { kind: "gate", spec: 1, run: "2026-12-01T10-00-00Z", ticket: 4 }
  }
]

describe("the Problems tab (#67)", () => {
  const openProblems = async () => {
    const tab = await within(panel()).findByRole("tab", { name: "Problems 5" })
    fireEvent.click(tab)
    return within(panel()).getByRole("tabpanel", { name: "Problems 5" })
  }
  const group = (list: HTMLElement, name: string) =>
    within(within(list).getByRole("group", { name }))
      .getAllByRole("button")
      .map((b) => b.textContent)

  it("shows the count on its tab and lists the problems grouped by where they come from", async () => {
    renderPanel([], { problems: async () => PROBLEMS })
    const list = await openProblems()

    expect(group(list, "Tracker")).toEqual([
      "ErrorSkipped: the file could not be parsed.specs/1-chat/4-sidebar.md",
      "WarningNo spec has it.specs/9-stray.md"
    ])
    expect(group(list, "Touches")).toEqual(["Warning`desktop:chatt` is new in this project; did you mean `desktop:chat`?#7"])
    expect(group(list, "Prompt placeholders")).toEqual([
      "Warning{{STYLE_GUIDE}} is not filled by anything.specwright/prompts/implementer.md"
    ])
    expect(group(list, "Gates")).toEqual(["Errorspec-1-chat: the merge gate is red on #4.Open the gate's output"])
  })

  it("says so when there are no problems, with no count on the tab", async () => {
    renderPanel()
    fireEvent.click(within(panel()).getByRole("tab", { name: "Problems" }))
    expect(within(panel()).getByRole("tabpanel", { name: "Problems" }).textContent).toContain("No problems.")
  })

  it("opens a file in the artifact panel, read-only", async () => {
    const read: unknown[] = []
    renderPanel([], {
      problems: async () => PROBLEMS,
      projectFile: async (payload) => {
        read.push(payload)
        return { path: payload.path, content: "Build {{ISSUE}}.\n\nMind {{STYLE_GUIDE}}.\n" }
      }
    })
    const list = await openProblems()
    fireEvent.click(within(list).getByRole("button", { name: /STYLE_GUIDE/ }))

    const artifacts = screen.getByRole("region", { name: "Artifacts" })
    await waitFor(() => expect(within(artifacts).getByRole("tab", { name: ".specwright/prompts/implementer.md" })).toBeTruthy())
    await waitFor(() => expect(artifacts.textContent).toContain("Mind {{STYLE_GUIDE}}."))
    expect(read).toEqual([{ project: PROJECT, path: ".specwright/prompts/implementer.md" }])
  })

  it("opens a ticket in the artifact panel", async () => {
    renderPanel([], {
      problems: async () => PROBLEMS,
      item: async ({ number }) => ({ number, title: "Terminal tabs", body: "## Touches\n\n- `desktop:chatt`\n", hash: "h" })
    })
    const list = await openProblems()
    fireEvent.click(within(list).getByRole("button", { name: /desktop:chatt/ }))

    const artifacts = screen.getByRole("region", { name: "Artifacts" })
    await waitFor(() => expect(within(artifacts).getByRole("tab", { name: "#7 Terminal tabs" })).toBeTruthy())
  })

  it("opens a red gate's output on the lane's Build screen, on the worker it checked", async () => {
    renderPanel([], { problems: async () => PROBLEMS })
    const list = await openProblems()
    fireEvent.click(within(list).getByRole("button", { name: /merge gate is red/ }))

    const ui = useUiStore.getState()
    expect(ui.activeTab).toEqual({ kind: "run", ref: "1" })
    expect(ui.screens["run:1"]).toBe("build")
    expect(ui.buildFocus).toEqual({ spec: 1, run: "2026-12-01T10-00-00Z", ticket: 4 })
  })
})

describe("inclusion problems in the Problems tab (#75)", () => {
  const INCLUSION: readonly Problem[] = [
    {
      source: "inclusion",
      level: "warning",
      kind: "missing-global",
      name: "knowledge/billing.md",
      target: { kind: "file", path: ".specwright/local.yaml" }
    },
    { source: "inclusion", level: "warning", kind: "tokens", role: "implementer", tokens: 23_456, target: { kind: "library" } }
  ]

  it("lists a missing global item and a role over 20k tokens, and opens the Library from the warning", async () => {
    renderPanel([], { problems: async () => INCLUSION })
    fireEvent.click(await within(panel()).findByRole("tab", { name: "Problems 2" }))
    const list = within(panel()).getByRole("tabpanel", { name: "Problems 2" })

    expect(
      within(within(list).getByRole("group", { name: "Inclusion" }))
        .getAllByRole("button")
        .map((b) => b.textContent)
    ).toEqual([
      "Warning~/.specwright/knowledge/billing.md is set in local.yaml but is not on this machine.specwright/local.yaml",
      "WarningImplementer gets about 23,456 tokens from Always items, over 20,000.Open the Library"
    ])

    fireEvent.click(within(list).getByRole("button", { name: /23,456 tokens/ }))
    expect(useUiStore.getState().screens[""]).toBe("library")
  })
})

describe("the roles map's drift in the Problems tab (#79)", () => {
  it("says the map differs from the settings and Regenerate rewrites it, then reads Problems again", async () => {
    let drifted = true
    const regenerated: string[] = []
    renderPanel([], {
      problems: async () =>
        drifted
          ? [{ source: "inclusion", level: "warning", kind: "roles-drift", target: { kind: "file", path: ".specwright/roles.md" } }]
          : [],
      regenerateRolesMap: async (project) => {
        regenerated.push(project)
        drifted = false
        return undefined
      }
    })
    fireEvent.click(await within(panel()).findByRole("tab", { name: "Problems 1" }))
    const list = within(panel()).getByRole("tabpanel", { name: "Problems 1" })
    expect(within(list).getByRole("button", { name: /\.specwright\/roles\.md differs from the inclusion settings/ }).textContent).toBe(
      "Warning.specwright/roles.md differs from the inclusion settings (edited by hand, or project.yaml changed).specwright/roles.md"
    )

    fireEvent.click(within(list).getByRole("button", { name: "Regenerate" }))

    await waitFor(() => expect(within(panel()).getByRole("tab", { name: "Problems" })).toBeTruthy())
    expect(regenerated).toEqual([PROJECT])
  })

  it("reads Problems again when a file changes outside the app, with the Library closed", async () => {
    let drifted = false
    const { bridge } = renderPanel([], {
      problems: async () =>
        drifted
          ? [{ source: "inclusion", level: "warning", kind: "roles-drift", target: { kind: "file", path: ".specwright/roles.md" } }]
          : []
    })
    await within(panel()).findByRole("tab", { name: "Problems" })
    drifted = true
    act(() => bridge.emit("libraryChanged", null))
    expect(await within(panel()).findByRole("tab", { name: "Problems 1" })).toBeTruthy()
  })
})
