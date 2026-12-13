/**
 * The Library's reads of a knowledge document (spec #70, ticket #71): an ADR's status, the specs
 * and tickets citing it, and the glossary terms its text uses. Pure, over text the engine read.
 */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/**
 * An ADR's status as the ADR states it: a `status` frontmatter key, else a `Status:` line (bold or
 * in a list item allowed). `undefined` when it states none; the Library never infers one.
 */
export function adrStatus(text: string): string | undefined {
  const front = FRONTMATTER.exec(text)
  if (front !== null) {
    const key = /^status\s*:\s*(.+?)\s*$/im.exec(front[1] ?? "")
    if (key?.[1] !== undefined) return unquote(key[1])
  }
  const body = front === null ? text : text.slice(front[0].length)
  const line = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*|__)?Status(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*(.+?)[ \t]*$/m.exec(body)
  const value = line?.[1]?.trim()
  return value === undefined || value === "" ? undefined : value
}

const unquote = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2")

/** A spec or ticket as "Cited by" reads it. */
export interface CitingItem {
  readonly number: number
  readonly kind: "spec" | "ticket"
  readonly title: string
  readonly body: string
}

export type Citation = Omit<CitingItem, "body">

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * The specs and tickets whose body mentions the ADR at `path`: by its number (`ADR 0014` or
 * `ADR-0014`, the number as its file name writes it) or by its file name (with or without `.md`).
 * In the order given.
 */
export function citedBy(path: string, items: readonly CitingItem[]): Citation[] {
  const file = path.split(/[\\/]/).pop() ?? path
  const stem = file.replace(/\.md$/i, "")
  const number = /^(\d+)/.exec(stem)?.[1]
  const patterns = [new RegExp(`(?<![\\w-])${escapeRegExp(stem)}(?![\\w-])`)]
  if (number !== undefined) patterns.push(new RegExp(`\\bADR[ -]${escapeRegExp(number)}(?!\\d)`, "i"))
  return items.filter((item) => patterns.some((p) => p.test(item.body))).map(({ number: n, kind, title }) => ({ number: n, kind, title }))
}

/** The glossary's terms: each `**Term**:` that opens an entry, in the glossary's order. */
export function glossaryTerms(glossary: string): string[] {
  return [...glossary.matchAll(/^\*\*(.+?)\*\*:/gm)].map((m) => (m[1] ?? "").trim()).filter((t) => t !== "")
}

/** The `terms` that `text` uses as whole words, in any case, in the order of `terms`. */
export function termsUsed(text: string, terms: readonly string[]): string[] {
  return terms.filter((term) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, "iu").test(text))
}
