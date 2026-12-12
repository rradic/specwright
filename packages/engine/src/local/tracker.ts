/**
 * The local tracker (spec #11): specs and tickets as files in the project's working tree,
 * `<specsDir>/NNNN-slug/spec.md` and `<specsDir>/NNNN-slug/tickets/NNNN-slug.md`. Every problem in
 * the files becomes a `Diagnostic` instead of a failed read.
 */
import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { join, posix } from "node:path"
import { parseTouches, type Ticket } from "@specwright/core"
import type { Diagnostic, Item, Read, Tracker } from "../tracker.js"
import { NotFound, Unavailable } from "../tracker.js"
import { type ItemFile, parseItemFile } from "./format.js"

/** What the local tracker needs, as plain data; it doesn't read `.specwright/project.yaml`. */
export interface LocalTrackerOptions {
  /** The project's working tree. */
  readonly root: string
  /** The specs folder, relative to `root`. */
  readonly specsDir: string
  /** The base branch. */
  readonly base: string
}

interface Found {
  readonly path: string
  readonly isSpec: boolean
  readonly file: ItemFile
  readonly hash: string
  readonly item: Item
}

interface Scan {
  readonly items: ReadonlyMap<number, Found>
  readonly diagnostics: readonly Diagnostic[]
}

const LEADING_NUMBER = /^(\d+)-/

const leadingNumber = (name: string): number | undefined => {
  const m = LEADING_NUMBER.exec(name)
  return m ? Number(m[1]) : undefined
}

interface Located {
  readonly path: string
  readonly isSpec: boolean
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
      found.push({ path: posix.join(specDir, "spec.md"), isSpec: true, expected: leadingNumber(dir) })
    }
    for (const name of await markdownFiles(join(root, specDir, "tickets"), true)) {
      found.push({ path: posix.join(specDir, "tickets", name), isSpec: false, expected: leadingNumber(name) })
    }
  }
  return found
}

async function scan({ root, specsDir }: LocalTrackerOptions): Promise<Scan> {
  const diagnostics: Diagnostic[] = []
  const items = new Map<number, Found>()

  for (const { path, isSpec, expected } of await paths(root, specsDir)) {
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
    // Duplicate numbers get their own diagnostic in a later ticket; until then the first path wins.
    if (items.has(file.id)) continue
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
    items.set(file.id, { path, isSpec, file, hash, item: { ticket, body: file.body, hash } })
  }

  for (const found of items.values()) {
    const { path, isSpec, file } = found
    if (!isSpec && (file.parent === undefined || !items.get(file.parent)?.isSpec)) {
      const why = file.parent === undefined ? "has no `parent`" : `has \`parent\` ${file.parent}, which is not a spec`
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
        diagnostics.push({
          file: path,
          item: file.id,
          level: "warning",
          kind: "unknown-blocker",
          reason: `Blocked by #${blocker}, which doesn't exist; it counts as not done.`
        })
      }
    }
  }
  return { items, diagnostics }
}

const unavailable = (what: string) => () => Promise.reject(new Unavailable(`The local tracker can't ${what} yet.`))

export function localTracker(options: LocalTrackerOptions): Tracker {
  const found = async (number: number, specOnly: boolean): Promise<{ scan: Scan; found: Found }> => {
    const result = await scan(options)
    const item = result.items.get(number)
    if (!item || (specOnly && !item.isSpec)) throw new NotFound(`No ${specOnly ? "spec" : "spec or ticket"} #${number}.`)
    return { scan: result, found: item }
  }
  const readItem = async (number: number, specOnly: boolean): Promise<Read<Item>> => {
    const { scan, found: item } = await found(number, specOnly)
    return { value: item.item, diagnostics: scan.diagnostics.filter((d) => d.item === number) }
  }

  return {
    spec: (spec) => readItem(spec, true),
    item: (number) => readItem(number, false),
    async tickets(spec) {
      const { scan, found: specItem } = await found(spec, true)
      const tickets = [...scan.items.values()]
        .filter((f) => !f.isSpec && f.file.parent === spec)
        .map((f) => f.item.ticket)
        .sort((a, b) => a.number - b.number)
      const numbers = new Set([spec, ...tickets.map((t) => t.number)])
      const folder = `${posix.dirname(specItem.path)}/`
      const diagnostics = scan.diagnostics.filter((d) => d.file.startsWith(folder) || (d.item !== undefined && numbers.has(d.item)))
      return { value: tickets, diagnostics }
    },
    comment: unavailable("comment"),
    setLabels: unavailable("set labels"),
    close: unavailable("close"),
    editBody: unavailable("edit a body"),
    claim: unavailable("claim"),
    release: unavailable("release"),
    landed: unavailable("tell whether a lane landed"),
    renumber: unavailable("renumber"),
    subscribe: unavailable("watch for changes")
  }
}
