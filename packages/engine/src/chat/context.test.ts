import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ticket } from "@specwright/core"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { NotFound } from "../tracker.js"
import { type ChipTracker, chipChoices, readAttachments, slashCommands } from "./context.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "specwright-context-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text)
}

describe("slash commands (#60)", () => {
  it("lists the project's and the user's skills and commands with their descriptions, the project's winning a clash", async () => {
    await put(
      "app/.claude/skills/to-spec/SKILL.md",
      "---\nname: to-spec\ndescription: Turn the conversation into a spec.\n---\n\n# To spec\n"
    )
    await put("app/.claude/commands/release.md", "---\ndescription: Cut a release\n---\nBump the version.\n")
    await put("app/.claude/commands/notes.md", "Summarise the session as notes.\n")
    await put("home/.claude/skills/grill-with-docs/SKILL.md", "---\ndescription: 'Grill me, with the docs at hand.'\n---\nBody\n")
    await put("home/.claude/skills/to-spec/SKILL.md", "---\ndescription: The user's own to-spec.\n---\n")
    await put("home/.claude/commands/standup.md", "---\ndescription: Write my standup\n---\n")
    await put("home/.claude/skills/not-a-skill.md", "stray file")

    const commands = await slashCommands({ project: join(dir, "app"), home: join(dir, "home") })

    expect(commands).toEqual([
      { name: "grill-with-docs", description: "Grill me, with the docs at hand.", source: "user" },
      { name: "notes", description: "Summarise the session as notes.", source: "project" },
      { name: "release", description: "Cut a release", source: "project" },
      { name: "standup", description: "Write my standup", source: "user" },
      { name: "to-spec", description: "Turn the conversation into a spec.", source: "project" }
    ])
  })

  it("lists only the user's for a session without a project, and nothing when no folder exists", async () => {
    await put("home/.claude/commands/standup.md", "---\ndescription: Write my standup\n---\n")

    expect(await slashCommands({ project: null, home: join(dir, "home") })).toEqual([
      { name: "standup", description: "Write my standup", source: "user" }
    ])
    expect(await slashCommands({ project: join(dir, "none"), home: join(dir, "nobody") })).toEqual([])
  })
})

const ticket = (number: number, title: string, more: Partial<Ticket> = {}): Ticket => ({
  number,
  title,
  spec: 50,
  open: true,
  labels: ["ticket", "ready-for-agent"],
  blockedBy: [],
  owner: undefined,
  touches: undefined,
  ...more
})

/** A tracker holding spec #50 with three tickets; `bodies` changes what a read returns, as an edit would. */
function fakeTracker() {
  const items = new Map<number, Ticket>([
    [50, { ...ticket(50, "Spec: Build, chat and terminal"), spec: undefined, labels: ["spec"] }],
    [57, ticket(57, "Chat sessions", { open: false })],
    [59, ticket(59, "Approvals")],
    [60, ticket(60, "Chat sidebar", { blockedBy: [57, 59], touches: new Set(["engine:chat", "desktop:chat"]) })]
  ])
  const bodies = new Map<number, string>([
    [50, "## Problem Statement\n\nNo chat.\n"],
    [60, "## What to build\n\nSlash commands and chips.\n\n## Touches\n\n- `engine:chat`\n- `desktop:chat`\n"]
  ])
  const read = (n: number) => {
    const t = items.get(n)
    if (t === undefined) throw new NotFound(`No item #${n}.`)
    return { ticket: t, body: bodies.get(n) ?? "", hash: "h" }
  }
  const tracker: ChipTracker = {
    item: async (n) => ({ value: read(n), diagnostics: [] }),
    spec: async (n) => ({ value: read(n), diagnostics: [] }),
    tickets: async (n) => ({ value: [...items.values()].filter((t) => t.spec === n), diagnostics: [] }),
    specs: async () => ({ value: [{ number: 50, title: "Spec: Build, chat and terminal", open: true, tickets: 3 }], diagnostics: [] }),
    done: async () => new Set([57])
  }
  return { tracker, bodies }
}

