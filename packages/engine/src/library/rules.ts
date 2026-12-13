/**
 * The Library's Rules and Skills (spec #70, ticket #72), read-only. Rules come in three groups:
 * what the agent always loads by itself (its instructions files, the files they import with
 * `@path`, its rules folder; the project's and the user's), Specwright's agent rules, and the
 * build prompts, each the engine's default or the project's customized copy (ADR 0004). Skills
 * and commands are the project's, the user's, or a plugin's (read-only). Which folders hold the
 * agent's rules and skills is its layout (`layout.ts`), Claude Code's by default.
 */
import { readdir, readFile, stat } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, sep } from "node:path"
import { parse } from "yaml"
import { DEFAULT_PROMPTS, overridePath, splitCustomized } from "../prompts/render.js"
import { Invalid } from "../tracker.js"
import { contentHash } from "./hash.js"
import { type AgentLayout, CLAUDE_CODE_LAYOUT } from "./layout.js"
import { type LibraryScope, markdownUnder, titleOf } from "./library.js"

/** Specwright's agent rules, in the project and under the user's home folder. */
export const AGENT_RULES = ".specwright/agent-rules"

export type BuildPrompt = "implementer" | "reviewer" | "fixer" | "rules"
export const BUILD_PROMPTS: readonly BuildPrompt[] = ["implementer", "reviewer", "fixer", "rules"]

/** Where a rule's file is: the project (relative to its root), the user's home, or the engine's defaults (a file name). */
export type RuleScope = LibraryScope | "engine"

/**
 * A rule as the Library lists it. `claude`: the agent loads it into every one of its agents, so
 * it never gets an inclusion; `agent`: one of Specwright's agent rules; `build`: a build prompt.
 * A global path is relative to the user's home folder.
 */
export type RuleItem =
  | { readonly group: "claude" | "agent"; readonly scope: LibraryScope; readonly path: string; readonly title: string }
  | {
      readonly group: "build"
      readonly prompt: BuildPrompt
      readonly state: "default" | "customized"
      readonly scope: "engine" | "project"
      readonly path: string
      /**
       * A customized copy whose header names a default other than the current one (#74): "The default
       * changed since you customized". Never for a default or a copy made by hand, without a header.
       */
      readonly defaultChanged: boolean
    }

export type SkillScope = LibraryScope | "plugin"

/** A skill or slash command; a plugin's is read-only. A global or plugin path is relative to the user's home folder. */
export interface SkillItem {
  readonly scope: SkillScope
  readonly kind: "skill" | "command"
  /** A skill's frontmatter `name` or folder; a command's file name, `:` between its folders. */
  readonly name: string
  /** The plugin that ships it, for a plugin skill. */
  readonly plugin?: string
  readonly path: string
  readonly description?: string
  readonly readOnly: boolean
}

export interface AgentFilesSource {
  readonly root: string
  readonly home: string
  /** The agent's layout; Claude Code's when absent. */
  readonly layout?: AgentLayout
}

/** Claude Code follows imports this many hops deep. */
const IMPORT_DEPTH = 5

const toPosix = (path: string) => path.split(sep).join("/")
const isFile = (path: string) =>
  stat(path).then(
    (s) => s.isFile(),
    () => false
  )
const skipped = (name: string) => name.startsWith(".") || name === "node_modules"

/** Every file named `name` under `folder`, relative to it and sorted; hidden folders and `node_modules` are not entered. */
async function filesNamed(folder: string, name: string): Promise<string[]> {
  const found: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.isFile() && e.name === name) found.push(toPosix(relative(folder, join(dir, e.name))))
      else if (e.isDirectory() && !skipped(e.name)) await walk(join(dir, e.name))
    }
  }
  await walk(folder)
  return found.sort()
}

