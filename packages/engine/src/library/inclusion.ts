/**
 * The Library's inclusion (spec #70, ticket #75): each knowledge document's and agent rule's
 * setting, read from the working tree's `project.yaml` and `.specwright/local.yaml` (`config.ts`),
 * the estimated tokens each role gets from its Always items (core's `estimateTokens`), and the
 * global items `local.yaml` names that this machine doesn't have. Claude-loaded rules and build
 * prompts have no inclusion: Claude Code loads the first into every agent, the second are the roles.
 */
import { readFile, stat } from "node:fs/promises"
import { join, relative } from "node:path"
import {
  DEFAULT_INCLUSION,
  estimateTokens,
  type Inclusion,
  type InclusionItem,
  type InclusionRole,
  type RoleEstimate,
  resolveInclusion
} from "@specwright/core"
import { type InclusionSettings, PROJECT_DIR, readInclusionSettings, writeInclusionSetting } from "../config.js"
import { Invalid } from "../tracker.js"
import { GLOBAL_KNOWLEDGE, type KnowledgeSource, type LibraryScope, listKnowledge } from "./library.js"
import { listRules } from "./rules.js"

/** The Library tabs whose items have an inclusion. */
export type InclusionTab = "knowledge" | "rules"

/** An item's inclusion; `path` as its tab lists it. */
export interface InclusionEntry {
  readonly tab: InclusionTab
  readonly scope: LibraryScope
  readonly path: string
  readonly inclusion: Inclusion
}

/** Every item's inclusion, and each role's estimated tokens from its Always items. */
export interface InclusionView {
  readonly items: readonly InclusionEntry[]
  readonly estimate: Readonly<Record<InclusionRole, RoleEstimate>>
}

/** An item as listed, with where its file is and the key its setting is stored under. */
interface Listed {
  readonly tab: InclusionTab
  readonly scope: LibraryScope
  readonly kind: InclusionItem["kind"]
  readonly path: string
  readonly title: string
  readonly file: string
  readonly key: string
}

/**
 * A global item's name, the key `local.yaml` stores it under: its path under `~/.specwright/`
 * (`knowledge/billing.md`, `agent-rules/solid.md`), the same on every machine.
 */
const globalName = (file: string, home: string) =>
  file
    .slice(join(home, PROJECT_DIR).length + 1)
    .split(/[\\/]/)
    .join("/")

export async function listed(source: KnowledgeSource): Promise<Listed[]> {
  const { root, home } = source
  const [knowledge, rules] = await Promise.all([listKnowledge(source), listRules({ root, home })])
  const docs = knowledge.items.map((i): Listed => {
    const file = i.scope === "project" ? join(root, i.path) : join(home, GLOBAL_KNOWLEDGE, i.path)
    return {
      tab: "knowledge",
      scope: i.scope,
      kind: i.kind,
      path: i.path,
      title: i.title,
      file,
      key: i.scope === "project" ? i.path : globalName(file, home)
    }
  })
  const agentRules = rules.flatMap((r): Listed[] => {
    if (r.group !== "agent") return []
    const file = join(r.scope === "project" ? root : home, r.path)
    return [
      {
        tab: "rules",
        scope: r.scope,
        kind: "rule",
        path: r.path,
        title: r.title,
        file,
        key: r.scope === "project" ? r.path : globalName(file, home)
      }
    ]
  })
  return [...docs, ...agentRules]
}

/**
 * Every listed item with its inclusion, the default where none is set: from `settings` when given
 * (a session without a project's, kept in `app.db`, #80), else read from the working tree now.
 */
export async function withInclusion(
  source: KnowledgeSource,
  given?: InclusionSettings
): Promise<(Listed & { readonly inclusion: Inclusion })[]> {
  const [items, settings] = await Promise.all([listed(source), given ?? readInclusionSettings(source.root)])
  return items.map((i) => ({
    ...i,
    inclusion: (i.scope === "project" ? settings.project : settings.global)[i.key] ?? DEFAULT_INCLUSION
  }))
}

