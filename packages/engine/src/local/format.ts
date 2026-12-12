/**
 * The local source's file format (brief §3, spec #11): YAML frontmatter between `---` lines, then
 * the body. Parsing one file is pure: text in, an item or the reason it is malformed out.
 */
import { type Document, parseDocument } from "yaml"

/** One spec or ticket file, as the frontmatter and body say. */
export interface ItemFile {
  readonly id: number
  readonly title: string
  readonly parent: number | undefined
  readonly open: boolean
  readonly labels: readonly string[]
  readonly blockedBy: readonly number[]
  /** The body without the `## Log` section. */
  readonly body: string
  /** Frontmatter keys the format doesn't know; kept on rewrite. */
  readonly unknownKeys: readonly string[]
}

export type Parsed = { readonly ok: true; readonly file: ItemFile } | { readonly ok: false; readonly reason: string }

const KEYS = new Set(["id", "title", "parent", "status", "labels", "blocked_by"])
const LOG_HEADING = /^##\s+Log\s*$/

/** The frontmatter text and the body, split on the `---` lines; `undefined` when there is none. */
export function splitFrontmatter(text: string): { front: string; body: string } | undefined {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trimEnd() !== "---") return undefined
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---")
  if (end < 0) return undefined
  return { front: lines.slice(1, end).join("\n"), body: lines.slice(end + 1).join("\n") }
}

/** The body up to `## Log`, which is always the last section; leading blank lines dropped. */
export function withoutLog(body: string): string {
  const lines = body.split(/\r?\n/)
  const log = lines.findIndex((line) => LOG_HEADING.test(line.trim()))
  const kept = (log < 0 ? lines : lines.slice(0, log)).join("\n")
  const trimmed = kept.replace(/^(\s*\n)+/, "").trimEnd()
  return trimmed ? `${trimmed}\n` : ""
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0

export function parseItemFile(text: string): Parsed {
  const split = splitFrontmatter(text)
  if (!split) return { ok: false, reason: "no frontmatter between `---` lines at the top of the file" }
  const doc = parseDocument(split.front)
  const yamlError = doc.errors[0]
  if (yamlError) return { ok: false, reason: `the frontmatter is not valid YAML: ${yamlError.message.split("\n")[0]}` }
  const data: unknown = doc.toJS()
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, reason: "the frontmatter is not a map of keys" }
  }
  const front = data as Record<string, unknown>
  const { id, title, parent, status = "open", labels = [], blocked_by: blockedBy = [] } = front

  if (!isNumber(id)) return { ok: false, reason: "`id` must be a positive whole number" }
  if (typeof title !== "string" || !title.trim()) return { ok: false, reason: "`title` must be a non-empty string" }
  if (parent !== undefined && !isNumber(parent)) return { ok: false, reason: "`parent` must be a positive whole number" }
  if (status !== "open" && status !== "closed") return { ok: false, reason: "`status` must be `open` or `closed`" }
  if (!Array.isArray(labels) || !labels.every((l) => typeof l === "string")) {
    return { ok: false, reason: "`labels` must be a list of strings" }
  }
  if (!Array.isArray(blockedBy) || !blockedBy.every(isNumber)) {
    return { ok: false, reason: "`blocked_by` must be a list of item numbers" }
  }
  return {
    ok: true,
    file: {
      id,
      title,
      parent,
      open: status === "open",
      labels,
      blockedBy,
      body: withoutLog(split.body),
      unknownKeys: Object.keys(front).filter((k) => !KEYS.has(k))
    }
  }
}

/**
 * The file with its frontmatter changed by `edit`, through the `yaml` Document API so key order,
 * comments and unknown keys stay; the body is kept byte for byte. `undefined` with no frontmatter.
 */
export function rewriteFrontmatter(text: string, edit: (doc: Document) => void): string | undefined {
  const lines = text.split("\n")
  if (lines[0]?.trimEnd() !== "---") return undefined
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---")
  if (end < 0) return undefined
  const doc = parseDocument(lines.slice(1, end).join("\n"))
  edit(doc)
  return [lines[0], doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n$/, ""), ...lines.slice(end)].join("\n")
}
