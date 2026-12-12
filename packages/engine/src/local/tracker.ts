/**
 * The local tracker (spec #11): specs and tickets as files in the project's working tree,
 * `<specsDir>/NNNN-slug/spec.md` and `<specsDir>/NNNN-slug/tickets/NNNN-slug.md`. Every problem in
 * the files becomes a `Diagnostic` instead of a failed read.
 */
import { createHash } from "node:crypto"
import { readdir, readFile, rename, writeFile } from "node:fs/promises"
import { join, posix } from "node:path"
import { blockerCycles, parseTouches, type Ticket } from "@specwright/core"
import { type Document, isSeq, type Scalar } from "yaml"
import type { Diagnostic, Item, Read, Tracker } from "../tracker.js"
import { Invalid, NotFound, Unavailable } from "../tracker.js"
import { branchNumbers, leadingNumber, withNumber } from "./branches.js"
import { type ItemFile, parseItemFile, rewriteFrontmatter } from "./format.js"
import { closedOn, findLane, isLanded } from "./lane.js"

/** What the local tracker needs, as plain data; it doesn't read `.specwright/project.yaml`. */
export interface LocalTrackerOptions {
  /** The project's working tree. */
  readonly root: string
  /** The specs folder, relative to `root`. */
  readonly specsDir: string
  /** The base branch. */
  readonly base: string
}

interface Found extends Located {
  readonly text: string
  readonly file: ItemFile
  readonly hash: string
  readonly item: Item
}

interface Scan {
  /** The items whose number is theirs alone. */
  readonly items: ReadonlyMap<number, Found>
  /** Numbers two or more items share, with those items; none of them is in `items`. */
  readonly shared: ReadonlyMap<number, readonly Found[]>
  /** Every number the working tree holds: each `id`, and each file or folder name's number. */
  readonly numbers: readonly number[]
  readonly diagnostics: readonly Diagnostic[]
}

interface Located {
  readonly path: string
  readonly isSpec: boolean
  /** The spec folder the file is in, relative to the root. */
  readonly folder: string
  readonly expected: number | undefined
}

const isMissing = (e: unknown) => (e as { code?: unknown }).code === "ENOENT"

