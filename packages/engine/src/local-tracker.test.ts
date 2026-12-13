import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { simpleGit } from "simple-git"
import { describe, expect, test, vi } from "vitest"
import { trackerToolsContract } from "./chat/tracker-tools.contract.js"
import { type Change, type Conflict, type Diagnostic, localTracker, type Tracker } from "./index.js"
import { type SeedItem, type SeedLane, trackerContract } from "./tracker.contract.js"

/**
 * A fresh git repo in a tmpdir with these files (path → content) committed on `main`, and each
 * lane's files (branch → path → content) committed on that branch only; `main` stays checked out.
 */
async function repo(files: Record<string, string>, lanes: Record<string, Record<string, string>> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-local-"))
  const git = simpleGit(root)
  await git.init(["-b", "main"])
  await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
  await writeFile(join(root, "README.md"), "# Project\n")
  await write(root, files)
  await git.add(".").commit("Seed")
  for (const [branch, laneFiles] of Object.entries(lanes)) {
    await git.checkoutLocalBranch(branch)
    await write(root, laneFiles)
    await git.add(".").commit(`Work on ${branch}`)
    await git.checkout("main")
  }
  return root
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

const pad = (n: number) => String(n).padStart(4, "0")
const slug = (title: string) =>
  title
    .replace(/^Spec:\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

/**
 * The local format (brief §3): a spec at `specs/NNNN-slug/spec.md`, its tickets under `tickets/`.
 * An item `onlyOnLane` goes on its spec's lane, `spec-<n>-<slug>`, instead of `main`.
 */
async function seeded(items: readonly SeedItem[], seedLanes: readonly SeedLane[] = []): Promise<Tracker> {
  const specs = items.filter((i) => i.parent === undefined)
  const dirs = new Map(specs.map((s) => [s.number, `specs/${pad(s.number)}-${slug(s.title)}`]))
  const lanes: Record<string, Record<string, string>> = {}
  for (const item of items.filter((i) => i.onlyOnLane)) {
    const spec = specs.find((s) => s.number === item.parent) as SeedItem
    const lane = `spec-${spec.number}-${slug(spec.title)}`
    lanes[lane] = { ...lanes[lane], ...files([item], dirs) }
  }
  const root = await repo(
    files(
      items.filter((i) => !i.onlyOnLane),
      dirs
    ),
    lanes
  )
  await laneCommits(
    root,
    items.filter((i) => !i.onlyOnLane),
    dirs,
    seedLanes
  )
  return localTracker({ root, specsDir: "specs", base: "main" })
}

function files(items: readonly SeedItem[], dirs: ReadonlyMap<number, string>): Record<string, string> {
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

/** Each lane is cut from `main` and closes its items in one commit; `merged` merges it back. */
async function laneCommits(
  root: string,
  items: readonly SeedItem[],
  dirs: ReadonlyMap<number, string>,
  seeded: readonly SeedLane[]
): Promise<void> {
  const git = simpleGit(root)
  for (const lane of seeded) {
    const branch = `spec-${lane.spec}-${lane.slug}`
    await git.checkoutBranch(branch, "main")
    const closed = new Set(lane.closed ?? [])
    const tree = files(
      items.map((i) => (closed.has(i.number) ? { ...i, status: "closed" as const } : i)),
      dirs
    )
    for (const [path, content] of Object.entries(tree)) await writeFile(join(root, path), content)
    await git.add(".").commit(`Close ${[...closed].join(", ")}`, { "--allow-empty": null })
    await git.checkout("main")
    if (lane.merged) await git.merge(["--no-ff", "-m", `Merge ${branch}`, branch])
  }
}

trackerContract("local", seeded, { numbering: true, lanesInReads: true })
trackerToolsContract("local", seeded)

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

  test("reading a lane leaves the working tree as it was: same branch, same uncommitted edit", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, "specs/0001-graph/tickets/0002-it.md": ticket(2) })
    const git = simpleGit(root)
    await git.checkoutBranch("spec-1-graph", "main")
    await writeFile(join(root, "specs/0001-graph/tickets/0002-it.md"), ticket(2).replace("status: open", "status: closed"))
    await git.add(".").commit("Close 2")
    await git.checkout("main")
    const edited = ticket(2, "", "## What to build\n\nEdited, not committed.\n")
    await writeFile(join(root, "specs/0001-graph/tickets/0002-it.md"), edited)

    const t = localTracker({ root, specsDir: "specs", base: "main" })
    expect((await t.item(2)).value.ticket.open).toBe(false)
    expect((await t.tickets(1)).value.map((x) => x.open)).toEqual([false])
    expect(await t.landed(1)).toBe(false)

    expect((await git.revparse(["--abbrev-ref", "HEAD"])).trim()).toBe("main")
    expect((await git.status()).modified).toEqual(["specs/0001-graph/tickets/0002-it.md"])
    expect(await readFile(join(root, "specs/0001-graph/tickets/0002-it.md"), "utf8")).toBe(edited)
  })

  test("a blocker in another spec closed in the working tree but not committed on the base branch is not done", async () => {
    const other = "---\nid: 4\ntitle: Kanban\nstatus: open\nlabels: [spec]\nblocked_by: []\n---\n"
    const cross = "---\nid: 5\ntitle: Board\nparent: 4\nstatus: open\nlabels: [ticket]\nblocked_by: [2]\n---\n"
    const root = await repo({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(2),
      "specs/0004-kanban/spec.md": other,
      "specs/0004-kanban/tickets/0005-board.md": cross
    })
    await writeFile(join(root, "specs/0001-graph/tickets/0002-it.md"), ticket(2).replace("status: open", "status: closed"))
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    expect((await t.done(1)).has(2)).toBe(true)
    expect((await t.done(4)).has(2)).toBe(false)
  })
})