/** Every `@path` a file imports, absolute: outside code spans and blocks, relative to the file, `~/` to home. */
function importsOf(text: string, file: string, home: string): string[] {
  const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "")
  return [...prose.matchAll(/(?:^|[\s(["'])@([^\s)\]"']+)/g)].flatMap(([, target]) => {
    if (target === undefined) return []
    const path = target.replace(/[.,;:]+$/, "")
    if (path.startsWith("~/")) return [join(home, path.slice(2))]
    return [isAbsolute(path) ? path : join(dirname(file), path)]
  })
}

/** Where an absolute path lives for the Library: the project before the home folder, which may hold it. */
function placeOf(file: string, root: string, home: string): { scope: LibraryScope; path: string } | undefined {
  for (const [scope, base] of [
    ["project", root],
    ["global", home]
  ] as const) {
    const path = relative(base, file)
    if (path !== "" && !path.startsWith("..") && !isAbsolute(path)) return { scope, path: toPosix(path) }
  }
  return undefined
}

/** The files the agent always loads: instructions files (the project's anywhere below its root), their imports, the rules folders. */
async function claudeLoaded({ root, home, layout = CLAUDE_CODE_LAYOUT }: AgentFilesSource): Promise<Set<string>> {
  const { project, global } = layout
  const instructions = [
    ...(await filesNamed(root, project.instructions)).map((p) => join(root, p)),
    ...((await isFile(join(home, global.instructions))) ? [join(home, global.instructions)] : [])
  ]
  const files = new Set([
    ...instructions,
    ...(await markdownUnder(join(root, project.rules))).map((p) => join(root, project.rules, p)),
    ...(await markdownUnder(join(home, global.rules))).map((p) => join(home, global.rules, p))
  ])
  let frontier = instructions
  for (let depth = 0; depth < IMPORT_DEPTH && frontier.length > 0; depth++) {
    const next: string[] = []
    for (const file of frontier) {
      const text = await readFile(file, "utf8").catch(() => "")
      for (const imported of importsOf(text, file, home)) {
        if (files.has(imported) || !(await isFile(imported))) continue
        files.add(imported)
        next.push(imported)
      }
    }
    frontier = next
  }
  return files
}

const byScopeThenPath = <T extends { scope: string; path: string }>(a: T, b: T) =>
  a.scope === b.scope ? (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) : a.scope === "project" ? -1 : 1

/** A build prompt's default, as a file name under the engine's defaults. */
export const defaultFile = (prompt: BuildPrompt): string => `${prompt}.md`

/** The engine's current default for a build prompt. */
export const readDefaultPrompt = (prompt: BuildPrompt): Promise<string> => readFile(join(DEFAULT_PROMPTS, defaultFile(prompt)), "utf8")

/** The three rule groups: what the agent always loads, the agent rules, the build prompts. */
export async function listRules(source: AgentFilesSource): Promise<RuleItem[]> {
  const { root, home } = source
  const loaded = await claudeLoaded(source)
  const claude = await Promise.all(
    [...loaded].flatMap((file) => {
      const place = placeOf(file, root, home)
      return place === undefined ? [] : [titleOf(file, place.path).then((title): RuleItem => ({ group: "claude", ...place, title }))]
    })
  )
  const agentRules = (base: string, scope: LibraryScope) =>
    markdownUnder(join(base, AGENT_RULES)).then((all) =>
      Promise.all(
        all
          .filter((p) => !loaded.has(join(base, AGENT_RULES, p)))
          .map(async (p): Promise<RuleItem> => {
            const path = `${AGENT_RULES}/${p}`
            return { group: "agent", scope, path, title: await titleOf(join(base, path), path) }
          })
      )
    )
  const build = await Promise.all(
    BUILD_PROMPTS.map(async (prompt): Promise<RuleItem> => {
      const path = toPosix(overridePath(prompt))
      const copy = await readFile(join(root, path), "utf8").catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT" || e.code === "EISDIR") return undefined
        throw e
      })
      if (copy === undefined)
        return { group: "build", prompt, state: "default", scope: "engine", path: defaultFile(prompt), defaultChanged: false }
      const { from } = splitCustomized(copy)
      const defaultChanged = from !== undefined && from !== contentHash(await readDefaultPrompt(prompt))
      return { group: "build", prompt, state: "customized", scope: "project", path, defaultChanged }
    })
  )
  return [...claude.sort(byScopeThenPath), ...(await agentRules(root, "project")), ...(await agentRules(home, "global")), ...build]
}

/** A listed rule's text; `Invalid` for anything not listed, so no other file is read. */
export async function readRule(source: AgentFilesSource, scope: RuleScope, path: string): Promise<{ content: string; hash: string }> {
  const listed = (await listRules(source)).some((r) => r.scope === scope && r.path === path)
  if (!listed) throw new Invalid(`${path} is not a rule in the Library.`)
  const base = scope === "project" ? source.root : scope === "global" ? source.home : DEFAULT_PROMPTS
  const content = await readFile(join(base, path), "utf8")
  return { content, hash: contentHash(content) }
}

/** A file's frontmatter, or none when it has none or it doesn't parse. */
function frontmatter(text: string): Record<string, unknown> {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1]
  if (front === undefined) return {}
  try {
    const value: unknown = parse(front)
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)

async function skillAt(
  base: string,
  path: string,
  fallbackName: string,
  item: Pick<SkillItem, "scope" | "kind"> & { plugin?: string }
): Promise<SkillItem> {
  const front = frontmatter(await readFile(join(base, path), "utf8").catch(() => ""))
  const description = text(front.description)
  return {
    ...item,
    name: (item.kind === "skill" ? text(front.name) : undefined) ?? fallbackName,
    ...(item.plugin === undefined ? {} : { plugin: item.plugin }),
    path,
    ...(description === undefined ? {} : { description }),
    readOnly: item.scope === "plugin"
  }
}

/** The skills under `folder` of `base`: each a folder holding the layout's skill file. */
async function skillsIn(
  base: string,
  folder: string,
  skillFile: string,
  item: Pick<SkillItem, "scope"> & { plugin?: string }
): Promise<SkillItem[]> {
  const skillEntries = await readdir(join(base, folder), { withFileTypes: true }).catch(() => [])
  const skills = await Promise.all(
    skillEntries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .map(async (name) => {
        const path = `${folder}/${name}/${skillFile}`
        return (await isFile(join(base, path))) ? [await skillAt(base, path, name, { ...item, kind: "skill" })] : []
      })
  )
  return skills.flat()
}

/** The skills (each a folder holding the layout's skill file) and commands under one base folder. */
async function skillsAndCommands(
  base: string,
  folders: { skills: string; commands: string },
  skillFile: string,
  scope: LibraryScope
): Promise<SkillItem[]> {
  const skills = await skillsIn(base, folders.skills, skillFile, { scope })
  const commands = await Promise.all(
    (await markdownUnder(join(base, folders.commands))).map((p) =>
      skillAt(base, `${folders.commands}/${p}`, p.replace(/\.md$/i, "").replaceAll("/", ":"), { scope, kind: "command" })
    )
  )
  return [...skills, ...commands]
}

/** A JSON file's value, or `undefined` when it is missing or doesn't parse. */
const readJson = (path: string): Promise<unknown> =>
  readFile(path, "utf8").then(
    (t) => JSON.parse(t) as unknown,
    () => undefined
  )
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Plugin skills of the plugins the agent records as installed and enabled, from the installed version's folder. */
async function pluginSkills(home: string, layout: AgentLayout): Promise<SkillItem[]> {
  const installed = asRecord(asRecord(await readJson(join(home, layout.global.installedPlugins))).plugins)
  const enabled = asRecord(asRecord(await readJson(join(home, layout.global.settings))).enabledPlugins)
  const items: SkillItem[] = []
  for (const [id, installs] of Object.entries(installed).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (enabled[id] !== true || !Array.isArray(installs)) continue
    const plugin = id.split("@")[0] ?? id
    const installPath = text(asRecord(installs.at(-1)).installPath)
    const base = installPath === undefined ? undefined : placeOf(installPath, home, home)
    if (base === undefined) continue
    items.push(...(await skillsIn(home, `${base.path}/${layout.global.pluginSkills}`, layout.skillFile, { scope: "plugin", plugin })))
  }
  return items
}

/** The project's skills and commands, the user's, then the plugins' (read-only). */
export async function listSkills({ root, home, layout = CLAUDE_CODE_LAYOUT }: AgentFilesSource): Promise<SkillItem[]> {
  const [project, global, plugins] = await Promise.all([
    skillsAndCommands(root, layout.project, layout.skillFile, "project"),
    skillsAndCommands(home, layout.global, layout.skillFile, "global"),
    pluginSkills(home, layout)
  ])
  return [...project, ...global, ...plugins]
}

/** A listed skill's text; `Invalid` for anything not listed. Skills are never written from the Library. */
export async function readSkill(source: AgentFilesSource, scope: SkillScope, path: string): Promise<{ content: string }> {
  const listed = (await listSkills(source)).some((s) => s.scope === scope && s.path === path)
  if (!listed) throw new Invalid(`${path} is not a skill in the Library.`)
  return { content: await readFile(join(scope === "project" ? source.root : source.home, path), "utf8") }
}