/** The entries of a folder; a missing folder is empty only when `optional`, else it is `Unavailable`. */
async function entries(dir: string, optional: boolean) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (e) {
    if (optional && isMissing(e)) return []
    throw new Unavailable(`Can't read ${dir}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

const subfolders = async (dir: string, optional = false) =>
  (await entries(dir, optional))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()

const markdownFiles = async (dir: string, optional = false) =>
  (await entries(dir, optional))
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => e.name)
    .sort()

/** Every spec and ticket file under the specs folder, as paths relative to the root. */
async function paths(root: string, specsDir: string): Promise<Located[]> {
  const found: Located[] = []
  for (const dir of await subfolders(join(root, specsDir))) {
    const specDir = posix.join(specsDir, dir)
    if ((await markdownFiles(join(root, specDir))).includes("spec.md")) {
      found.push({ path: posix.join(specDir, "spec.md"), isSpec: true, folder: specDir, expected: leadingNumber(dir) })
    }
    for (const name of await markdownFiles(join(root, specDir, "tickets"), true)) {
      found.push({ path: posix.join(specDir, "tickets", name), isSpec: false, folder: specDir, expected: leadingNumber(name) })
    }
  }
  return found
}

async function scan({ root, specsDir }: LocalTrackerOptions): Promise<Scan> {
  const diagnostics: Diagnostic[] = []
  const byNumber = new Map<number, Found[]>()
  const numbers: number[] = []

  for (const located of await paths(root, specsDir)) {
    const { path, isSpec, expected } = located
    if (expected !== undefined) numbers.push(expected)
    let text: string
    try {
      text = await readFile(join(root, path), "utf8")
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      diagnostics.push({ file: path, item: expected, level: "error", kind: "unreadable", reason: `Skipped: can't read the file (${why}).` })
      continue
    }
    const parsed = parseItemFile(text)
    if (!parsed.ok) {
      diagnostics.push({ file: path, item: expected, level: "error", kind: "malformed", reason: `Skipped: ${parsed.reason}.` })
      continue
    }
    const { file } = parsed
    numbers.push(file.id)
    for (const key of file.unknownKeys) {
      diagnostics.push({
        file: path,
        item: file.id,
        level: "warning",
        kind: "unknown-key",
        reason: `Unknown key \`${key}\`; it is kept on rewrite.`
      })
    }
    if (expected !== undefined && expected !== file.id) {
      diagnostics.push({
        file: path,
        item: file.id,
        level: "warning",
        kind: "id-mismatch",
        reason: `\`id\` is ${file.id} but the file name says ${expected}; the \`id\` wins.`
      })
    }
    const ticket: Ticket = {
      number: file.id,
      title: file.title,
      spec: isSpec ? undefined : file.parent,
      open: file.open,
      labels: file.labels,
      blockedBy: file.blockedBy,
      owner: undefined,
      touches: parseTouches(file.body)
    }
    const hash = createHash("sha256").update(text).digest("hex")
    byNumber.set(file.id, [...(byNumber.get(file.id) ?? []), { ...located, text, file, hash, item: { ticket, body: file.body, hash } }])
  }

  const items = new Map<number, Found>()
  const shared = new Map<number, readonly Found[]>()
  for (const [number, found] of byNumber) {
    if (found.length === 1) {
      items.set(number, found[0] as Found)
      continue
    }
    shared.set(number, found)
    for (const { path } of found) {
      const others = found.filter((f) => f.path !== path).map((f) => f.path)
      diagnostics.push({
        file: path,
        item: number,
        level: "error",
        kind: "duplicate",
        reason: `Duplicate: #${number} is also the number of ${others.join(", ")}; both are left out of every build until one is renumbered.`
      })
    }
  }

  for (const found of items.values()) {
    const { path, isSpec, file } = found
    // A ticket whose parent number is shared still has a known parent when the spec in its own
    // folder is one of the items sharing it: only the clashing items are left out, not the tickets.
    const parentKnown =
      file.parent !== undefined &&
      (items.get(file.parent)?.isSpec === true || shared.get(file.parent)?.some((s) => s.isSpec && s.folder === found.folder) === true)
    if (!isSpec && !parentKnown) {
      const why =
        file.parent === undefined
          ? "has no `parent`"
          : shared.has(file.parent)
            ? `has \`parent\` ${file.parent}, a number more than one item has`
            : `has \`parent\` ${file.parent}, which is not a spec`
      diagnostics.push({
        file: path,
        item: file.id,
        level: "error",
        kind: "orphan",
        reason: `Orphan: the ticket ${why}; it is left out of every build.`
      })
    }
    for (const blocker of file.blockedBy) {
      if (!items.has(blocker)) {
        const which = shared.has(blocker) ? "a number more than one item has" : "which doesn't exist"
        diagnostics.push({
          file: path,
          item: file.id,
          level: "warning",
          kind: "unknown-blocker",
          reason: `Blocked by #${blocker}, ${which}; it counts as not done.`
        })
      }
    }
  }

  const cycles = blockerCycles([...items.values()].map((f) => f.item.ticket))
  for (const [number, cycle] of [...cycles].sort(([a], [b]) => a - b)) {
    diagnostics.push({
      file: (items.get(number) as Found).path,
      item: number,
      level: "warning",
      kind: "cycle",
      reason: `In a \`blocked_by\` cycle, ${cycle.map((n) => `#${n}`).join(" → ")}; it stays Blocked until the cycle is broken.`
    })
  }
  return { items, shared, numbers, diagnostics }
}

