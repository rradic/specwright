/**
 * The `Sandbox` port (spec #19): where the engine runs a worker's commands and agents. The engine
 * makes the git worktree on the host; a sandbox opens over it, so the real one (over
 * `@ai-hero/sandcastle`, docker or podman) bind-mounts it and the fake one runs on the host in it.
 */
import type { AgentConfig, AgentRole } from "../config.js"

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
  /** Each chunk of the agent's output, as it streams. */
  readonly onOutput: (chunk: string) => void
}

export interface AgentResult {
  /** Everything the agent wrote. */
  readonly output: string
  /** The completion signal it ended on, `undefined` when it gave none. */
  readonly signal: string | undefined
}

export interface SandboxSession {
  exec(command: string, onOutput?: (chunk: string) => void): Promise<ExecResult>
  agent(request: AgentRequest): Promise<AgentResult>
  close(): Promise<void>
}

export interface Sandbox {
  open(options: OpenSandbox): Promise<SandboxSession>
}
