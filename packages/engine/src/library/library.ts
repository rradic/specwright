/**
 * The Library's engine module (spec #70, ticket #71): scans the project's and the user's folders
 * for knowledge, and reads a document with what the Library shows beside it. An ADR's status, its
 * "Cited by" and its glossary terms are core's (`adrStatus`, `citedBy`, `termsUsed`); this module
 * only reads the files and the tracker they work on.
 */
import { readdir, readFile, stat } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { adrStatus, type Citation, type CitingItem, citedBy, glossaryTerms, termsUsed } from "@specwright/core"
import type { ProjectConfig } from "../config.js"
import { Invalid, type Tracker } from "../tracker.js"
import { contentHash } from "./hash.js"

/** Where the user's global knowledge lives, under their home folder. */
export const GLOBAL_KNOWLEDGE = join(".specwright", "knowledge")

export type LibraryScope = "project" | "global"
export type KnowledgeKind = "adr" | "glossary" | "doc"

/** A knowledge document as the Library lists it. */
export interface KnowledgeItem {
  readonly scope: LibraryScope
  readonly kind: KnowledgeKind
  /** Relative to the project root for a project item, to the global knowledge folder for a global one; `/`-separated. */
  readonly path: string
  /** Its first `# ` heading, else its file name without `.md`. */
  readonly title: string
}

/** The knowledge found, and where it was looked for: an empty state names the place and whether anything was there. */
export interface KnowledgeList {
  readonly items: readonly KnowledgeItem[]
  readonly looked: {
    readonly adr: { readonly path: string; readonly found: boolean }
    readonly glossary: { readonly path: string; readonly found: boolean }
    /** `found`: at least one doc under the folders. */
    readonly knowledge: { readonly paths: readonly string[]; readonly found: boolean }
    /** The global knowledge folder, absolute. */
    readonly global: string
  }
}

export interface KnowledgeSource {
  /** The project's working tree. */
  readonly root: string
  /** The user's home folder. */
  readonly home: string
  readonly paths: Pick<ProjectConfig["paths"], "adr" | "glossary" | "knowledge">
}

/** A document's text, with an ADR's status (only when it states one), Cited by and glossary terms. */
export interface KnowledgeDocument {
  readonly content: string
  /** The content's hash at this read; Save is checked against it (#73). */
  readonly hash: string
  readonly adr?: {
    readonly status?: string
    /** The tracker's specs and tickets citing it, or why they couldn't be read. */
    readonly citedBy: { readonly ok: true; readonly items: readonly Citation[] } | { readonly ok: false; readonly reason: string }
    readonly terms: readonly string[]
  }
}

/** The tracker reads "Cited by" needs. */
export type LibraryTracker = Pick<Tracker, "specs" | "spec" | "tickets" | "item">

const toPosix = (path: string) => path.split(sep).join("/")
const folderOf = (path: string) => (path.endsWith("/") ? path : `${path}/`)
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )

/** Every `.md` file under `folder`, relative to it and sorted; none when it doesn't exist. Hidden folders and `node_modules` are skipped. */
export async function markdownUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".md"))
    .map((e) => toPosix(relative(folder, join(e.parentPath, e.name))))
    .filter((path) => !path.split("/").some((part) => part.startsWith(".") || part === "node_modules"))
    .sort()
}

/** A file's first `# ` heading, else its file name without `.md`. */
export async function titleOf(file: string, path: string): Promise<string> {
  const text = await readFile(file, "utf8").catch(() => "")
  const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text)?.[1]
  return heading ?? (path.split("/").pop() ?? path).replace(/\.md$/i, "")
}

const normalize = (root: string, path: string) => toPosix(relative(root, join(root, path)))

