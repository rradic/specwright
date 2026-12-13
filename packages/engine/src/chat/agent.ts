/**
 * The `ChatAgent` port (spec #50): what the chat needs of an agent, one connection per session.
 * `sdkChatAgent` implements it over the Claude Agent SDK's `query`; tests use `fakeChatAgent`.
 */
import type { ZodRawShape } from "zod"
import type { PermissionMode, SessionBlock, TurnEnd } from "./blocks.js"

/** The blocks only the chat writes: the agent's events never carry them. */
type ChatBlock =
  | "user"
  | "attachment"
  | "turn-end"
  | "artifact"
  | "artifact-decision"
  | "proposal"
  | "proposal-decision"
  | "approval-request"
  | "approval"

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
  /** Added after the agent's own system prompt (#77): the Library's Always items for the session's roles. */
  readonly appendSystemPrompt?: string
  /**
   * The skills the agent may call (#78), the SDK's `skills` allowlist: the Library's skills included
   * for the session's roles. Absent: the agent's own default, every skill it finds.
   */
  readonly skills?: readonly string[]
  /** Called around each tool the agent runs (#61): the chat snapshots a file before its first edit in a turn. */
  readonly tools?: ToolHooks
  /**
   * Asked before a tool the permission mode does not let run by itself (#58, the SDK's
   * `canUseTool`); the tool waits for the answer. `signal` aborts when the agent no longer waits.
   */
  readonly approve?: (call: ToolUse, signal: AbortSignal) => Promise<"allow" | "deny">
  /**
   * Tools the chat gives the agent in-process (#62, the project's tracker tools): they run without
   * an approval card, as they publish nothing.
   */
  readonly inProcessTools?: readonly AgentTool[]
}

/** A tool the agent may call that runs in this process. */
export interface AgentTool {
  readonly name: string
  readonly description: string
  /** Its input, as the zod shape the SDK turns into the tool's JSON Schema. */
  readonly input: ZodRawShape
  run(input: unknown): Promise<{ readonly text: string; readonly isError: boolean }>
}

/** A tool the agent is about to run, or ran: `id` is its tool use id, `input` as the agent gave it. */
export interface ToolUse {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export interface ToolHooks {
  /** Before the tool runs; the tool waits for it. */
  before(call: ToolUse): Promise<void>
  /** After the tool ran without failing. */
  after(call: ToolUse): Promise<void>
}

/** What the agent tells the chat: its session id, a block to show, or that the turn ended. */
export type AgentEvent =
  | { readonly kind: "session"; readonly id: string }
  | {
      readonly kind: "block"
      readonly block: Exclude<SessionBlock, { kind: ChatBlock }>
    }
  | { readonly kind: "turn-end"; readonly reason: TurnEnd; readonly message?: string }

/** A live connection to the agent for one session. */
export interface AgentConnection {
  /** Starts a turn with the user's message. */
  send(text: string): void
  /** Stops the turn; the agent then ends it with `interrupted`. */
  interrupt(): Promise<void>
  /** Changes the permission mode of the live agent (#58), from its next tool on. */
  setMode(mode: PermissionMode): Promise<void>
  /** Changes the model of the live agent (#59), from its next response on. */
  setModel(model: string): Promise<void>
  close(): void
}

export interface ChatAgent {
  open(options: AgentOptions, onEvent: (event: AgentEvent) => void): AgentConnection
  /**
   * Copies the agent's transcript of its session `session`, kept for the folder `from`, to where
   * the agent looks for it from the folder `to` (#63), so a `resume` with cwd `to` goes on from it.
   * Fails when there is no such transcript.
   */
  moveTranscript(session: string, from: string, to: string): Promise<void>
  /** Deletes every transcript the agent keeps of its session `session`, whichever folder it ran in (#83); none is no error. */
  deleteTranscript(session: string): Promise<void>
}
