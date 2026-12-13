/**
 * The `ChatAgent` port (spec #50): what the chat needs of an agent, one connection per session.
 * `sdkChatAgent` implements it over the Claude Agent SDK's `query`; tests use `fakeChatAgent`.
 */
import type { PermissionMode, SessionBlock, TurnEnd } from "./blocks.js"

/** Where the agent reads its skills, commands and rules: the project's `.claude` and the user's `~/.claude`. */
export type SettingSource = "project" | "user"

export interface AgentOptions {
  readonly cwd: string
  /** Absent for the agent's default. */
  readonly model?: string
  readonly permissionMode: PermissionMode
  /** The agent's own session id to go on from. */
  readonly resume?: string
  readonly settingSources: readonly SettingSource[]
}

/** What the agent tells the chat: its session id, a block to show, or that the turn ended. */
export type AgentEvent =
  | { readonly kind: "session"; readonly id: string }
  | { readonly kind: "block"; readonly block: Exclude<SessionBlock, { kind: "user" | "attachment" | "turn-end" }> }
  | { readonly kind: "turn-end"; readonly reason: TurnEnd; readonly message?: string }

/** A live connection to the agent for one session. */
export interface AgentConnection {
  /** Starts a turn with the user's message. */
  send(text: string): void
  /** Stops the turn; the agent then ends it with `interrupted`. */
  interrupt(): Promise<void>
  close(): void
}

export interface ChatAgent {
  open(options: AgentOptions, onEvent: (event: AgentEvent) => void): AgentConnection
}