describe("local tracker: subscribe", () => {
  const watchers = () => process.getActiveResourcesInfo().filter((r) => r === "FSEventWrap").length
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  /** Subscribes, runs `act`, and returns every notification up to well past the debounce. */
  async function notifications(root: string, act: () => Promise<void>): Promise<Change[]> {
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const seen: Change[] = []
    const unsubscribe = await t.subscribe((c) => seen.push(c))
    try {
      await act()
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0), { timeout: 3000 })
      await settle(400)
      return seen
    } finally {
      unsubscribe()
    }
  }

  test("editing a ticket file outside the IDE is one notification, of files", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, "specs/0001-graph/tickets/0002-it.md": ticket(2) })
    const seen = await notifications(root, async () => {
      // A burst: an editor that saves twice, 30 ms apart.
      await writeFile(join(root, "specs/0001-graph/tickets/0002-it.md"), ticket(2, "", "## What to build\n\nMore.\n"))
      await settle(30)
      await writeFile(join(root, "specs/0001-graph/tickets/0002-it.md"), ticket(2, "", "## What to build\n\nMore still.\n"))
    })
    expect(seen).toEqual([{ files: true, refs: false }])
  })

  test("a commit on a lane branch is one notification, of refs", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, "specs/0001-graph/tickets/0002-it.md": ticket(2) })
    const lane = await mkdtemp(join(tmpdir(), "specwright-lane-"))
    await simpleGit(root).raw(["worktree", "add", "-b", "spec-1-graph", lane])
    await settle(100)
    const seen = await notifications(root, async () => {
      await writeFile(join(lane, "specs/0001-graph/tickets/0002-it.md"), ticket(2).replace("status: open", "status: closed"))
      await simpleGit(lane).add(".").commit("Close #2")
    })
    expect(seen).toEqual([{ files: false, refs: true }])
  })

  test("a steady stream of edits is notified before the stream ends", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const seen: Change[] = []
    const unsubscribe = await t.subscribe((c) => seen.push(c))
    try {
      // Edits 50 ms apart for 1.2 s never leave a 100 ms quiet gap.
      for (let i = 0; i < 24; i++) {
        await writeFile(join(root, "specs/0001-graph/spec.md"), `${SPEC}\nEdit ${i}.\n`)
        await settle(50)
      }
      expect(seen.length).toBeGreaterThan(0)
    } finally {
      unsubscribe()
    }
  })

  test("a missing specs folder rejects with Unavailable", async () => {
    const root = await repo({ "README.md": "x\n" })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    expect(await tagOf(t.subscribe(() => {}))).toBe("Unavailable")
  })

  test("unsubscribe closes every watcher, and no notification follows it", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC })
    const before = watchers()
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const seen: Change[] = []
    const unsubscribe = await t.subscribe((c) => seen.push(c))
    expect(watchers()).toBeGreaterThan(before)
    await writeFile(join(root, "specs/0001-graph/spec.md"), `${SPEC}\nEdited.\n`)
    unsubscribe()
    // libuv frees a closed handle on a later turn of the loop, so give it a moment, not forever.
    await vi.waitFor(() => expect(watchers()).toBe(before), { timeout: 1000 })
    await settle(300)
    expect(watchers()).toBe(before)
    expect(seen).toEqual([])
  })
})

