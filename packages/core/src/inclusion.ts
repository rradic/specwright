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

/** Whether `text` names the item: an ADR by number (`ADR 0014`, `ADR-0014`), any item by file name (with `.md`) or title. */
export function mentions(item: Pick<InclusionItem, "kind" | "path" | "title">, text: string): boolean {
  const file = item.path.split(/[\\/]/).pop() ?? item.path
  const stem = file.replace(/\.md$/i, "")
  const patterns = [phrase(file)]
  if (item.title.trim() !== "") patterns.push(phrase(item.title.trim()))
  const number = item.kind === "adr" ? /^(\d+)/.exec(stem)?.[1] : undefined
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