/** A document or agent rule as delivery reads it (#77): what core's `resolveInclusion` takes, with its text. */
export interface IncludedItem extends InclusionItem {
  /** Where the file is, as an agent can read it: the project path, or under `~/` for a global item. */
  readonly where: string
  readonly content: string
}

/** A knowledge document or agent rule given to an agent: its title, where it is, and its text. */
export interface KnowledgeEntry {
  readonly title: string
  /** Relative to the project root for a project item; `~/.specwright/<name>` for a global one. */
  readonly path: string
  readonly content: string
}

/**
 * Every document and agent rule with its inclusion and its content, read now from the working
 * tree (ADR 0008), for core's `resolveInclusion` to pick from; a file gone since the scan is left out.
 */
export async function includedItems(source: KnowledgeSource, settings?: InclusionSettings): Promise<IncludedItem[]> {
  const read = await Promise.all(
    (await withInclusion(source, settings)).map(async ({ scope, kind, path, title, inclusion, file }) => {
      const content = await readFile(file, "utf8").catch(() => undefined)
      const where = scope === "project" ? path : `~/${relative(source.home, file)}`
      return content === undefined ? [] : [{ scope, kind, path, title, inclusion, where, content }]
    })
  )
  return read.flat()
}

/**
 * What `role` gets for `text` (a ticket's body and its spec's): core's `resolveInclusion` over the
 * Library's items, with the settings the working tree's `project.yaml` and `local.yaml` hold now,
 * committed or not (ADR 0008). An item whose file can no longer be read is left out.
 */
export async function includedFor(source: KnowledgeSource, role: InclusionRole, text: string): Promise<KnowledgeEntry[]> {
  const included = resolveInclusion(await withInclusion(source), role, text)
  const read = await Promise.all(
    included.map(async ({ item }) => {
      const content = await readFile(item.file, "utf8").catch(() => undefined)
      const path = item.scope === "project" ? item.path : `~/${PROJECT_DIR}/${item.key}`
      return content === undefined ? [] : [{ title: item.title, path, content }]
    })
  )
  return read.flat()
}

/** Every document's and agent rule's inclusion (the default where none is set) and each role's Always tokens. */
export async function listInclusion(source: KnowledgeSource, settings?: InclusionSettings): Promise<InclusionView> {
  const entries = await withInclusion(source, settings)
  const always = await Promise.all(
    entries
      .filter((e) => e.inclusion.include === "always")
      .map(async (e) => ({ inclusion: e.inclusion, content: await readFile(e.file, "utf8").catch(() => "") }))
  )
  return {
    items: entries.map(({ tab, scope, path, inclusion }) => ({ tab, scope, path, inclusion })),
    estimate: estimateTokens(always)
  }
}

/** The key a listed document's or agent rule's setting is stored under; `Invalid` for anything else, a Claude-loaded rule included. */
export async function inclusionKey(source: KnowledgeSource, tab: InclusionTab, scope: LibraryScope, path: string): Promise<string> {
  const item = (await listed(source)).find((i) => i.tab === tab && i.scope === scope && i.path === path)
  if (item === undefined) throw new Invalid(`${path} has no inclusion in the Library.`)
  return item.key
}

/** Sets a listed document's or agent rule's inclusion; `Invalid` for anything else, a Claude-loaded rule included. */
export async function setInclusion(
  source: KnowledgeSource,
  tab: InclusionTab,
  scope: LibraryScope,
  path: string,
  inclusion: Inclusion
): Promise<void> {
  await writeInclusionSetting(source.root, scope, await inclusionKey(source, tab, scope, path), inclusion)
}

/** The global items `local.yaml` sets that are not on this machine, by name, in the file's order. */
export async function missingGlobals({ root, home }: Pick<KnowledgeSource, "root" | "home">): Promise<string[]> {
  const names = Object.keys((await readInclusionSettings(root)).global)
  const present = await Promise.all(
    names.map((name) =>
      stat(join(home, PROJECT_DIR, name)).then(
        (s) => s.isFile(),
        () => false
      )
    )
  )
  return names.filter((_, i) => !present[i])
}