/**
 * The files `renumber` rewrites besides the item's own: those with a `parent` or `blocked_by` on
 * the item's number that point at it. A number the item has alone is meant wherever it appears.
 * A shared one is ambiguous: it means the item only from its own spec folder (the lane that made
 * it), and only when no other item with the number lives there; elsewhere it keeps meaning the
 * item that keeps the number.
 */
function referrers(scan: Scan, target: Found): Found[] {
  const number = target.file.id
  const all = [...scan.items.values(), ...[...scan.shared.values()].flat()]
  const refersTo = (f: Found) => f.file.parent === number || f.file.blockedBy.includes(number)
  const twins = scan.shared.get(number)?.filter((f) => f.path !== target.path) ?? []
  if (twins.length === 0) return all.filter((f) => f.path !== target.path && refersTo(f))
  if (twins.some((t) => t.folder === target.folder)) return []
  return all.filter((f) => f.path !== target.path && f.folder === target.folder && refersTo(f))
}

/** Sets every `parent` and `blocked_by` entry equal to `from` to `to` in a frontmatter. */
const repoint = (from: number, to: number) => (doc: Document) => {
  if (doc.get("parent") === from) doc.set("parent", to)
  const blockers = doc.get("blocked_by", true)
  if (isSeq(blockers)) {
    for (const node of blockers.items as Scalar[]) if (node.value === from) node.value = to
  }
}

const unavailable = (what: string) => () => Promise.reject(new Unavailable(`The local tracker can't ${what} yet.`))

/** The spec an item belongs to, whose lane overlays its status: a spec's own, a ticket's parent spec. */
const specOf = (scan: Scan, found: Found): number | undefined => {
  if (found.isSpec) return found.file.id
  const parent = found.file.parent
  return parent !== undefined && scan.items.get(parent)?.isSpec ? parent : undefined
}

const withOpen = (item: Item, open: boolean): Item => (item.ticket.open === open ? item : { ...item, ticket: { ...item.ticket, open } })

