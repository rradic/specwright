/**
 * The `Sandbox` port (spec #19): where the engine runs a worker's commands and agents. The engine
 * makes the git worktree on the host; a sandbox opens over it, so the real one (over
 * `@ai-hero/sandcastle`, docker or podman) bind-mounts it and the fake one runs on the host in it.
 */
import type { OutputBody } from "@specwright/core"
import type { AgentConfig, AgentRole } from "../config.js"
import type { SkillMount } from "../library/skill-inclusion.js"

/** One piece of an agent's stream: its text, a tool call, or a tool's result (#51). */
export type AgentOutput = Exclude<OutputBody, { readonly kind: "gate-output" }>

export interface ExecResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export interface OpenSandbox {
  /** The host path of the worktree the sandbox works in. */
  readonly worktree: string
  /** The image tag the sandbox runs (`specwright-<repo-slug>:<hash>`), checked as built before the run started. */
  readonly image: string
  /** Extra environment for every command and agent: the host's git identity. */
  readonly env: Readonly<Record<string, string>>
  /** The Claude credential, the one secret that enters a sandbox. The GitHub token never does. */
  readonly claude: string
}

export interface AgentRequest {
  readonly role: AgentRole
  readonly agent: AgentConfig
  readonly prompt: string
  /** Strings the agent ends on; the first one its output holds is the result's `signal`. */
  readonly signals: readonly string[]
  /** Each piece of the agent's output, as it streams. */
  readonly onOutput: (output: AgentOutput) => void
  /** Continues this earlier session of the agent (its `AgentResult.session`) with `prompt` as the next message. */
  readonly resume?: string
  /**
   * The user's skills this role is given (#78): each host folder (a command's file) made available
   * at its path under the agent's home inside the sandbox, read-only. The agent CLI has no skill
   * allowlist, so a skill not here is simply not provided.
   */
  readonly skills?: readonly SkillMount[]
  /** Kills the agent when aborted: the call rejects with the signal's reason. */
  readonly signal?: AbortSignal
}

export interface AgentResult {
  /** Everything the agent wrote. */
  readonly output: string
  /** The completion signal it ended on, `undefined` when it gave none. */
  readonly signal: string | undefined
  /** The agent's session, for `AgentRequest.resume`; `undefined` when the agent can't resume. */
  readonly session?: string
}

export interface SandboxSession {
  /** Runs `command`; aborting `signal` kills it and rejects with the signal's reason. */
  exec(command: string, onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<ExecResult>
  agent(request: AgentRequest): Promise<AgentResult>
  close(): Promise<void>
}

export interface Sandbox {
  open(options: OpenSandbox): Promise<SandboxSession>
}
