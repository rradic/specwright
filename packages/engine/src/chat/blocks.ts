import type { Proposal } from "./tracker-tools.js"

/**
 * What a session shows, block by block (spec #50, ticket #57): our copy of every message and tool
 * step, stored in `app.db`'s `session_events` and drawn by the Chat screen from there.
 */

/** How often the agent asks before a tool runs, per session; there is no bypass mode (spec #50). */
export type PermissionMode = "default" | "acceptEdits" | "plan"

/**
 * The human's answer to a tool's approval card (#58): allow this call, allow it for the rest of the
 * session (the tool; for Bash, the same command), or deny it.
 */
export type ApprovalAnswer = "once" | "session" | "deny"

/** Why a turn ended: the agent finished, the user stopped it, or it failed. */
export type TurnEnd = "done" | "interrupted" | "error"

/**
 * What a context chip points at (#60): a spec or ticket by number, an ADR by its path in the
 * project, or the glossary; or terminal output ⌘I took (#66), which it carries itself: the
 * selection or a command's output, with the command and its exit status when it has them; or
 * a Library doc or agent rule that inclusion attached (#77), by its scope and path as the Library lists it.
 */
export type Chip =
  | { readonly kind: "spec"; readonly number: number }
  | { readonly kind: "ticket"; readonly number: number }
  | { readonly kind: "adr"; readonly path: string }
  | { readonly kind: "glossary" }
  | { readonly kind: "knowledge"; readonly scope: "project" | "global"; readonly path: string }
  | {
      readonly kind: "terminal"
      readonly label: string
      readonly text: string
      readonly command?: string
      readonly exitCode?: number
    }

export type SessionBlock =
  /**
   * A chip's content as read when the message below it was sent; `label` is what its chip shows,
   * `spec` a ticket chip's spec when it has one (#81), `auto` when inclusion attached it because the
   * message or its chips mention it (#77), not the human.
   */
  | {
      readonly kind: "attachment"
      readonly chip: Chip
      readonly label: string
      readonly content: string
      readonly spec?: number
      readonly auto?: true
    }
  /** What the user sent. */
  | { readonly kind: "user"; readonly text: string }
  /** What the agent said. */
  | { readonly kind: "text"; readonly text: string }
  /** A tool the agent called, its input as JSON text; `id` pairs it with its result. */
  | { readonly kind: "tool-call"; readonly id: string; readonly name: string; readonly input: string }
  /** What the tool gave back to the agent. */
  | { readonly kind: "tool-result"; readonly id: string; readonly output: string; readonly isError: boolean }
  /**
   * A file the agent wrote or edited in a turn (#61), one per file per turn: `id` is the first
   * edit's tool use id, `path` absolute, `before` the file as the turn found it (`null`: the turn
   * created it). Later edits in the turn change the file, not the block.
   */
  | { readonly kind: "artifact"; readonly id: string; readonly path: string; readonly before: string | null }
  /** The human kept the artifact's file as it is, or discarded it back to `before`. */
  | { readonly kind: "artifact-decision"; readonly id: string; readonly decision: ArtifactDecision }
  /**
   * A spec, tickets or an edit the agent proposed through a tracker tool (ADR 0007, #62): held
   * until the human accepts it (written through the Tracker) or discards it.
   */
  | { readonly kind: "proposal"; readonly id: string; readonly proposal: Proposal }
  /** The human published the proposal, as the item numbers it made or edited, or discarded it. */
  | {
      readonly kind: "proposal-decision"
      readonly id: string
      readonly decision: ArtifactDecision
      readonly numbers?: readonly number[]
    }
  /** The agent asks to run a tool (#58): `id` is its tool use id, `input` the full call as JSON text. */
  | { readonly kind: "approval-request"; readonly id: string; readonly name: string; readonly input: string }
  /** The answer to the request with the same `id`; `cancelled` when the turn ended unanswered, which denies it. */
  | { readonly kind: "approval"; readonly id: string; readonly answer: ApprovalAnswer | "cancelled" }
  /** The turn ended; `message` says why when it failed. */
  | { readonly kind: "turn-end"; readonly reason: TurnEnd; readonly message?: string }

export type ArtifactDecision = "accepted" | "discarded"

/**
 * What a session touched (#81), for the Sessions screen's spec, card and Skills filter: a spec or
 * ticket by number, an ADR by its path in the project, or a skill (a slash command) by name.
 */
export type SessionRef =
  | { readonly kind: "spec" | "ticket"; readonly number: number }
  | { readonly kind: "adr"; readonly path: string }
  | { readonly kind: "skill"; readonly name: string }

/** A block as stored: its session, its place in the session (from 1) and when it was shown. */
export interface SessionEvent {
  readonly session: string
  readonly seq: number
  /** ISO 8601. */
  readonly at: string
  readonly block: SessionBlock
}

/** The words a block carries, for the search spec E indexes: what was said, or the tool's name. */
export function searchableText(block: SessionBlock): string {
  switch (block.kind) {
    case "attachment":
      return block.label
    case "user":
    case "text":
      return block.text
    case "tool-call":
    case "approval-request":
      return block.name
    case "artifact":
      return block.path
    case "proposal":
      return block.proposal.kind === "tickets" ? block.proposal.tickets.map((t) => t.title).join("\n") : block.proposal.title
    case "tool-result":
    case "artifact-decision":
    case "proposal-decision":
    case "approval":
      return ""
    case "turn-end":
      return block.message ?? ""
  }
}

/** The slash command a message starts with (`/to-tickets …`), if any. */
const SLASH_COMMAND = /^\/([\w:.-]+)/

/**
 * What writing `block` tells of what its session touched (#81): a spec, ticket (and its spec) or
 * ADR chip, the slash command a user message starts with, a proposal's spec, and what an accepted
 * proposal made; `proposal` is the decided proposal, for a decision. An edit's number may be a spec
 * or a ticket, so neither is recorded for it.
 */
export function refsOf(block: SessionBlock, proposal?: Proposal): SessionRef[] {
  switch (block.kind) {
    case "attachment": {
      const { chip } = block
      if (chip.kind === "spec") return [{ kind: "spec", number: chip.number }]
      if (chip.kind === "adr") return [{ kind: "adr", path: chip.path }]
      if (chip.kind !== "ticket") return []
      const ticket: SessionRef = { kind: "ticket", number: chip.number }
      return block.spec === undefined ? [ticket] : [ticket, { kind: "spec", number: block.spec }]
    }
    case "user": {
      const name = SLASH_COMMAND.exec(block.text.trimStart())?.[1]
      return name === undefined ? [] : [{ kind: "skill", name }]
    }
    case "proposal":
      return block.proposal.kind === "tickets" ? [{ kind: "spec", number: block.proposal.spec }] : []
    case "proposal-decision": {
      if (block.decision !== "accepted" || proposal === undefined) return []
      const numbers = block.numbers ?? []
      if (proposal.kind === "spec") return numbers.map((number) => ({ kind: "spec", number }))
      if (proposal.kind === "tickets")
        return [...numbers.map((number): SessionRef => ({ kind: "ticket", number })), { kind: "spec", number: proposal.spec }]
      return []
    }
    default:
      return []
  }
}