describe("local tracker: renumber", () => {
  test("a duplicate made by merging a lane: the lane's ticket moves, its file renamed with its slug, uncommitted", async () => {
    // Spec 1 on main. Its lane adds #2 "Read" and #3 blocked by it; main meanwhile adds #2 "Draw".
    const lane = "spec-1-graph"
    const read =
      "---\nid: 2\ntitle: Read\nparent: 1 # the graph\nstatus: open\nlabels: [ticket]\nblocked_by: []\nestimate: 3\n---\n\nRead it.\n"
    const root = await repo(
      { "specs/0001-graph/spec.md": SPEC },
      {
        [lane]: {
          "specs/0001-graph/tickets/0002-read.md": read,
          "specs/0001-graph/tickets/0003-after.md": ticket(3).replace("blocked_by: []", "blocked_by: [2]")
        }
      }
    )
    const git = simpleGit(root)
    await write(root, { "specs/0001-graph/tickets/0002-draw.md": ticket(2) })
    await git.add(".").commit("Draw on main")
    await git.merge([lane, "--no-edit"])
    const head = await git.revparse(["HEAD"])
    const t = localTracker({ root, specsDir: "specs", base: "main" })

    const before = await t.tickets(1)
    expect(before.value.map((x) => x.number)).toEqual([3])
    expect(pick(before.diagnostics.filter((d) => d.kind === "duplicate"))).toEqual([
      { file: "specs/0001-graph/tickets/0002-draw.md", level: "error", kind: "duplicate" },
      { file: "specs/0001-graph/tickets/0002-read.md", level: "error", kind: "duplicate" }
    ])

    // Both twins are in spec 1's folder, so #3's `blocked_by: [2]` could mean either: it stays.
    expect(await t.renumber(2, "specs/0001-graph/tickets/0002-read.md")).toBe(4)
    expect(await readFile(join(root, "specs/0001-graph/tickets/0004-read.md"), "utf8")).toBe(
      "---\nid: 4\ntitle: Read\nparent: 1 # the graph\nstatus: open\nlabels: [ticket]\nblocked_by: []\nestimate: 3\n---\n\nRead it.\n"
    )
    expect((await t.item(2)).value.ticket.title).toBe("Ticket 2")
    expect((await t.item(3)).value.ticket.blockedBy).toEqual([2])
    expect(await git.revparse(["HEAD"])).toBe(head)
    const status = await git.status()
    expect(status.not_added).toEqual(["specs/0001-graph/tickets/0004-read.md"])
    expect(status.deleted).toEqual(["specs/0001-graph/tickets/0002-read.md"])
  })

  test("a spec number two specs share: tickets() still returns the tickets and the duplicate diagnostics", async () => {
    const t = await tracker({
      "specs/0001-graph/spec.md": SPEC,
      "specs/0001-graph/tickets/0002-it.md": ticket(2),
      "specs/0001-board/spec.md": SPEC.replace("Ticket graph", "Board")
    })
    const { value, diagnostics } = await t.tickets(1)
    expect(value.map((x) => x.number)).toEqual([2])
    expect(pick(diagnostics)).toEqual([
      { file: "specs/0001-board/spec.md", level: "error", kind: "duplicate" },
      { file: "specs/0001-graph/spec.md", level: "error", kind: "duplicate" }
    ])
  })

  test("a filesystem failure while renumbering is Unavailable and leaves the files as they were", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, "specs/0001-graph/tickets/0002-it.md": ticket(2) })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    await chmod(join(root, "specs/0001-graph/tickets"), 0o555)
    try {
      if (process.getuid?.() === 0) return
      expect(await tagOf(t.renumber(2))).toBe("Unavailable")
      expect((await t.item(2)).value.ticket.title).toBe("Ticket 2")
    } finally {
      await chmod(join(root, "specs/0001-graph/tickets"), 0o755)
    }
  })

  test("renumbering a spec renames its folder and repoints its tickets' parent and every blocker", async () => {
    const root = await repo(
      {
        "specs/0001-graph/spec.md": SPEC,
        "specs/0001-graph/tickets/0002-it.md": ticket(2),
        "specs/0003-board/spec.md": SPEC.replace("id: 1", "id: 3").replace("Ticket graph", "Board"),
        "specs/0003-board/tickets/0004-it.md": ticket(4).replace("parent: 1", "parent: 3").replace("blocked_by: []", "blocked_by: [3, 2]")
      },
      { "spec-1-graph": { "specs/0001-graph/tickets/0012-later.md": ticket(12) } }
    )
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    expect(await t.renumber(3)).toBe(13)
    expect((await t.spec(13)).value.ticket.title).toBe("Board")
    const { value, diagnostics } = await t.tickets(13)
    expect(value.map((x) => [x.number, x.spec, x.blockedBy])).toEqual([[4, 13, [13, 2]]])
    expect(diagnostics).toEqual([])
    expect(await readFile(join(root, "specs/0013-board/tickets/0004-it.md"), "utf8")).toContain("blocked_by: [13, 2]")
  })
})

