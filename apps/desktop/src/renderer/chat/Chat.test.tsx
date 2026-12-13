import { QueryClient } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionEvent, SessionView } from "../../shared/bridge"
import { initialArtifactPanel, useArtifactPanel } from "../artifacts/store"
import { BridgeProvider } from "../bridge/BridgeProvider"
import { createFakeBridge, type FakeBridgeImpl } from "../bridge/fakeBridge"
import { ProjectData } from "../data/ProjectData"
import { initialUiState, useUiStore } from "../ui/store"
import { Chat } from "./Chat"
import { useComposerInbox } from "./composerInbox"

// Monaco needs a real browser; a textarea stands in for it with the same props.
vi.mock("../artifacts/Editor", () => ({
  CodeEditor: (p: { value: string; readOnly: boolean; label: string }) => (
    <textarea aria-label={p.label} value={p.value} readOnly={p.readOnly} />
  )
}))

const PROJECT = "/work/shop"
const session = { id: "s-1", project: PROJECT, title: "Fix login", permissionMode: "default", created: "t", updated: "t" } as const
const event = (seq: number, block: SessionEvent["block"]): SessionEvent => ({ session: "s-1", seq, at: "t", block })

function renderChat(view: SessionView | undefined, overrides: FakeBridgeImpl = {}) {
  const calls: { name: string; payload: unknown }[] = []
  const bridge = createFakeBridge({
    chatSession: async () => {
      if (view === undefined) throw new Error("No session")
      return view
    },
    chatSessions: async () => (view ? [{ session: view.session, status: view.status }] : []),
    chatSend: async (payload) => {
      calls.push({ name: "send", payload })
      return undefined
    },
    chatInterrupt: async (payload) => {
      calls.push({ name: "interrupt", payload })
      return undefined
    },
    chatRename: async (payload) => {
      calls.push({ name: "rename", payload })
      return { ...session, title: payload.title }
    },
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

beforeEach(() => {
  useArtifactPanel.setState(initialArtifactPanel)
  useUiStore.setState({ ...initialUiState, tabs: [{ kind: "session", ref: "s-1" }], activeTab: { kind: "session", ref: "s-1" } })
})

describe("the session's model (#59)", () => {
  it("shows the session's model in its header and changes it", async () => {
    const changed: unknown[] = []
    renderChat(
      { session: { ...session, model: "claude-opus-5-5" }, status: { working: false, queued: [] }, events: [] },
      {
        chatSetModel: async (payload) => {
          changed.push(payload)
          return { ...session, model: payload.model }
        }
      }
    )
    const select = (await screen.findByRole("combobox", { name: "Model" })) as HTMLSelectElement
    expect(select.value).toBe("claude-opus-5-5")
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["Opus", "Sonnet", "Haiku"])

    fireEvent.change(select, { target: { value: "claude-sonnet-5-5" } })

    await waitFor(() => expect(select.value).toBe("claude-sonnet-5-5"))
    expect(changed).toEqual([{ session: "s-1", model: "claude-sonnet-5-5" }])
  })

  it("puts the model back with the reason when the change fails", async () => {
    renderChat(
      { session: { ...session, model: "claude-opus-5-5" }, status: { working: false, queued: [] }, events: [] },
      {
        chatSetModel: async () => {
          throw new Error("No session s-1")
        }
      }
    )
    const select = (await screen.findByRole("combobox", { name: "Model" })) as HTMLSelectElement
    fireEvent.change(select, { target: { value: "claude-haiku-5-5" } })

    expect(await screen.findByText("Model not changed: No session s-1")).toBeTruthy()
    expect(select.value).toBe("claude-opus-5-5")
  })
})

describe("Chat (#57)", () => {
  it("shows the user's message, the agent's text, and a tool step as a collapsed pill that opens", async () => {
    renderChat({
      session,
      status: { working: false, queued: [] },
      events: [
        event(1, { kind: "user", text: "Why does login fail?" }),
        event(2, { kind: "text", text: "Let me read it." }),
        event(3, { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"src/login.ts"}' }),
        event(4, { kind: "tool-result", id: "t1", output: "export function login() {}", isError: false })
      ]
    })

    expect(await screen.findByText("Why does login fail?")).toBeTruthy()
    expect(screen.getByText("Let me read it.")).toBeTruthy()
    const pill = screen.getByRole("button", { name: /Read src\/login\.ts/ })
    expect(pill.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("export function login() {}")).toBeNull()

    fireEvent.click(pill)

    expect(pill.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByText("export function login() {}")).toBeTruthy()
  })

  it("shows Stop only while the agent works, and Stop interrupts the turn", async () => {
    const { bridge, calls } = renderChat({
      session,
      status: { working: true, queued: [] },
      events: [event(1, { kind: "user", text: "Go" })]
    })

    fireEvent.click(await screen.findByRole("button", { name: "Stop" }))
    await waitFor(() => expect(calls).toContainEqual({ name: "interrupt", payload: "s-1" }))

    bridge.emit("chatUpdated", { kind: "status", session: "s-1", status: { working: false, queued: [] } })
    bridge.emit("chatUpdated", { kind: "event", event: event(2, { kind: "turn-end", reason: "interrupted" }) })
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull())
    expect(screen.getByText("Stopped by you")).toBeTruthy()
  })

  it("types the skill the command palette started the session with, without sending it (#84)", async () => {
    useComposerInbox.getState().putDraft("s-1", "/grill-with-docs ")
    const { calls } = renderChat({ session, status: { working: false, queued: [] }, events: [] })

    const box = await screen.findByRole("textbox", { name: "Message" })
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("/grill-with-docs "))
    expect(calls).toEqual([])
  })

  it("sends a message typed during a turn, and shows it as queued until the turn ends", async () => {
    const { bridge, calls } = renderChat({
      session,
      status: { working: true, queued: [] },
      events: [event(1, { kind: "user", text: "Go" })]
    })

    const box = await screen.findByRole("textbox", { name: "Message" })
    fireEvent.change(box, { target: { value: "And add a test" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(calls).toContainEqual({ name: "send", payload: { session: "s-1", text: "And add a test" } }))
    expect((box as HTMLTextAreaElement).value).toBe("")

    bridge.emit("chatUpdated", { kind: "status", session: "s-1", status: { working: true, queued: ["And add a test"] } })
    const queued = await screen.findByRole("list", { name: "Queued messages" })
    expect(within(queued).getByText("And add a test")).toBeTruthy()

    bridge.emit("chatUpdated", { kind: "event", event: event(2, { kind: "user", text: "And add a test" }) })
    bridge.emit("chatUpdated", { kind: "status", session: "s-1", status: { working: true, queued: [] } })
    await waitFor(() => expect(screen.queryByRole("list", { name: "Queued messages" })).toBeNull())
    expect(screen.getByText("And add a test")).toBeTruthy()
  })

  it("renames the session from its header", async () => {
    const { calls } = renderChat({ session, status: { working: false, queued: [] }, events: [] })

    fireEvent.click(await screen.findByRole("button", { name: "Rename" }))
    const field = screen.getByRole("textbox", { name: "Session title" })
    fireEvent.change(field, { target: { value: "Login after token revocation" } })
    fireEvent.click(screen.getByRole("button", { name: "Save title" }))

    expect(await screen.findByRole("heading", { name: "Login after token revocation" })).toBeTruthy()
    expect(calls).toContainEqual({ name: "rename", payload: { session: "s-1", title: "Login after token revocation" } })
  })

  it("puts the title back with the reason when a rename fails", async () => {
    renderChat(
      { session, status: { working: false, queued: [] }, events: [] },
      {
        chatRename: async () => {
          throw new Error("database is locked")
        }
      }
    )

    fireEvent.click(await screen.findByRole("button", { name: "Rename" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Session title" }), { target: { value: "Other" } })
    fireEvent.click(screen.getByRole("button", { name: "Save title" }))

    expect(await screen.findByText("Not renamed: database is locked")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Fix login" })).toBeTruthy()
  })

  it("starts a new session in a tab when none is open", async () => {
    useUiStore.setState({ ...initialUiState })
    const created = { ...session, id: "s-9", title: "" }
    renderChat(undefined, {
      chatCreate: async () => created,
      chatSession: async () => ({ session: created, status: { working: false, queued: [] }, events: [] })
    })

    fireEvent.click(screen.getByRole("button", { name: "New session" }))

    await waitFor(() => expect(useUiStore.getState().activeTab).toEqual({ kind: "session", ref: "s-9" }))
    expect(await screen.findByRole("heading", { name: "Untitled session" })).toBeTruthy()
  })
})

describe("opening a session at a search hit (#82)", () => {
  it("scrolls to the hit's block, marks it, and takes the ask", async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    useUiStore.getState().revealBlock({ session: "s-1", seq: 2 })
    renderChat({
      session,
      status: { working: false, queued: [] },
      events: [event(1, { kind: "user", text: "Translate the menu" }), event(2, { kind: "text", text: "The labels are in ćirilica." })]
    })

    const block = await screen.findByText("The labels are in ćirilica.")
    await waitFor(() => expect(scrolled).toHaveLength(1))
    expect(scrolled[0]?.contains(block)).toBe(true)
    expect(scrolled[0]?.contains(screen.getByText("Translate the menu"))).toBe(false)
    expect(scrolled[0]?.getAttribute("aria-current")).toBe("true")
    expect(useUiStore.getState().revealedBlock).toBeUndefined()
    // jsdom has no scrollIntoView; take the stand-in back out.
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })
})

describe("slash commands and chips (#60)", () => {
  const idle = { session, status: { working: false, queued: [] }, events: [] } satisfies SessionView

  it('lists the skills and commands with their descriptions on "/", and choosing one puts it in the composer', async () => {
    renderChat(idle, {
      chatCommands: async () => [
        { name: "grill-with-docs", description: "Grill me with the docs", source: "user" },
        { name: "to-spec", description: "Turn the talk into a spec", source: "project" },
        { name: "to-tickets", description: "Cut tickets", source: "project" }
      ]
    })
    const box = await screen.findByRole("textbox", { name: "Message" })

    fireEvent.change(box, { target: { value: "/to" } })

    const menu = await screen.findByRole("listbox", { name: "Skills and commands" })
    expect(
      within(menu)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["/to-specTurn the talk into a spec", "/to-ticketsCut tickets"])
    fireEvent.click(within(menu).getByRole("option", { name: /to-tickets/ }))

    expect((box as HTMLTextAreaElement).value).toBe("/to-tickets ")
    expect(screen.queryByRole("listbox", { name: "Skills and commands" })).toBeNull()
  })

  it("adds chips from the composer, removes one, and sends the rest with the message", async () => {
    const { calls } = renderChat(idle, {
      chipChoices: async () => ({
        specs: [{ number: 50, title: "Build, chat and terminal", tickets: [{ number: 60, title: "Chat sidebar", state: "ready" }] }],
        adrs: ["docs/adr/0007-tracker-tools.md"],
        glossary: "GLOSSARY.md"
      })
    })

    fireEvent.click(await screen.findByRole("button", { name: "Attach" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "#60 Chat sidebar" }))
    fireEvent.click(screen.getByRole("button", { name: "Attach" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "GLOSSARY.md" }))
    fireEvent.click(screen.getByRole("button", { name: "Attach" }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "#50 Build, chat and terminal" }))

    const chips = screen.getByRole("list", { name: "Attached" })
    expect(
      within(chips)
        .getAllByRole("listitem")
        .map((c) => c.textContent?.replace("×", ""))
    ).toEqual(["#60 Chat sidebar", "GLOSSARY.md", "#50 Build, chat and terminal"])
    fireEvent.click(screen.getByRole("button", { name: "Remove GLOSSARY.md" }))

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Plan it" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() =>
      expect(calls).toContainEqual({
        name: "send",
        payload: {
          session: "s-1",
          text: "Plan it",
          chips: [
            { kind: "ticket", number: 60 },
            { kind: "spec", number: 50 }
          ]
        }
      })
    )
    expect(screen.queryByRole("list", { name: "Attached" })).toBeNull()
  })

  it("offers no chips in a session without a project", async () => {
    renderChat({ ...idle, session: { ...session, project: null } })
    await screen.findByRole("textbox", { name: "Message" })
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull()
  })

  it("shows an attachment as a chip above the message in the transcript, its content opened on click", async () => {
    renderChat({
      ...idle,
      events: [
        event(1, { kind: "attachment", chip: { kind: "glossary" }, label: "GLOSSARY.md", content: "GLOSSARY.md\n\n**Lane**: a branch" }),
        event(2, { kind: "user", text: "Is lane right?" })
      ]
    })

    const chip = await screen.findByRole("button", { name: "Attached GLOSSARY.md" })
    expect(screen.queryByText(/\*\*Lane\*\*/)).toBeNull()
    fireEvent.click(chip)
    expect(screen.getByText(/\*\*Lane\*\*: a branch/)).toBeTruthy()
    expect(screen.getByText("Is lane right?")).toBeTruthy()
  })

  it("marks a chip inclusion attached as auto, beside its label (#77)", async () => {
    renderChat({
      ...idle,
      events: [
        event(1, { kind: "attachment", chip: { kind: "glossary" }, label: "GLOSSARY.md", content: "**Lane**" }),
        event(2, {
          kind: "attachment",
          chip: { kind: "adr", path: "docs/adr/0014-use-sqlite.md" },
          label: "Use SQLite",
          content: "# Use SQLite",
          auto: true
        }),
        event(3, { kind: "user", text: "Does ADR 0014 still hold?" })
      ]
    })

    const auto = await screen.findByRole("button", { name: "Attached automatically: Use SQLite" })
    expect(auto.textContent).toContain("Use SQLite")
    expect(auto.textContent).toContain("auto")
    expect(screen.getByRole("button", { name: "Attached GLOSSARY.md" }).textContent).not.toContain("auto")
  })
})

describe("artifact cards (#61)", () => {
  const edited = [
    event(1, { kind: "user", text: "Fix it" }),
    event(2, { kind: "tool-call", id: "t1", name: "Edit", input: `{"file_path":"${PROJECT}/src/login.ts"}` }),
    event(3, { kind: "artifact", id: "t1", path: `${PROJECT}/src/login.ts`, before: "const a = 1\nexport {}\n" }),
    event(4, { kind: "tool-result", id: "t1", output: "ok", isError: false }),
    event(5, { kind: "tool-call", id: "t2", name: "Write", input: `{"file_path":"${PROJECT}/NOTES.md"}` }),
    event(6, { kind: "artifact", id: "t2", path: `${PROJECT}/NOTES.md`, before: null }),
    event(7, { kind: "tool-result", id: "t2", output: "ok", isError: false }),
    event(8, { kind: "tool-call", id: "t3", name: "Read", input: `{"file_path":"${PROJECT}/README.md"}` }),
    event(9, { kind: "tool-result", id: "t3", output: "# Shop", isError: false })
  ]
  const files: Record<string, { path: string; before: string | null; after: string | null }> = {
    t1: { path: `${PROJECT}/src/login.ts`, before: "const a = 1\nexport {}\n", after: "const a = 2\nexport {}\n" },
    t2: { path: `${PROJECT}/NOTES.md`, before: null, after: "# Notes\n" }
  }

  it("shows a card per file with its diff against the snapshot and Accept / Discard, while Read stays a pill", async () => {
    const decided: unknown[] = []
    renderChat(
      { session, status: { working: false, queued: [] }, events: edited },
      {
        chatArtifact: async ({ id }) => ({ id, ...(files[id] as (typeof files)["t1"]) }),
        chatAccept: async (payload) => {
          decided.push(["accept", payload])
          return undefined
        },
        chatDiscard: async (payload) => {
          decided.push(["discard", payload])
          return undefined
        }
      }
    )

    const login = await screen.findByRole("article", { name: "src/login.ts, Edited, Undecided" })
    expect(await within(login).findByText("+1 −1")).toBeTruthy()
    expect(within(login).getByText("const a = 1")).toBeTruthy()
    expect(within(login).getByText("const a = 2")).toBeTruthy()
    const notes = screen.getByRole("article", { name: "NOTES.md, Created, Undecided" })
    expect(screen.getByRole("button", { name: /^Read .*README\.md/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Write / })).toBeNull()

    fireEvent.click(within(login).getByRole("button", { name: "Discard" }))
    fireEvent.click(within(notes).getByRole("button", { name: "Accept" }))
    await waitFor(() =>
      expect(decided).toEqual([
        ["discard", { session: "s-1", id: "t1" }],
        ["accept", { session: "s-1", id: "t2" }]
      ])
    )
  })

  it("shows a decided card as kept or discarded, without its buttons", async () => {
    renderChat(
      {
        session,
        status: { working: false, queued: [] },
        events: [
          ...edited,
          event(10, { kind: "artifact-decision", id: "t1", decision: "discarded" }),
          event(11, { kind: "artifact-decision", id: "t2", decision: "accepted" })
        ]
      },
      { chatArtifact: async ({ id }) => ({ id, ...(files[id] as (typeof files)["t1"]) }) }
    )

    const login = await screen.findByRole("article", { name: "src/login.ts, Edited, Discarded" })
    const notes = screen.getByRole("article", { name: "NOTES.md, Created, Kept" })
    expect(within(login).queryByRole("button", { name: "Discard" })).toBeNull()
    expect(within(notes).queryByRole("button", { name: "Accept" })).toBeNull()
  })

  it("opens a card's file in the artifact panel", async () => {
    renderChat(
      { session, status: { working: false, queued: [] }, events: edited },
      { chatArtifact: async ({ id }) => ({ id, ...(files[id] as (typeof files)["t1"]) }) }
    )

    const notes = await screen.findByRole("article", { name: "NOTES.md, Created, Undecided" })
    fireEvent.click(within(notes).getByRole("button", { name: "Open" }))

    const panel = screen.getByRole("region", { name: "Artifacts" })
    expect(within(panel).getByRole("tab", { name: "NOTES.md" })).toBeTruthy()
    expect(await within(panel).findByRole("heading", { name: "Notes" })).toBeTruthy()
  })
})

describe("approval cards and the permission mode (#58)", () => {
  it("shows a waiting request with the full command and Allow once / Allow for this session / Deny, each answering it", async () => {
    const answered: unknown[] = []
    renderChat(
      {
        session,
        status: { working: true, queued: [] },
        events: [
          event(1, { kind: "user", text: "Run the tests" }),
          event(2, { kind: "approval-request", id: "t1", name: "Bash", input: '{"command":"pnpm test --run","description":"Run tests"}' })
        ]
      },
      {
        chatApprove: async (payload) => {
          answered.push(payload)
          return undefined
        }
      }
    )

    const card = await screen.findByRole("article", { name: "Bash asks to run, waiting for you" })
    expect(within(card).getByText("pnpm test --run")).toBeTruthy()
    fireEvent.click(within(card).getByRole("button", { name: "Allow once" }))
    await waitFor(() => expect(answered).toEqual([{ session: "s-1", id: "t1", answer: "once" }]))
  })

  it.each([
    ["Allow for this session", "session"],
    ["Deny", "deny"]
  ])("answers %s", async (button, answer) => {
    const answered: unknown[] = []
    renderChat(
      {
        session,
        status: { working: true, queued: [] },
        events: [event(1, { kind: "approval-request", id: "t1", name: "Bash", input: '{"command":"make"}' })]
      },
      {
        chatApprove: async (payload) => {
          answered.push(payload)
          return undefined
        }
      }
    )
    fireEvent.click(await screen.findByRole("button", { name: button }))
    await waitFor(() => expect(answered).toEqual([{ session: "s-1", id: "t1", answer }]))
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull()
  })

  it("shows an edit's diff, and an answered request with its answer and no buttons", async () => {
    renderChat({
      session,
      status: { working: false, queued: [] },
      events: [
        event(1, {
          kind: "approval-request",
          id: "t1",
          name: "Edit",
          input: JSON.stringify({ file_path: "/work/shop/src/a.ts", old_string: "const a = 1", new_string: "const a = 2" })
        }),
        event(2, { kind: "approval", id: "t1", answer: "session" }),
        event(3, { kind: "approval-request", id: "t2", name: "Bash", input: '{"command":"git push"}' }),
        event(4, { kind: "approval", id: "t2", answer: "deny" })
      ]
    })

    const edit = await screen.findByRole("article", { name: "Edit asks to run, allowed for this session" })
    expect(within(edit).getByText("src/a.ts")).toBeTruthy()
    expect(within(edit).getByText("const a = 1")).toBeTruthy()
    expect(within(edit).getByText("const a = 2")).toBeTruthy()
    expect(screen.getByRole("article", { name: "Bash asks to run, denied" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull()
  })

  it("offers the three permission modes beside the composer, the session's chosen, and stores a change", async () => {
    const set: unknown[] = []
    renderChat(
      { session: { ...session, permissionMode: "acceptEdits" }, status: { working: false, queued: [] }, events: [] },
      {
        chatSetMode: async (payload) => {
          set.push(payload)
          return { ...session, permissionMode: payload.mode }
        }
      }
    )

    const picker = (await screen.findByRole("combobox", { name: "Permission mode" })) as HTMLSelectElement
    expect([...picker.options].map((o) => o.text)).toEqual(["Default", "Accept edits", "Plan"])
    expect(picker.value).toBe("acceptEdits")
    fireEvent.change(picker, { target: { value: "plan" } })
    await waitFor(() => expect(set).toEqual([{ session: "s-1", mode: "plan" }]))
    expect(picker.value).toBe("plan")
  })
})

describe("proposal cards (#62)", () => {
  const overview = (source: "local" | "github") => async () => ({ source, base: "main", specs: [] })
  const specProposal = event(2, {
    kind: "proposal",
    id: "p1",
    proposal: { kind: "spec", title: "Spec: Search", body: "## Problem\n\nNo search yet.\n" }
  })
  const ticketsProposal = event(2, {
    kind: "proposal",
    id: "p2",
    proposal: {
      kind: "tickets",
      spec: 4,
      specTitle: "Spec: Search",
      tickets: [
        { title: "Index the specs", body: "It.\n", blockedBy: [2], blockedByProposed: [], warnings: [] },
        {
          title: "Search box",
          body: "It.\n",
          blockedBy: [],
          blockedByProposed: [1],
          warnings: ["No Touches: this ticket runs alone, with nothing beside it in its round."]
        }
      ]
    }
  })
  const view = (...events: SessionEvent[]): SessionView => ({
    session,
    status: { working: false, queued: [] },
    events: [event(1, { kind: "user", text: "/to-tickets" }), ...events]
  })

  it("shows the tickets, their blockers as a graph and the Touches warnings, and Publish publishes them", async () => {
    const asked: unknown[] = []
    renderChat(view(ticketsProposal), {
      overview: overview("github"),
      chatAcceptProposal: async (payload) => {
        asked.push(payload)
        return { ok: true, numbers: [7, 8] }
      }
    })

    const card = await screen.findByRole("article", { name: "Proposed tickets for #4 Spec: Search, Undecided" })
    const list = within(card).getByRole("list", { name: "Proposed tickets" })
    expect(within(list).getByText("1. Index the specs")).toBeTruthy()
    expect(within(list).getByText("Blocked by #2")).toBeTruthy()
    expect(within(list).getByText("2. Search box")).toBeTruthy()
    expect(within(list).getByText("Blocked by ticket 1")).toBeTruthy()
    expect(within(list).getByText("No Touches: this ticket runs alone, with nothing beside it in its round.")).toBeTruthy()
    expect(within(card).getByRole("img", { name: "Blockers: 1 after #2; 2 after 1" })).toBeTruthy()

    fireEvent.click(within(card).getByRole("button", { name: "Publish" }))

    await waitFor(() => expect(asked).toEqual([{ session: "s-1", id: "p2" }]))
    expect(await within(card).findByText("Published #7, #8")).toBeTruthy()
    expect(within(card).queryByRole("button", { name: "Publish" })).toBeNull()
  })

  it("a publish that failed says why, and the card stays to publish again", async () => {
    renderChat(view(ticketsProposal), {
      overview: overview("github"),
      chatAcceptProposal: async () => ({
        ok: false,
        failure: { kind: "create", title: "Search box", error: "GitHub is down.", takenBack: [7], left: [] }
      })
    })

    const card = await screen.findByRole("article", { name: /^Proposed tickets/ })
    fireEvent.click(within(card).getByRole("button", { name: "Publish" }))

    expect((await within(card).findByRole("alert")).textContent).toBe(
      'Not published: Creating "Search box" failed: GitHub is down. Took back #7.'
    )
    expect(within(card).getByRole("button", { name: "Publish" })).toBeTruthy()
  })

  it("a proposed spec is accepted and saved to GitHub, or to disk on the local source", async () => {
    const asked: unknown[] = []
    renderChat(view(specProposal), {
      overview: overview("github"),
      chatAcceptProposal: async (payload) => {
        asked.push(payload)
        return { ok: true, numbers: [9] }
      }
    })

    const card = await screen.findByRole("article", { name: "Proposed spec Spec: Search, Undecided" })
    expect(within(card).getByText("No search yet.")).toBeTruthy()
    fireEvent.click(await within(card).findByRole("button", { name: "Accept and save to GitHub" }))

    await waitFor(() => expect(asked).toEqual([{ session: "s-1", id: "p1" }]))
    expect(await within(card).findByText("Saved as #9")).toBeTruthy()
  })

  it("names the disk on the local source, and Discard drops the proposal", async () => {
    const asked: unknown[] = []
    renderChat(view(specProposal), {
      overview: overview("local"),
      chatDiscardProposal: async (payload) => {
        asked.push(payload)
        return undefined
      }
    })

    const card = await screen.findByRole("article", { name: "Proposed spec Spec: Search, Undecided" })
    expect(await within(card).findByRole("button", { name: "Accept and save to disk" })).toBeTruthy()
    fireEvent.click(within(card).getByRole("button", { name: "Discard" }))

    await waitFor(() => expect(asked).toEqual([{ session: "s-1", id: "p1" }]))
    expect(await screen.findByRole("article", { name: "Proposed spec Spec: Search, Discarded" })).toBeTruthy()
    expect(within(card).queryByRole("button", { name: "Accept and save to disk" })).toBeNull()
  })

  it("a stored decision shows on the card, without its buttons", async () => {
    renderChat(view(specProposal, event(3, { kind: "proposal-decision", id: "p1", decision: "accepted", numbers: [9] })), {
      overview: overview("github")
    })

    const card = await screen.findByRole("article", { name: "Proposed spec Spec: Search, Saved" })
    expect(within(card).getByText("Saved as #9")).toBeTruthy()
    expect(within(card).queryByRole("button", { name: "Discard" })).toBeNull()
  })

  it("an edit refused because the item changed shows theirs, and Overwrite saves against their hash", async () => {
    const asked: unknown[] = []
    renderChat(
      view(
        event(2, {
          kind: "proposal",
          id: "p3",
          proposal: { kind: "edit", number: 3, title: "Draw the DAG", before: "Draw it.\n", body: "Draw it twice.\n", hash: "h1" }
        })
      ),
      {
        overview: overview("github"),
        chatAcceptProposal: async (payload) => {
          asked.push(payload)
          return asked.length === 1 ? { ok: false, conflict: { theirs: "Theirs.\n", hash: "h2" } } : { ok: true, numbers: [3] }
        }
      }
    )

    const card = await screen.findByRole("article", { name: "Proposed edit of #3 Draw the DAG, Undecided" })
    expect(within(card).getByText("Draw it twice.")).toBeTruthy()
    fireEvent.click(await within(card).findByRole("button", { name: "Accept and save to GitHub" }))
    const conflict = await within(card).findByRole("region", { name: "#3 changed since the agent read it" })
    expect(within(conflict).getByText("Theirs.")).toBeTruthy()

    fireEvent.click(within(conflict).getByRole("button", { name: "Overwrite" }))

    await waitFor(() =>
      expect(asked).toEqual([
        { session: "s-1", id: "p3" },
        { session: "s-1", id: "p3", hash: "h2" }
      ])
    )
    expect(await within(card).findByText("Saved as #3")).toBeTruthy()
  })
})

describe("a take-over session (#64)", () => {
  const takeover = { ...session, takeoverTicket: 51 }
  const view: SessionView = { session: takeover, status: { working: false, queued: [] }, events: [] }

  it("Hand back asks the agent for the message, commits it once confirmed, ends the take-over and offers Retry", async () => {
    const asked: unknown[] = []
    renderChat(view, {
      chatProposeCommit: async (id) => {
        asked.push(["propose", id])
        return "Finish the login form (#51)"
      },
      handBack: async (request) => void asked.push(["handBack", request]),
      chatEndTakeOver: async (id) => {
        asked.push(["end", id])
        return session
      },
      retry: async (request) => void asked.push(["retry", request])
    })
    await screen.findByText("Taken over: #51")
    fireEvent.click(screen.getByRole("button", { name: "Hand back" }))

    const message = (await screen.findByRole("textbox", { name: "Commit message" })) as HTMLTextAreaElement
    expect(message.value).toBe("Finish the login form (#51)")
    expect(asked).toEqual([["propose", "s-1"]])
    fireEvent.change(message, { target: { value: "Finish the login form by hand (#51)" } })
    fireEvent.click(screen.getByRole("button", { name: "Commit and hand back" }))

    const retry = await screen.findByRole("button", { name: "Retry #51" })
    expect(screen.queryByRole("button", { name: "Hand back" })).toBeNull()
    fireEvent.click(retry)
    await screen.findByText("#51 goes back to the lane's builds.")
    expect(asked).toEqual([
      ["propose", "s-1"],
      ["handBack", { project: PROJECT, ticket: 51, message: "Finish the login form by hand (#51)" }],
      ["end", "s-1"],
      ["retry", { project: PROJECT, ticket: 51 }]
    ])
  })

  it("Discard take-over asks first, then removes the worktree and ends the take-over without Retry", async () => {
    const asked: unknown[] = []
    renderChat(view, {
      discardTakeOver: async (request) => void asked.push(["discard", request]),
      chatEndTakeOver: async (id) => {
        asked.push(["end", id])
        return session
      }
    })
    fireEvent.click(await screen.findByRole("button", { name: "Discard take-over" }))
    const confirm = screen.getByRole("alertdialog", { name: "Discard the take-over?" })
    expect(asked).toEqual([])
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard take-over" }))

    await waitFor(() =>
      expect(asked).toEqual([
        ["discard", { project: PROJECT, ticket: 51 }],
        ["end", "s-1"]
      ])
    )
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull()
  })

  it("shows no take-over actions on a session that is not one", async () => {
    renderChat({ session, status: { working: false, queued: [] }, events: [] })
    await screen.findByRole("heading", { name: "Fix login" })
    expect(screen.queryByRole("button", { name: "Hand back" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Discard take-over" })).toBeNull()
  })
})