/** The files the Library lists, without reading any: the same project-relative spelling for every path, so they dedupe. */
async function scanKnowledge({ root, home, paths }: KnowledgeSource) {
  const adrFolder = folderOf(paths.adr)
  const global = join(home, GLOBAL_KNOWLEDGE)
  const glossaryPath = normalize(root, paths.glossary)
  const [adrFiles, glossaryFound, adrFound, globalFiles] = await Promise.all([
    markdownUnder(join(root, adrFolder)),
    stat(join(root, paths.glossary)).then(
      (s) => s.isFile(),
      () => false
    ),
    exists(join(root, adrFolder)),
    markdownUnder(global)
  ])
  const adrs = adrFiles.map((f) => normalize(root, join(adrFolder, f)))
  const taken = new Set([...adrs, glossaryPath])
  const docs = new Set<string>()
  for (const folder of paths.knowledge.map(folderOf)) {
    for (const file of await markdownUnder(join(root, folder))) {
      const path = normalize(root, join(folder, file))
      if (!taken.has(path)) docs.add(path)
    }
  }
  return { global, adrs, glossaryPath, glossaryFound, adrFound, docs: [...docs].sort(), globalFiles }
}

/** The project's ADRs (`paths.adr`), its glossary (`paths.glossary`), its docs (`paths.knowledge`) and the user's global knowledge. */
export async function listKnowledge(source: KnowledgeSource): Promise<KnowledgeList> {
  const { root, paths } = source
  const scan = await scanKnowledge(source)
  const project = async (kind: KnowledgeKind, path: string): Promise<KnowledgeItem> => ({
    scope: "project",
    kind,
    path,
    title: await titleOf(join(root, path), path)
  })
  const items = await Promise.all([
    ...scan.adrs.map((p) => project("adr", p)),
    ...(scan.glossaryFound ? [project("glossary", scan.glossaryPath)] : []),
    ...scan.docs.map((p) => project("doc", p)),
    ...scan.globalFiles.map(
      async (path): Promise<KnowledgeItem> => ({ scope: "global", kind: "doc", path, title: await titleOf(join(scan.global, path), path) })
    )
  ])
  return {
    items,
    looked: {
      adr: { path: paths.adr, found: scan.adrFound },
      glossary: { path: paths.glossary, found: scan.glossaryFound },
      knowledge: { paths: paths.knowledge, found: scan.docs.length > 0 },
      global: scan.global
    }
  }
}

/**
 * A listed knowledge document's text; an ADR's also with its status, Cited by (from the tracker)
 * and the glossary terms it uses. `Invalid` for anything not in the list, so no other file is read.
 */
export async function readKnowledge(
  source: KnowledgeSource & { readonly tracker: LibraryTracker },
  scope: LibraryScope,
  path: string
): Promise<KnowledgeDocument> {
  const scan = await scanKnowledge(source)
  const isAdr = scope === "project" && scan.adrs.includes(path)
  const listed =
    scope === "global"
      ? scan.globalFiles.includes(path)
      : isAdr || scan.docs.includes(path) || (scan.glossaryFound && path === scan.glossaryPath)
  if (!listed) throw new Invalid(`${path} is not knowledge in the Library.`)
  const file = scope === "project" ? join(source.root, path) : join(scan.global, path)
  const content = await readFile(file, "utf8")
  const hash = contentHash(content)
  if (!isAdr) return { content, hash }
  const glossary = scan.glossaryFound ? await readFile(join(source.root, source.paths.glossary), "utf8").catch(() => "") : ""
  const status = adrStatus(content)
  const cited = await citingItems(source.tracker).then(
    (all) => ({ ok: true as const, items: citedBy(path, all) }),
    (e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e) })
  )
  return {
    content,
    hash,
    adr: { ...(status === undefined ? {} : { status }), citedBy: cited, terms: termsUsed(content, glossaryTerms(glossary)) }
  }
}

/** Every spec and ticket with its body: each spec, then its tickets. */
async function citingItems(tracker: LibraryTracker): Promise<CitingItem[]> {
  const specs = (await tracker.specs()).value
  const perSpec = await Promise.all(
    specs.map(async (s): Promise<CitingItem[]> => {
      const [spec, tickets] = await Promise.all([tracker.spec(s.number), tracker.tickets(s.number)])
      const items = await Promise.all(tickets.value.map((t) => tracker.item(t.number)))
      return [
        { number: s.number, kind: "spec", title: s.title, body: spec.value.body },
        ...items.map(
          ({ value }): CitingItem => ({ number: value.ticket.number, kind: "ticket", title: value.ticket.title, body: value.body })
        )
      ]
    })
  )
  return perSpec.flat()
}
