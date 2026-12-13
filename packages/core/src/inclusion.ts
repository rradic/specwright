/**
 * Inclusion (spec #70, ticket #75; GLOSSARY: Inclusion): which knowledge documents and agent rules
 * reach an agent playing a role. Pure: the engine reads the items and their settings, this decides.
 */

/** The roles an item can go to: a chat session and the build roles (spec #70). */
export type InclusionRole = "chat" | "implementer" | "reviewer" | "fixer"
export const INCLUSION_ROLES: readonly InclusionRole[] = ["chat", "implementer", "reviewer", "fixer"]

export type InclusionMode = "always" | "mentioned" | "never"
export const INCLUSION_MODES: readonly InclusionMode[] = ["always", "mentioned", "never"]

/** An item's inclusion, as `project.yaml`'s `knowledge:` and `.specwright/local.yaml` store it. */
export interface Inclusion {
  readonly include: InclusionMode
  readonly roles: readonly InclusionRole[]
}

/** What an item without a setting gets: When mentioned, for every role. */
export const DEFAULT_INCLUSION: Inclusion = { include: "mentioned", roles: INCLUSION_ROLES }

/** A role's Always items above this many estimated tokens get a warning. */
export const TOKEN_WARNING = 20_000

/** A knowledge document or agent rule as inclusion reads it. Only an ADR has a number, the digits its file name starts with. */
export interface InclusionItem {
  readonly scope: "project" | "global"
  readonly kind: "adr" | "glossary" | "doc" | "rule"
  readonly path: string
  readonly title: string
  readonly inclusion: Inclusion
}