describe("chips (#60)", () => {
  it("reads a ticket as its body, state, blockers with their states and Touches, with its spec (#81)", async () => {
    const { tracker } = fakeTracker()

    const [attachment] = await readAttachments([{ kind: "ticket", number: 60 }], { tracker, root: dir })

    expect(attachment).toEqual({
      chip: { kind: "ticket", number: 60 },
      spec: 50,
      label: "#60 Chat sidebar",
      content: [
        "Ticket #60: Chat sidebar",
        "State: blocked",
        "Blocked by: #57 Chat sessions (done), #59 Approvals (ready)",
        "Touches: desktop:chat, engine:chat",
        "",
        "## What to build\n\nSlash commands and chips.\n\n## Touches\n\n- `engine:chat`\n- `desktop:chat`\n"
      ].join("\n")
    })
  })

  it("reads a spec as its body and its tickets with their states", async () => {
    const { tracker } = fakeTracker()

    const [attachment] = await readAttachments([{ kind: "spec", number: 50 }], { tracker, root: dir })

    expect(attachment?.label).toBe("#50 Spec: Build, chat and terminal")
    expect(attachment?.content).toBe(
      [
        "Spec #50: Spec: Build, chat and terminal",
        "",
        "## Problem Statement\n\nNo chat.\n",
        "Tickets:",
        "- #57 Chat sessions (done)",
        "- #59 Approvals (ready)",
        "- #60 Chat sidebar (blocked)"
      ].join("\n")
    )
  })

  it("reads an ADR or the glossary as its path and content, at the time it is asked", async () => {
    const { tracker } = fakeTracker()
    await put("docs/adr/0007-tracker-tools.md", "# Tracker tools\n\nFirst draft.\n")
    await put("GLOSSARY.md", "# Glossary\n\n**Chip**: context.\n")
    const chips = [{ kind: "adr", path: "docs/adr/0007-tracker-tools.md" }, { kind: "glossary" }] as const

    await put("docs/adr/0007-tracker-tools.md", "# Tracker tools\n\nAccepted.\n")
    const attachments = await readAttachments(chips, { tracker, root: dir })

    expect(attachments).toEqual([
      {
        chip: chips[0],
        label: "docs/adr/0007-tracker-tools.md",
        content: "docs/adr/0007-tracker-tools.md\n\n# Tracker tools\n\nAccepted.\n"
      },
      { chip: chips[1], label: "GLOSSARY.md", content: "GLOSSARY.md\n\n# Glossary\n\n**Chip**: context.\n" }
    ])
  })

  it("reads terminal output (#66) as the text ⌘I took, with the command and its exit status when it has them", async () => {
    const { tracker } = fakeTracker()
    const chips = [
      { kind: "terminal", label: "Shell 1: pnpm test", text: "1 failed", command: "pnpm test", exitCode: 1 },
      { kind: "terminal", label: "Shell 2", text: "a\nb" }
    ] as const

    expect(await readAttachments(chips, { tracker, root: dir })).toEqual([
      { chip: chips[0], label: "Shell 1: pnpm test", content: "Terminal output of `pnpm test` (exit status 1):\n\n1 failed" },
      { chip: chips[1], label: "Shell 2", content: "Terminal output:\n\na\nb" }
    ])
  })

  it("refuses an ADR path outside the project", async () => {
    const { tracker } = fakeTracker()
    await expect(readAttachments([{ kind: "adr", path: "../secret.md" }], { tracker, root: join(dir, "app") })).rejects.toThrow(
      /ADR folder/
    )
  })

  it("refuses an ADR chip on a file outside the ADR folder", async () => {
    const { tracker } = fakeTracker()
    await put("docs/adr/0001-record.md", "# Record\n")
    await put(".env", "SECRET=1\n")
    await expect(readAttachments([{ kind: "adr", path: ".env" }], { tracker, root: dir })).rejects.toThrow(/ADR folder/)
  })

  it("reads a ticket's current body when asked, not when it was last read", async () => {
    const { tracker, bodies } = fakeTracker()
    bodies.set(60, "Edited since.")
    const [attachment] = await readAttachments([{ kind: "ticket", number: 60 }], { tracker, root: dir })
    expect(attachment?.content.endsWith("Edited since.")).toBe(true)
  })

  it("offers every spec with its tickets and their states (#59), the ADRs and the glossary to attach", async () => {
    const { tracker } = fakeTracker()
    await put("docs/adr/0002-lanes.md", "# Lanes\n")
    await put("docs/adr/0001-record.md", "# Record\n")
    await put("docs/adr/README.txt", "not an ADR")
    await put("GLOSSARY.md", "# Glossary\n")

    expect(await chipChoices({ tracker, root: dir })).toEqual({
      specs: [
        {
          number: 50,
          title: "Spec: Build, chat and terminal",
          tickets: [
            { number: 57, title: "Chat sessions", state: "done" },
            { number: 59, title: "Approvals", state: "ready" },
            { number: 60, title: "Chat sidebar", state: "blocked" }
          ]
        }
      ],
      adrs: ["docs/adr/0001-record.md", "docs/adr/0002-lanes.md"],
      glossary: "GLOSSARY.md"
    })
  })

  it("shows a ticket a run is building as in progress and one it failed as failed (#59)", async () => {
    const { tracker } = fakeTracker()
    const runState = async () => ({ inProgress: new Set([59]), failed: new Set([60]) })
    const { specs } = await chipChoices({ tracker, root: dir, runState })
    expect(specs[0]?.tickets.map((t) => [t.number, t.state])).toEqual([
      [57, "done"],
      [59, "in-progress"],
      [60, "failed"]
    ])
  })
})
