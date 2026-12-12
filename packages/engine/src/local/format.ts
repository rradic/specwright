/**
 * The local source's file format (brief §3, spec #11): YAML frontmatter between `---` lines, then
 * the body. Parsing one file is pure: text in, an item or the reason it is malformed out.
 */
import { isDeepStrictEqual } from "node:util"
import { type Document, isScalar, isSeq, parseDocument } from "yaml"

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

/** The line that starts `## Log` in a body: its offset, or `undefined` when there is none. */
const logOffset = (body: string): number | undefined => {
  let offset = 0
  for (const line of body.split("\n")) {
    if (LOG_HEADING.test(line.trim())) return offset
    offset += line.length + 1
  }
  return undefined
}

/** The body up to `## Log`, which is always the last section; leading blank lines dropped. */
export function withoutLog(body: string): string {
  const log = logOffset(body)
  const kept = log === undefined ? body : body.slice(0, log)
  const trimmed = kept.replace(/^(\s*\r?\n)+/, "").trimEnd()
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
 * A file cut into its exact bytes: the opening `---` line, the frontmatter, the closing `---` line
 * and the body after it. Reads and rewrites share this one splitter; rewrites change one part and
 * keep the others byte for byte.
 */
interface Parts {
  readonly open: string
  readonly front: string
  readonly close: string
  readonly body: string
}

function parts(text: string): Parts | undefined {
  const open = /^---[^\S\n]*\n/.exec(text)
  if (!open) return undefined
  const closing = /^---[^\S\n]*(?:\n|$)/gm
  closing.lastIndex = open[0].length
  const close = closing.exec(text)
  if (!close) return undefined
  return {
    open: open[0],
    front: text.slice(open[0].length, close.index),
    close: close[0],
    body: text.slice(close.index + close[0].length)
  }
}

/** The frontmatter text and the body, split on the `---` lines; `undefined` when there is none. */
export function splitFrontmatter(text: string): { front: string; body: string } | undefined {
  const split = parts(text)
  return split && { front: split.front, body: split.body }
}

const mustSplit = (text: string): Parts => {
  const split = parts(text)
  // Only files that parsed are written, so this is a bug, not a user's mistake.
  if (!split) throw new Error("The file has no frontmatter to rewrite.")
  return split
}

/**
 * Edits the frontmatter through the `yaml` Document API, which keeps key order, comments and
 * unknown keys; the body is left byte for byte.
 */
export function rewriteFrontmatter(text: string, edit: (doc: Document) => void): string {
  const { open, front, close, body } = mustSplit(text)
  const doc = parseDocument(front)
  const before: unknown = doc.toJS()
  edit(doc)
  // An edit that changes no value leaves the file as it was, formatting included.
  if (isDeepStrictEqual(before, doc.toJS())) return text
  return open + doc.toString({ lineWidth: 0, flowCollectionPadding: false }) + close + body
}

/** Sets `status: closed`, keeping a comment on the line. */
export const closeItem = (text: string): string =>
  rewriteFrontmatter(text, (doc) => {
    const status = doc.get("status", true)
    if (isScalar(status)) status.value = "closed"
    else doc.set("status", "closed")
  })

/** Replaces `labels`, keeping its flow or block style and its comment. */
export const setItemLabels = (text: string, labels: readonly string[]): string =>
  rewriteFrontmatter(text, (doc) => {
    const old = doc.get("labels", true)
    const node = doc.createNode([...labels])
    if (isSeq(old)) {
      node.flow = old.flow ?? false
      node.comment = old.comment
    }
    doc.set("labels", node)
  })

/**
 * Appends one `### <ISO time> · <author>` entry at the end of `## Log`, which is always the last
 * section; creates the section at the end when it is missing.
 */
export function appendLog(text: string, entry: { readonly time: Date; readonly author: string; readonly text: string }): string {
  const { body } = mustSplit(text)
  let out = text.endsWith("\n") ? text : `${text}\n`
  if (logOffset(body) === undefined) out += "\n## Log\n"
  return `${out}\n### ${entry.time.toISOString()} · ${entry.author}\n\n${entry.text.trim()}\n`
}

/** Replaces the body before `## Log`; the frontmatter and the log are kept byte for byte. */
export function replaceBody(text: string, body: string): string {
  const { open, front, close, body: old } = mustSplit(text)
  const start = logOffset(old)
  const trimmed = body.trim()
  const kept = trimmed ? `${trimmed}\n` : ""
  const log = start === undefined ? "" : `${kept ? "\n" : ""}${old.slice(start)}`
  return `${open}${front}${close}\n${kept}${log}`
}
