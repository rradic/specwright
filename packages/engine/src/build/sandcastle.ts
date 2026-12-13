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
import {
  type AgentProvider,
  type AgentStreamEvent,
  claudeCode,
  type MountConfig,
  type RunOptions,
  type RunResult,
  run,
  type SandboxProvider
} from "@ai-hero/sandcastle"
import { docker } from "@ai-hero/sandcastle/sandboxes/docker"
import { podman } from "@ai-hero/sandcastle/sandboxes/podman"
import { claudeCredentialLabel } from "../app-state/credential-label.js"
import type { SkillMount } from "../library/skill-inclusion.js"
import type { AgentOutput, Sandbox } from "./sandbox.js"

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
  /** Makes the container provider: sandcastle's `docker` or `podman` by default; a port so tests can check its mounts. */
  readonly provider?: (runtime: "docker" | "podman", options: ProviderOptions) => SandboxProvider
}

/** What the engine gives a container provider: its image, its environment, and the skills mounted read-only (#78). */
export interface ProviderOptions {
  readonly imageName: string
  readonly env: Record<string, string>
  readonly mounts: readonly MountConfig[]
}

const defaultProvider = (runtime: "docker" | "podman", options: ProviderOptions): SandboxProvider =>
  (runtime === "podman" ? podman : docker)(options)

const claudeEnv = (credential: string): Record<string, string> =>
  claudeCredentialLabel(credential) === "apiKey" ? { ANTHROPIC_API_KEY: credential } : { CLAUDE_CODE_OAUTH_TOKEN: credential }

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

/**
 * An agent's stream as blocks: sandcastle's text and tool calls as they are, and each tool's result
 * read from the raw stream-json line that carries it (a user message's `tool_result` blocks).
 */
const blocks = (event: AgentStreamEvent): AgentOutput[] => {
  if (event.type === "text") return [{ kind: "text", text: event.message }]
  if (event.type === "toolCall") return [{ kind: "tool-call", name: event.name, input: event.formattedArgs }]
  return toolResults(event.line)
}

const toolResults = (line: string): AgentOutput[] => {
  if (!line.startsWith("{")) return []
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return []
  }
  const message = json as { type?: unknown; message?: { content?: unknown } }
  if (message.type !== "user" || !Array.isArray(message.message?.content)) return []
  return message.message.content.flatMap((part: { type?: unknown; content?: unknown }) =>
    part?.type === "tool_result" ? [{ kind: "tool-result" as const, output: resultText(part.content) }] : []
  )
}

/** A `tool_result`'s content: a string, or content blocks whose text parts are kept. */
const resultText = (content: unknown): string => {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.map((c: { type?: unknown; text?: unknown }) => (c?.type === "text" && typeof c.text === "string" ? c.text : "")).join("")
}

export function sandcastleSandbox(options: SandcastleSandboxOptions): Sandbox {
  const runSandcastle = options.run ?? run
  const idleTimeoutSeconds = options.idleTimeoutSeconds ?? 30 * 60
  return {
    async open({ worktree, image, env, claude }) {
      const makeProvider = options.provider ?? defaultProvider
      const providerEnv = { ...env, ...claudeEnv(claude) }
      const provider = makeProvider(options.runtime, { imageName: image, env: providerEnv, mounts: [] })
      /**
       * An agent's container with the user's skills it is given (#78) bind-mounted read-only under
       * its home (`~` is the container's): each turn is its own container, so a role gets only its own.
       */
      const providerFor = (skills: readonly SkillMount[]) =>
        skills.length === 0
          ? provider
          : makeProvider(options.runtime, {
              imageName: image,
              env: providerEnv,
              mounts: skills.map((s) => ({ hostPath: s.host, sandboxPath: `~/${s.path}`, readonly: true }))
            })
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
        async agent({ role, agent, prompt, signals, onOutput, resume, signal, skills = [] }) {
          if (agent.agent !== "claude-code")
            throw new Error(`The sandbox runs claude-code agents only, not ${agent.agent} (agents.${role}).`)
          await refuseSandcastleEnv(worktree)
          const result = await runSandcastle({
            ...base(
              role,
              (event) => {
                for (const block of blocks(event)) onOutput(block)
              },
              signal
            ),
            sandbox: providerFor(skills),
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