export function localTracker(options: LocalTrackerOptions): Tracker {
  const { root, specsDir, base } = options
  /** The items closed on the spec's lane tip; empty with no lane. */
  const closedOnLane = async (spec: number | undefined): Promise<ReadonlySet<number>> => {
    const lane = spec === undefined ? undefined : await findLane(root, spec)
    return lane ? closedOn(root, specsDir, lane) : new Set()
  }
  const found = async (number: number, specOnly: boolean): Promise<{ scan: Scan; found: Found }> => {
    const result = await scan(options)
    const item = result.items.get(number)
    if (!item && result.shared.has(number)) {
      throw new Invalid(`#${number} is the number of more than one item; renumber one of them first.`)
    }
    if (!item || (specOnly && !item.isSpec)) throw new NotFound(`No ${specOnly ? "spec" : "spec or ticket"} #${number}.`)
    return { scan: result, found: item }
  }
  /** The spec's own items: the spec and its tickets, closed if closed in the working tree or on its lane. */
  const own = async (spec: number) => {
    const { scan, found: specItem } = await found(spec, true)
    const closed = await closedOnLane(spec)
    const items = [...scan.items.values()]
      .filter((f) => specOf(scan, f) === spec)
      .map((f) => withOpen(f.item, f.item.ticket.open && !closed.has(f.file.id)))
    return { scan, specItem, items }
  }
  const readItem = async (number: number, specOnly: boolean): Promise<Read<Item>> => {
    const { scan, found: item } = await found(number, specOnly)
    const closed = await closedOnLane(specOf(scan, item))
    return {
      value: withOpen(item.item, item.item.ticket.open && !closed.has(number)),
      diagnostics: scan.diagnostics.filter((d) => d.item === number)
    }
  }

  return {
    spec: (spec) => readItem(spec, true),
    item: (number) => readItem(number, false),
    async tickets(spec) {
      const scanned = await scan(options)
      const specItem = scanned.items.get(spec)
      // A shared number is still read: its tickets are those in the folders of the specs sharing it.
      const specs = specItem ? [specItem] : (scanned.shared.get(spec) ?? []).filter((f) => f.isSpec)
      if (specs.length === 0) {
        if (scanned.shared.has(spec)) throw new Invalid(`#${spec} is the number of more than one item; renumber one of them first.`)
        throw new NotFound(`No spec #${spec}.`)
      }
      if (specItem && !specItem.isSpec) throw new NotFound(`No spec #${spec}.`)
      const folders = new Set(specs.map((s) => s.folder))
      const closed = await closedOnLane(spec)
      const tickets = [...scanned.items.values()]
        .filter((f) => !f.isSpec && f.file.parent === spec && (specItem !== undefined || folders.has(f.folder)))
        .map((f) => withOpen(f.item, f.item.ticket.open && !closed.has(f.file.id)).ticket)
        .sort((a, b) => a.number - b.number)
      const numbers = new Set([spec, ...tickets.map((t) => t.number)])
      const diagnostics = scanned.diagnostics.filter(
        (d) => [...folders].some((folder) => d.file.startsWith(`${folder}/`)) || (d.item !== undefined && numbers.has(d.item))
      )
      return { value: tickets, diagnostics }
    },
    async done(spec) {
      const { items } = await own(spec)
      const mine = new Set(items.map((i) => i.ticket.number))
      const done = new Set(items.filter((i) => !i.ticket.open).map((i) => i.ticket.number))
      for (const n of await closedOn(root, specsDir, base)) if (!mine.has(n)) done.add(n)
      return done
    },
    async landed(spec) {
      await found(spec, true)
      const lane = await findLane(root, spec)
      return lane !== undefined && isLanded(root, lane, base)
    },
    comment: unavailable("comment"),
    setLabels: unavailable("set labels"),
    close: unavailable("close"),
    editBody: unavailable("edit a body"),
    claim: unavailable("claim"),
    release: unavailable("release"),
    async renumber(number, file) {
      const result = await scan(options)
      const candidates = result.shared.get(number) ?? [result.items.get(number)].filter((f) => f !== undefined)
      if (file === undefined && candidates.length > 1) {
        throw new Invalid(`#${number} is the number of ${candidates.map((f) => f.path).join(", ")}; say which file to renumber.`)
      }
      const target = file === undefined ? candidates[0] : candidates.find((f) => f.path === file)
      if (!target) throw new NotFound(`No spec or ticket #${number}${file === undefined ? "" : ` at ${file}`}.`)

      const next = Math.max(0, ...result.numbers, ...(await branchNumbers(options.root, options.specsDir))) + 1
      const rewrites = new Map<Found, (doc: Document) => void>()
      for (const f of referrers(result, target)) rewrites.set(f, repoint(number, next))
      rewrites.set(target, (doc) => {
        doc.set("id", next)
        repoint(number, next)(doc)
      })
      const written: Found[] = []
      let renamedFrom: { from: string; to: string } | undefined
      try {
        for (const [f, edit] of rewrites) {
          const text = rewriteFrontmatter(f.text, edit)
          if (text === undefined) continue
          await writeFile(join(options.root, f.path), text)
          written.push(f)
        }
        const from = target.isSpec ? target.folder : target.path
        const to = posix.join(posix.dirname(from), withNumber(posix.basename(from), next))
        if (to !== from) {
          await rename(join(options.root, from), join(options.root, to))
          renamedFrom = { from, to }
        }
      } catch (e) {
        // Put back what was written, so a failure part-way leaves the files as they were.
        for (const f of written) await writeFile(join(options.root, f.path), f.text).catch(() => undefined)
        if (renamedFrom) await rename(join(options.root, renamedFrom.to), join(options.root, renamedFrom.from)).catch(() => undefined)
        throw new Unavailable(`Can't renumber #${number}: ${e instanceof Error ? e.message : String(e)}`)
      }
      return next
    },
    subscribe: unavailable("watch for changes")
  }
}
