import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { simpleGit } from "simple-git"
import { describe, expect, test } from "vitest"
import { type Diagnostic, localTracker, type Tracker } from "./index.js"
import { type SeedItem, trackerContract } from "./tracker.contract.js"

/** A fresh git repo in a tmpdir with these files (path → content), committed on `main`. */
async function repo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-local-"))
  const git = simpleGit(root)
  await git.init(["-b", "main"])
  await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
  await writeFile(join(root, "README.md"), "# Project\n")
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  await git.add(".").commit("Seed")
  return root
}

const pad = (n: number) => String(n).padStart(4, "0")
const slug = (title: string) =>
  title
    .replace(/^Spec:\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

/** The local format (brief §3): a spec at `specs/NNNN-slug/spec.md`, its tickets under `tickets/`. */
function files(items: readonly SeedItem[]): Record<string, string> {
  const dirs = new Map(items.filter((i) => i.parent === undefined).map((s) => [s.number, `specs/${pad(s.number)}-${slug(s.title)}`]))
  return Object.fromEntries(
    items.map((item) => {
      const front = [
        `id: ${item.number}`,
        `title: ${JSON.stringify(item.title)}`,
        ...(item.parent === undefined ? [] : [`parent: ${item.parent}`]),
        `status: ${item.status ?? "open"}`,
        `labels: [${(item.labels ?? []).join(", ")}]`,
        `blocked_by: [${(item.blockedBy ?? []).join(", ")}]`
      ].join("\n")
      const path =
        item.parent === undefined
          ? `${dirs.get(item.number)}/spec.md`
          : `${dirs.get(item.parent)}/tickets/${pad(item.number)}-${slug(item.title)}.md`
      return [path, `---\n${front}\n---\n\n${item.body ?? ""}`]
    })
  )
}

const tracker = async (tree: Record<string, string>): Promise<Tracker> =>
  localTracker({ root: await repo(tree), specsDir: "specs", base: "main" })

trackerContract("local", async (items) => tracker(files(items)))

const SPEC = "---\nid: 1\ntitle: Ticket graph\nstatus: open\nlabels: [spec]\nblocked_by: []\n---\n\n## Problem\n"
const ticket = (id: number, extra = "", body = "## What to build\n\nIt.\n") =>
  `---\nid: ${id}\ntitle: Ticket ${id}\nparent: 1\nstatus: open\nlabels: [ticket]\nblocked_by: []\n${extra}---\n\n${body}`

const tagOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (e: unknown) => (e as { _tag?: unknown })._tag
  )