const pick = (ds: readonly Diagnostic[]) => ds.map(({ file, level, kind }) => ({ file, level, kind }))

const TICKET_PATH = "specs/0001-graph/tickets/0002-it.md"
const ISO = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z"

/** The repo's state a write must leave alone: HEAD's commit and whether the tree is clean. */
const headAndStatus = async (root: string) => {
  const git = simpleGit(root)
  return { head: await git.revparse(["HEAD"]), modified: (await git.status()).modified }
}

describe("local tracker writes", () => {
  test("a rewrite keeps key order, comments and unknown keys, and the body byte for byte", async () => {
    const front = [
      "# Written by /to-tickets",
      "id: 2",
      'title: "Ticket: two"  # the title',
      "parent: 1",
      "status: open # until it lands",
      "owner: ada",
      "labels: [ticket, ready-for-agent]",
      "blocked_by: []",
      "notes:",
      "  - keep me",
      ""
    ].join("\n")
    const body = "\r\n## What to build  \n\n\tTabs,  trailing spaces   \n\n## Log\n\n### 2026-12-01T10:00:00.000Z · engine\n\nBuilt.\n\n\n"
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: `---\n${front}---${body}` })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    await t.close(2)
    await t.setLabels(2, ["ticket"])
    expect(await readFile(join(root, TICKET_PATH), "utf8")).toBe(
      [
        "---",
        "# Written by /to-tickets",
        "id: 2",
        'title: "Ticket: two" # the title',
        "parent: 1",
        "status: closed # until it lands",
        "owner: ada",
        "labels: [ticket]",
        "blocked_by: []",
        "notes:",
        "  - keep me",
        "---"
      ].join("\n") + body
    )
  })

  test("comment appends a dated entry by git user.name at the end of ## Log, in the working tree, uncommitted", async () => {
    const text = ticket(2, "", "## What to build\n\nIt.\n\n## Log\n\n### 2026-12-01T10:00:00.000Z · engine\n\nBuilt.\n")
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: text })
    const before = await headAndStatus(root)
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    await t.comment(2, "Looks good.")
    const written = await readFile(join(root, TICKET_PATH), "utf8")
    expect(written.startsWith(text)).toBe(true)
    expect(written.slice(text.length)).toMatch(new RegExp(`^\\n### ${ISO} · Ada\\n\\nLooks good\\.\\n$`))
    expect(await headAndStatus(root)).toEqual({ head: before.head, modified: [TICKET_PATH] })
  })

  test("comment creates ## Log as the last section when it is missing", async () => {
    const text = ticket(2)
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: text })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    await t.comment(2, "First.")
    const written = await readFile(join(root, TICKET_PATH), "utf8")
    expect(written.slice(text.length)).toMatch(new RegExp(`^\\n## Log\\n\\n### ${ISO} · Ada\\n\\nFirst\\.\\n$`))
    expect((await t.item(2)).value.body).toBe("## What to build\n\nIt.\n")
  })

  test("with a target worktree, close and comment are committed there by the engine, naming the item", async () => {
    const text = ticket(2)
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: text })
    const lane = join(await mkdtemp(join(tmpdir(), "specwright-lane-")), "lane")
    await simpleGit(root).raw(["worktree", "add", "-b", "spec-1-graph", lane])
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const before = await headAndStatus(root)

    await t.close(2, { worktree: lane })
    await t.comment(2, "Merged.", { worktree: lane })

    expect(await headAndStatus(root)).toEqual(before)
    expect(await readFile(join(root, TICKET_PATH), "utf8")).toBe(text)
    const laneGit = simpleGit(lane)
    expect((await laneGit.status()).isClean()).toBe(true)
    const log = await laneGit.log({ maxCount: 2 })
    expect(log.all.map((c) => c.message)).toEqual([expect.stringContaining("#2"), expect.stringContaining("#2")])
    const written = await readFile(join(lane, TICKET_PATH), "utf8")
    expect(written).toContain("status: closed")
    expect(written).toMatch(new RegExp(`\\n## Log\\n\\n### ${ISO} · engine\\n\\nMerged\\.\\n$`))
  })

  test("a Conflict carries what is there now and what was to be written", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: ticket(2) })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    const { value } = await t.item(2)
    const theirs = ticket(2, "", "## What to build\n\nTheirs.\n")
    await writeFile(join(root, TICKET_PATH), theirs)
    const error = await t.editBody(2, "Mine.\n", value.hash).then(
      () => undefined,
      (e: unknown) => e as Conflict
    )
    expect(error?._tag).toBe("Conflict")
    expect(error?.theirs).toBe(theirs)
    expect(error?.ours).toBe(ticket(2, "", "Mine.\n"))
    expect(await readFile(join(root, TICKET_PATH), "utf8")).toBe(theirs)
  })

  test("editBody keeps the frontmatter and the ## Log section", async () => {
    const log = "## Log\n\n### 2026-12-01T10:00:00.000Z · Ada\n\nNoted.\n"
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: ticket(2, "", `Old.\n\n${log}`) })
    const t = localTracker({ root, specsDir: "specs", base: "main" })
    await t.editBody(2, "New.\n", (await t.item(2)).value.hash)
    expect(await readFile(join(root, TICKET_PATH), "utf8")).toBe(ticket(2, "", `New.\n\n${log}`))
  })

  test("closing a spec whose lane has landed writes status: closed to the working tree, uncommitted", async () => {
    const root = await repo({ "specs/0001-graph/spec.md": SPEC, [TICKET_PATH]: ticket(2) })
    const git = simpleGit(root)
    await git.checkoutLocalBranch("spec-1-graph")
    await writeFile(join(root, "built.txt"), "built\n")
    await git.add(".").commit("Build #2")
    await git.checkout("main")
    await git.merge(["--no-ff", "spec-1-graph", "-m", "Land spec #1"])
    const before = await headAndStatus(root)

    await localTracker({ root, specsDir: "specs", base: "main" }).close(1)

    expect(await readFile(join(root, "specs/0001-graph/spec.md"), "utf8")).toBe(SPEC.replace("status: open", "status: closed"))
    expect(await headAndStatus(root)).toEqual({ head: before.head, modified: ["specs/0001-graph/spec.md"] })
  })
})
