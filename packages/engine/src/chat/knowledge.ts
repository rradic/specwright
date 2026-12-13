/**
 * Knowledge in chat sessions (spec #70, ticket #77; ADR 0008): what the Library gives a session.
 * Its Always items go after the agent's system prompt; each message's When mentioned items, named
 * in the message or its chips' content, go above it as attachments marked auto. Which items apply
 * is core's `resolveInclusion`; this only picks the session's roles and words the result.
 */
import { type InclusionRole, resolveInclusion } from "@specwright/core"
import type { IncludedItem } from "../library/inclusion.js"
import type { Chip } from "./blocks.js"
import type { Attachment } from "./context.js"

/** A session's roles: chat, and implementer too in a take-over, which continues a worker's ticket. */
export const sessionRoles = (takeOver: boolean): readonly InclusionRole[] => (takeOver ? ["chat", "implementer"] : ["chat"])

const keyOf = (item: IncludedItem) => `${item.scope}\0${item.path}`

/** Each item once, in the order of the roles and then of the items. */
function applying(items: readonly IncludedItem[], roles: readonly InclusionRole[], text: string, reason: "always" | "mentioned") {
  const found = new Map<string, IncludedItem>()
  for (const role of roles)
    for (const included of resolveInclusion(items, role, text))
      if (included.reason === reason && !found.has(keyOf(included.item))) found.set(keyOf(included.item), included.item)
  return [...found.values()]
}

/** Where an item's file is, as the agent can read it: the project path, or under `~/` for a global one. */
const whereOf = (item: IncludedItem) =>
  item.scope === "project" ? item.path : item.kind === "rule" ? `~/${item.path}` : `~/.specwright/knowledge/${item.path}`

/** The appended system prompt: each Always item of the roles with its title, path and content; `undefined` when none. */
export function knowledgePrompt(items: readonly IncludedItem[], roles: readonly InclusionRole[]): string | undefined {
  const always = applying(items, roles, "", "always")
  if (always.length === 0) return undefined
  return [
    "# Knowledge and rules from the Specwright Library",
    ...always.map((i) => `## ${i.title} (${whereOf(i)})\n\n${i.content.trim()}`)
  ].join("\n\n")
}

/** The chip an item is attached as: an ADR's or the glossary's own, else a Library chip. */
const chipOf = (item: IncludedItem): Chip =>
  item.kind === "adr" && item.scope === "project"
    ? { kind: "adr", path: item.path }
    : item.kind === "glossary"
      ? { kind: "glossary" }
      : { kind: "knowledge", scope: item.scope, path: item.path }

const normal = (path: string) => path.replace(/^\.\//, "")
const sameChip = (a: Chip, b: Chip) =>
  a.kind === b.kind &&
  (a.kind === "glossary" ||
    (a.kind === "adr" && b.kind === "adr" && normal(a.path) === normal(b.path)) ||
    (a.kind === "knowledge" && b.kind === "knowledge" && a.scope === b.scope && a.path === b.path))

/**
 * The auto attachments for a message: the roles' When mentioned items that `text` or the
 * attachments' content names, leaving out those in the system prompt already (Always for one of
 * the roles) and those attached by hand.
 */
export function autoAttachments(
  items: readonly IncludedItem[],
  roles: readonly InclusionRole[],
  text: string,
  attached: readonly Attachment[]
): Attachment[] {
  const always = new Set(applying(items, roles, "", "always").map(keyOf))
  const mentionText = [text, ...attached.map((a) => a.content)].join("\n\n")
  return applying(items, roles, mentionText, "mentioned")
    .filter((i) => !always.has(keyOf(i)))
    .map((i) => ({ chip: chipOf(i), label: i.title, content: i.content, auto: true as const }))
    .filter((a) => !attached.some((h) => sameChip(h.chip, a.chip)))
}