describe("local tracker", () => {
  test("the body handed out leaves out the ## Log section, and its Touches don't count", async () => {
    const body = [
      "## What to build",
      "",
      "It.",
      "",
      "## Touches",
      "",
      "- `engine:dag`",
      "",
      "## Log",
      "",
      "### 2026-12-01T10:00:00.000Z · engine",
      "",
      "Built.",
      "",
      "## Touches",
      "",
      "- `core:log`",
      ""
    ].join("\n")
    const t = await tracker({ "specs/0001-graph/spec.md": SPEC, "specs/0001-graph/tickets/0002-it.md": ticket(2, "", body) })
    const { value } = await t.item(2)
    expect(value.body).not.toContain("## Log")
    expect(value.body).not.toContain("Built.")
    expect(value.body).toContain("- `engine:dag`")
    expect(value.ticket.touches).toEqual(new Set(["engine:dag"]))
  })

  test("a malformed file is skipped and reported with its file; the rest still read", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-broken.md": "---\nid: 2\ntitle: [unclosed\n---\n",
      "specs/0001-graph/tickets/0003-nofront.md": "Just text.\n",
      "specs/0001-graph/tickets/0004-badstatus.md": ticket(4).replace("status: open", "status: done"),
      "specs/0001-graph/tickets/0005-fine.md": ticket(5)
    })
    const { value, diagnostics } = await t.tickets(1)
    expect(value.map((x) => x.number)).toEqual([5])
    expect(pick(diagnostics)).toEqual([
      { file: "specs/0001-graph/tickets/0002-broken.md", level: "error", kind: "malformed" },
      { file: "specs/0001-graph/tickets/0003-nofront.md", level: "error", kind: "malformed" },
      { file: "specs/0001-graph/tickets/0004-badstatus.md", level: "error", kind: "malformed" }
    ])
    for (const d of diagnostics) expect(d.reason).not.toBe("")
    expect(await tagOf(t.item(2))).toBe("NotFound")
  })

  test("an unreadable file is skipped with an error diagnostic; the rest still read", async () => {
    const root = await repo({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-locked.md": ticket(2),
      "specs/0001-graph/tickets/0003-fine.md": ticket(3)
    })
    await chmod(join(root, "specs/0001-graph/tickets/0002-locked.md"), 0o000)
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const { value, diagnostics } = await t.tickets(1)
    expect(value.map((x) => x.number)).toEqual([3])
    expect(pick(diagnostics)).toEqual([{ file: "specs/0001-graph/tickets/0002-locked.md", level: "error", kind: "unreadable" }])
  })

  test("an unknown key is a warning; the item still reads", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(2, "owner: ada\n")
    })
    const { value, diagnostics } = await t.tickets(1)
    expect(value.map((x) => [x.number, x.owner])).toEqual([[2, undefined]])
    expect(pick(diagnostics)).toEqual([{ file: "specs/0001-graph/tickets/0002-it.md", level: "warning", kind: "unknown-key" }])
    expect(diagnostics[0]?.reason).toContain("owner")
  })

  test("an id that differs from the file name is a warning, and the id wins", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(7)
    })
    const { value, diagnostics } = await t.tickets(1)
    expect(value.map((x) => x.number)).toEqual([7])
    expect(pick(diagnostics)).toEqual([{ file: "specs/0001-graph/tickets/0002-it.md", level: "warning", kind: "id-mismatch" }])
    expect((await t.item(7)).value.ticket.title).toBe("Ticket 7")
    expect(await tagOf(t.item(2))).toBe("NotFound")
  })

  test("a ticket whose parent doesn't exist is an orphan: an error, so it is left out of every build", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(2).replace("parent: 1", "parent: 9")
    })
    const { value, diagnostics } = await t.item(2)
    expect(value.ticket.spec).toBe(9)
    expect(pick(diagnostics)).toEqual([{ file: "specs/0001-graph/tickets/0002-it.md", level: "error", kind: "orphan" }])
    expect((await t.tickets(1)).value).toEqual([])
  })

  test("a blocker that doesn't exist is reported, and stays a blocker (never done)", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(2).replace("blocked_by: []", "blocked_by: [42]")
    })
    const { value, diagnostics } = await t.tickets(1)
    expect(value[0]?.blockedBy).toEqual([42])
    expect(pick(diagnostics)).toEqual([{ file: "specs/0001-graph/tickets/0002-it.md", level: "warning", kind: "unknown-blocker" }])
    expect(diagnostics[0]?.reason).toContain("#42")
  })

  test("methods later tickets implement fail with Unavailable", async () => {
    const t = await tracker({ "specs/0001-graph/spec.md": SPEC })
    expect(await tagOf(t.comment(1, "hi"))).toBe("Unavailable")
    expect(await tagOf(t.setLabels(1, []))).toBe("Unavailable")
    expect(await tagOf(t.close(1))).toBe("Unavailable")
    expect(await tagOf(t.editBody(1, "", ""))).toBe("Unavailable")
    expect(await tagOf(t.claim(1))).toBe("Unavailable")
    expect(await tagOf(t.release(1))).toBe("Unavailable")
    expect(await tagOf(t.landed(1))).toBe("Unavailable")
    expect(await tagOf(t.renumber(1))).toBe("Unavailable")
    expect(await tagOf(t.subscribe(() => {}))).toBe("Unavailable")
  })
})

const pick = (ds: readonly Diagnostic[]) => ds.map(({ file, level, kind }) => ({ file, level, kind }))
