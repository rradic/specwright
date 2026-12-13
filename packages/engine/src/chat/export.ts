/**
 * A session as one Markdown file (#83), for sharing or archiving: what the user and the agent said,
 * each tool step as one line (its name and a short input, never its output), each file artifact as
 * its path and a fenced diff with the human's decision, each proposal as its title and decision, and
 * each chip as its label. Approvals, tool output and turn ends stay out.
 */

import { relative, sep } from "node:path"
import { lineDiff } from "@specwright/core"
import type { SessionRecord } from "../app-state/app-state.js"
import type { ArtifactDecision, SessionBlock, SessionEvent } from "./blocks.js"

/** How long a tool step's input may be on its line. */
const SHORT_INPUT = 80

/** The input fields that say what a tool step did, most telling first. */
const TELLING_FIELDS = ["file_path", "command", "pattern", "path", "url", "query", "description", "prompt"] as const

/** A tool's input in a few words: its most telling field, or the whole input, on one line and cut short. */
export function shortInput(input: string): string {
  let text = input
  try {
    const parsed: unknown = JSON.parse(input)
    if (typeof parsed === "object" && parsed !== null) {
      const fields = parsed as Record<string, unknown>
      const field = TELLING_FIELDS.find((name) => typeof fields[name] === "string")
      text = field === undefined ? JSON.stringify(parsed) : String(fields[field])
    }
  } catch {
    // Not JSON: the input as it came.
  }
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > SHORT_INPUT ? `${line.slice(0, SHORT_INPUT - 1)}…` : line
}

/** The length of the longest run of backticks in `text`, 0 when none. */
const longestTickRun = (text: string): number => Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))

/** A backtick fence longer than any run of backticks in `text`, so the text cannot close it. */
const fenceFor = (text: string): string => {
  const longest = Math.max(2, longestTickRun(text))
  return "`".repeat(longest + 1)
}

/** Inline code that `text` cannot close. */
const code = (text: string): string => {
  const ticks = "`".repeat(longestTickRun(text) + 1)
  return ticks.length > 1 ? `${ticks} ${text} ${ticks}` : `\`${text}\``
}

/**
 * The Markdown of `session` from its blocks; `files` holds each artifact's file as it is now (by
 * absolute path, `null`: absent), the diff's new side.
 */
export function sessionMarkdown(
  session: SessionRecord,
  events: readonly SessionEvent[],
  files: ReadonlyMap<string, string | null>
): string {
  const blocks = events.map((e) => e.block)
  const decisions = new Map<string, ArtifactDecision>()
  const published = new Map<string, readonly number[]>()
  for (const b of blocks) {
    if (b.kind === "artifact-decision") decisions.set(b.id, b.decision)
    if (b.kind === "proposal-decision") {
      decisions.set(b.id, b.decision)
      if (b.numbers !== undefined && b.numbers.length > 0) published.set(b.id, b.numbers)
    }
  }
  const decisionOf = (id: string) => decisions.get(id) ?? "undecided"
  const where = (path: string) => {
    if (session.project === null) return path
    const inside = relative(session.project, path)
    return inside === "" || inside.startsWith("..") || inside.startsWith(sep) ? path : inside
  }

  const title = session.title === "" ? "Untitled session" : session.title
  const paragraphs: string[] = [
    `# ${title}`,
    `${session.project === null ? "No project" : `Project: ${session.project}`}  \nStarted: ${session.created}`
  ]
  /** Consecutive tool steps make one list. */
  let tools: string[] | undefined
  const add = (paragraph: string) => {
    tools = undefined
    paragraphs.push(paragraph)
  }
  const render = (b: SessionBlock) => {
    switch (b.kind) {
      case "attachment":
        return add(`**Attached:** ${b.label}`)
      case "user":
        add("**You:**")
        return add(b.text)
      case "text":
        add("**Agent:**")
        return add(b.text)
      case "tool-call": {
        const line = `- Tool: ${b.name} ${code(shortInput(b.input))}`
        if (tools === undefined) {
          add(line)
          tools = [line]
        } else {
          tools.push(line)
          paragraphs[paragraphs.length - 1] = tools.join("\n")
        }
        return
      }
      case "artifact": {
        add(`**File:** ${code(where(b.path))} (${decisionOf(b.id)})`)
        const diff = lineDiff(b.before, files.get(b.path) ?? null)
          .map((line) => `${line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}${line.text}`)
          .join("\n")
        const fence = fenceFor(diff)
        return add(`${fence}diff\n${diff === "" ? "" : `${diff}\n`}${fence}`)
      }
      case "proposal": {
        const { proposal } = b
        const numbers = published.get(b.id)
        const made = numbers === undefined ? "" : ` → ${numbers.map((n) => `#${n}`).join(", ")}`
        const heading =
          proposal.kind === "spec"
            ? proposal.title
            : proposal.kind === "edit"
              ? `Edit of #${proposal.number} ${proposal.title}`
              : `Tickets for #${proposal.spec} ${proposal.specTitle}`
        add(`**Proposal:** ${heading} (${decisionOf(b.id)})${made}`)
        if (proposal.kind === "tickets") add(proposal.tickets.map((t) => `- ${t.title}`).join("\n"))
        return
      }
      default:
        return
    }
  }
  for (const b of blocks) render(b)
  return `${paragraphs.join("\n\n")}\n`
}