/** An item that applies, and why: Always for the role, or mentioned in the text. */
export interface Included<T extends InclusionItem> {
  readonly item: T
  readonly reason: "always" | "mentioned"
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const LETTER = "[\\p{L}\\p{N}_]"
const phrase = (text: string) => new RegExp(`(?<!${LETTER})${escapeRegExp(text)}(?!${LETTER})`, "iu")

/** What names an item: an ADR's number, its file name (with `.md`) and its title. */
function names(item: Pick<InclusionItem, "kind" | "path" | "title">) {
  const file = item.path.split(/[\\/]/).pop() ?? item.path
  const number = item.kind === "adr" ? /^(\d+)/.exec(file)?.[1] : undefined
  const title = item.title.trim()
  return { number, file, title: title === "" ? undefined : title }
}

/** Whether `text` names the item: an ADR by number (`ADR 0014`, `ADR-0014`), any item by file name (with `.md`) or title. */
export function mentions(item: Pick<InclusionItem, "kind" | "path" | "title">, text: string): boolean {
  const { number, file, title } = names(item)
  const patterns = [phrase(file)]
  if (title !== undefined) patterns.push(phrase(title))
  if (number !== undefined) patterns.push(new RegExp(`(?<!${LETTER})ADR[ -]${escapeRegExp(number)}(?!\\d)`, "iu"))
  return patterns.some((p) => p.test(text))
}

/**
 * The items that apply to `role` for `text` (a ticket's body and its spec's, or a chat message and
 * its chips' content): every Always item for the role, then every When mentioned item for the role
 * that the text names. Each item once, in the order given.
 */
export function resolveInclusion<T extends InclusionItem>(items: readonly T[], role: InclusionRole, text: string): Included<T>[] {
  const seen = new Set<string>()
  const always: Included<T>[] = []
  const mentioned: Included<T>[] = []
  for (const item of items) {
    const key = `${item.scope}\0${item.path}`
    if (seen.has(key) || !item.inclusion.roles.includes(role)) continue
    if (item.inclusion.include === "always") always.push({ item, reason: "always" })
    else if (item.inclusion.include === "mentioned" && mentions(item, text)) mentioned.push({ item, reason: "mentioned" })
    else continue
    seen.add(key)
  }
  return [...always, ...mentioned]
}

/** A role's estimated tokens from its Always items, and whether that is over `TOKEN_WARNING`. */
export interface RoleEstimate {
  readonly tokens: number
  readonly over: boolean
}

/** Each role's tokens from its Always items, at four characters a token. */
export function estimateTokens(
  items: readonly { readonly inclusion: Inclusion; readonly content: string }[]
): Record<InclusionRole, RoleEstimate> {
  const estimate = {} as Record<InclusionRole, RoleEstimate>
  for (const role of INCLUSION_ROLES) {
    const chars = items
      .filter((i) => i.inclusion.include === "always" && i.inclusion.roles.includes(role))
      .reduce((sum, i) => sum + i.content.length, 0)
    const tokens = Math.ceil(chars / 4)
    estimate[role] = { tokens, over: tokens > TOKEN_WARNING }
  }
  return estimate
}

/** Where a skill or slash command comes from: the project, the user's own folders, or a plugin. */
export type SkillScope = "project" | "global" | "plugin"

/**
 * A skill's inclusion when none is set (#78): the project's are on for chat and every build role;
 * the user's and plugins' on for chat only, so a run never depends on a personal skill by accident.
 * A skill is a switch: `never` is off, any other mode on.
 */
export function defaultSkillInclusion(scope: SkillScope): Inclusion {
  return { include: "always", roles: scope === "project" ? INCLUSION_ROLES : ["chat"] }
}

/** Whether a skill with this setting reaches an agent playing `role`. */
export const skillIncluded = (inclusion: Inclusion, role: InclusionRole): boolean =>
  inclusion.include !== "never" && inclusion.roles.includes(role)

/** The build roles `roles.md` maps, in its order; chat has no lane and reads its items in the session. */
const MAP_ROLES = [
  ["implementer", "Implementer"],
  ["reviewer", "Reviewer"],
  ["fixer", "Fixer"]
] as const satisfies readonly (readonly [InclusionRole, string])[]

/** The line `.specwright/roles.md` opens with. */
export const ROLES_MAP_HEADER =
  "<!-- Generated by Specwright from project.yaml's inclusion settings: edit them in the Library, not this file. -->"

const quoted = (terms: readonly string[]) => {
  const q = terms.map((t) => `“${t}”`)
  return q.length < 2 ? q.join("") : `${q.slice(0, -1).join(", ")} or ${q[q.length - 1]}`
}

/**
 * `.specwright/roles.md` (#79, ADR 0008): for each build role, the project's documents and agent
 * rules it always reads and those it reads when mentioned, with what mentions them. Global items
 * are left out: they are personal, and the file is committed.
 */
export function renderRolesMap(items: readonly InclusionItem[]): string {
  const project = items.filter((i) => i.scope === "project").toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const entry = (i: InclusionItem) => `- \`${i.path}\`${i.title.trim() === "" ? "" : `: ${i.title.trim()}`}`
  const list = (lines: readonly string[]) => (lines.length === 0 ? ["- Nothing"] : lines)
  const lines = [ROLES_MAP_HEADER, "# Roles", "", "Which project documents each build role reads (ADR 0008).", ""]
  for (const [role, name] of MAP_ROLES) {
    const mine = project.filter((i) => i.inclusion.roles.includes(role))
    const always = mine.filter((i) => i.inclusion.include === "always").map(entry)
    const mentioned = mine
      .filter((i) => i.inclusion.include === "mentioned")
      .map((i) => {
        const { number, file, title } = names(i)
        const terms = [number === undefined ? undefined : `ADR ${number}`, file, title === file ? undefined : title]
        return `${entry(i)}, when a ticket or its spec mentions ${quoted(terms.filter((t) => t !== undefined))}`
      })
    lines.push(`## ${name}`, "", "Always reads:", "", ...list(always), "", "Reads when mentioned:", "", ...list(mentioned), "")
  }
  return lines.join("\n")
}

/** Whether `current` (the file's text; `undefined` when there is none yet) differs from what `items` render, line endings aside. */
export function rolesMapDrifted(current: string | undefined, items: readonly InclusionItem[]): boolean {
  return current !== undefined && current.replaceAll("\r\n", "\n") !== renderRolesMap(items)
}
