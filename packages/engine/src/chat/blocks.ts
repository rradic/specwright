/**
 * What a session shows, block by block (spec #50, ticket #57): our copy of every message and tool
 * step, stored in `app.db`'s `session_events` and drawn by the Chat screen from there.
 */

/** How often the agent asks before a tool runs, per session; there is no bypass mode (spec #50). */
export type PermissionMode = "default" | "acceptEdits" | "plan"

/** Why a turn ended: the agent finished, the user stopped it, or it failed. */
export type TurnEnd = "done" | "interrupted" | "error"

export type SessionBlock =
  /** What the user sent. */
  | { readonly kind: "user"; readonly text: string }
  /** What the agent said. */
  | { readonly kind: "text"; readonly text: string }
  /** A tool the agent called, its input as JSON text; `id` pairs it with its result. */
  | { readonly kind: "tool-call"; readonly id: string; readonly name: string; readonly input: string }
  /** What the tool gave back to the agent. */
  | { readonly kind: "tool-result"; readonly id: string; readonly output: string; readonly isError: boolean }
  /** The turn ended; `message` says why when it failed. */
  | { readonly kind: "turn-end"; readonly reason: TurnEnd; readonly message?: string }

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
    case "user":
    case "text":
      return block.text
    case "tool-call":
      return block.name
    case "tool-result":
      return ""
    case "turn-end":
      return block.message ?? ""
  }
}
