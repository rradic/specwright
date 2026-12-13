/**
 * The roles map (spec #70, ticket #79, ADR 0008): `.specwright/roles.md`, rendered by core from the
 * project's own documents and agent rules (never global ones), written after every change the
 * Library makes to them, and imported from `CLAUDE.md` by one line only when the user asks.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { renderRolesMap, rolesMapDrifted } from "@specwright/core"
import { PROJECT_DIR } from "../config.js"
import { setInclusion, withInclusion } from "./inclusion.js"
import type { KnowledgeSource } from "./library.js"

/** Where the map is, relative to the project root. */
export const ROLES_MAP_FILE = `${PROJECT_DIR}/roles.md`
/** The line "Add to CLAUDE.md" appends. */
export const ROLES_IMPORT = `@${ROLES_MAP_FILE}`

/** Whether the map differs from what the settings render, and whether `CLAUDE.md` imports it. */
export interface RolesMapStatus {
  readonly drifted: boolean
  readonly imported: boolean
}

const readIfAny = (file: string) =>
  readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return undefined
    throw e
  })

/**
 * Writes the map from the working tree's settings now. With `onlyIfPresent`, a project that has no
 * map yet is left without one: only an inclusion change or Regenerate creates it.
 */
export async function regenerateRolesMap(source: KnowledgeSource, { onlyIfPresent = false } = {}): Promise<void> {
  const file = join(source.root, ROLES_MAP_FILE)
  if (onlyIfPresent && (await readIfAny(file)) === undefined) return
  const text = renderRolesMap(await withInclusion(source))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
}

/** Whether a map on disk differs from what the settings render (no map is no drift), and whether `CLAUDE.md` imports it. */
export async function rolesMap(source: KnowledgeSource): Promise<RolesMapStatus> {
  const [current, items, claude] = await Promise.all([
    readIfAny(join(source.root, ROLES_MAP_FILE)),
    withInclusion(source),
    readIfAny(join(source.root, "CLAUDE.md"))
  ])
  return { drifted: rolesMapDrifted(current, items), imported: hasImport(claude ?? "") }
}

const hasImport = (claude: string) => claude.split(/\r?\n/).some((line) => line.trim() === ROLES_IMPORT)

/** "Add to CLAUDE.md": appends the import line, creating the file when absent; nothing when the line is there. */
export async function addRolesImport({ root }: Pick<KnowledgeSource, "root">): Promise<void> {
  const file = join(root, "CLAUDE.md")
  const claude = (await readIfAny(file)) ?? ""
  if (hasImport(claude)) return
  const separator = claude === "" || claude.endsWith("\n") ? "" : "\n"
  await writeFile(file, `${claude}${separator}${ROLES_IMPORT}\n`)
}

/** Sets an item's inclusion, then rewrites the map so it never goes stale through the app. */
export async function setInclusionAndRegenerate(
  source: KnowledgeSource,
  ...change: Parameters<typeof setInclusion> extends [unknown, ...infer Rest] ? Rest : never
): Promise<void> {
  await setInclusion(source, ...change)
  await regenerateRolesMap(source)
}
