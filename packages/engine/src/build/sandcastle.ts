/**
 * The real `Sandbox` (spec #19, #31) over `@ai-hero/sandcastle`, in docker or podman. The engine
 * makes the worktree; each agent turn and each command is one sandcastle `run` in `head` mode on
 * that worktree, so sandcastle bind-mounts it (and the `.git` it points into) instead of cutting
 * a worktree of its own. A command runs through a one-line "shell" agent provider: sandcastle's
 * public API has no `exec` for a worktree it didn't make.
 *
 * The container's environment is the host's git identity and the Claude credential, nothing
 * else: the GitHub token never reaches `open`.
 */
import { access, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type AgentProvider, type AgentStreamEvent, claudeCode, type RunOptions, type RunResult, run } from "@ai-hero/sandcastle"
import { docker } from "@ai-hero/sandcastle/sandboxes/docker"
import { podman } from "@ai-hero/sandcastle/sandboxes/podman"
import type { Sandbox } from "./sandbox.js"

/** Sandcastle's `run`, a port so tests can check the options the engine hands it. */
export type SandcastleRun = (options: RunOptions) => Promise<RunResult>

export interface SandcastleSandboxOptions {
  readonly runtime: "docker" | "podman"
  /** Defaults to sandcastle's own `run`. */
  readonly run?: SandcastleRun
  /**
   * How long an agent or command may print nothing before sandcastle kills it. A test suite run
   * inside one can be quiet for minutes; sandcastle's default is 10 minutes.
   */
  readonly idleTimeoutSeconds?: number
}

/** API keys start `sk-ant-api`; anything else is taken as an OAuth token from `claude setup-token`. */
const claudeEnv = (credential: string): Record<string, string> =>
  credential.startsWith("sk-ant-api") ? { ANTHROPIC_API_KEY: credential } : { CLAUDE_CODE_OAUTH_TOKEN: credential }

const EXIT = "__specwright_exit__"

/**
 * Sandcastle copies host env vars (GH_TOKEN, say) into the container for each key listed in a
 * `.sandcastle/.env` in the repo. The GitHub token must never enter a sandbox (ADR 0003), so a
 * worktree with that file is refused.
 */
async function refuseSandcastleEnv(worktree: string): Promise<void> {
  const file = join(worktree, ".sandcastle", ".env")
  const found = await access(file).then(
    () => true,
    () => false
  )
  if (found) throw new Error(`Refusing to run: ${file} would copy host environment variables into the sandbox. Remove it.`)
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

/** An "agent" that runs one shell command, stderr into stdout, and prints its exit code on a last line. */
const shell = (command: string): AgentProvider => ({
  name: "shell",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({ command: `sh -c ${quote(command)} 2>&1; echo "${EXIT}$?"` }),
  parseStreamLine: () => []
})

/** What a person reads from an agent's stream: its text and a line per tool call; raw JSON stays out. */
const readable = (event: AgentStreamEvent): string | undefined => {
  if (event.type === "text") return event.message
  if (event.type === "toolCall") return `→ ${event.name} ${event.formattedArgs}\n`
  return undefined
}

export function sandcastleSandbox(options: SandcastleSandboxOptions): Sandbox {
  const runSandcastle = options.run ?? run
  const idleTimeoutSeconds = options.idleTimeoutSeconds ?? 30 * 60
  return {
    async open({ worktree, image, env, claude }) {
      const provider = (options.runtime === "podman" ? podman : docker)({ imageName: image, env: { ...env, ...claudeEnv(claude) } })
      // Sandcastle insists on a log file; the engine keeps its own logs, so these are scratch.
      const logs = await mkdtemp(join(tmpdir(), "specwright-sandcastle-"))
      let turn = 0
      const base = (name: string, onEvent: (event: AgentStreamEvent) => void, signal: AbortSignal | undefined) =>
        ({
          ...(signal ? { signal } : {}),
          cwd: worktree,
          sandbox: provider,
          branchStrategy: { type: "head" },
          idleTimeoutSeconds,
          name,
          logging: { type: "file", path: join(logs, `${++turn}-${name}.log`), onAgentStreamEvent: onEvent }
        }) as const
      return {
        async agent({ role, agent, prompt, signals, onOutput, resume, signal }) {
          if (agent.agent !== "claude-code")
            throw new Error(`The sandbox runs claude-code agents only, not ${agent.agent} (agents.${role}).`)
          await refuseSandcastleEnv(worktree)
          const result = await runSandcastle({
            ...base(
              role,
              (event) => {
                const chunk = readable(event)
                if (chunk) onOutput(chunk)
              },
              signal
            ),
            agent: claudeCode(agent.model),
            prompt,
            completionSignal: [...signals],
            ...(resume === undefined ? {} : { resumeSession: resume })
          })
          // claude-code captures its session to the host by default; the last iteration's is the one to resume.
          const session = result.iterations.at(-1)?.sessionId
          return { output: result.stdout, signal: result.completionSignal, ...(session ? { session } : {}) }
        },
        async exec(command, onOutput, signal) {
          let stdout = ""
          let exitCode: number | undefined
          const onEvent = (event: AgentStreamEvent) => {
            if (event.type !== "raw") return
            // The marker follows the last output directly when that has no trailing newline.
            const at = event.line.lastIndexOf(EXIT)
            const text = at < 0 ? event.line : event.line.slice(0, at)
            if (at >= 0) exitCode = Number(event.line.slice(at + EXIT.length))
            if (at >= 0 && text === "") return
            stdout += `${text}\n`
            onOutput?.(`${text}\n`)
          }
          try {
            await refuseSandcastleEnv(worktree)
            await runSandcastle({ ...base("exec", onEvent, signal), agent: shell(command), prompt: command })
          } catch (e) {
            // A kill is not a failing command: the caller must see it as the stop it is.
            if (signal?.aborted) throw signal.reason
            return { exitCode: 1, stdout, stderr: e instanceof Error ? e.message : String(e) }
          }
          return { exitCode: exitCode ?? 1, stdout, stderr: "" }
        },
        close: () => rm(logs, { recursive: true, force: true })
      }
    }
  }
}
