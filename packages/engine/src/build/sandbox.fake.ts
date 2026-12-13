/**
 * The fake sandbox for headless engine tests: commands run on the host in the worktree, and each
 * role's agent is a script the test writes. Aborting a call kills its commands and rejects it, as
 * the real sandbox kills its container.
 */
import { spawn } from "node:child_process"
import type { AgentRole } from "../config.js"
import type { SkillMount } from "../library/skill-inclusion.js"
import type { ExecResult, OpenSandbox, Sandbox } from "./sandbox.js"

/** One scripted agent turn: it may run commands in the worktree and stream output; it returns its final words. */
export type FakeAgent = (turn: {
  readonly worktree: string
  readonly prompt: string
  /** The session this turn resumes, `undefined` for a fresh one. */
  readonly resume: string | undefined
  readonly exec: (command: string) => Promise<ExecResult>
  /** Streams agent text. */
  readonly say: (text: string) => void
  /** Streams a tool call, then (with `result`) what the tool gave back. */
  readonly tool: (name: string, input: string) => void
  readonly result: (output: string) => void
  /** Aborted when the engine kills the agent. */
  readonly signal: AbortSignal
}) => Promise<string>

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })

function run(command: string, options: OpenSandbox, onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const child = spawn("sh", ["-c", command], { cwd: options.worktree, env: { ...process.env, ...options.env } })
    const kill = () => {
      child.kill("SIGKILL")
      reject(signal?.reason)
    }
    signal?.addEventListener("abort", kill, { once: true })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString()
      onOutput?.(c.toString())
    })
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString()
      onOutput?.(c.toString())
    })
    child.on("error", reject)
    child.on("close", (code) => {
      signal?.removeEventListener("abort", kill)
      resolve({ exitCode: code ?? 1, stdout, stderr })
    })
  })
}

/** One agent call the fake sandbox received. */
export interface FakeAgentCall {
  readonly role: AgentRole
  readonly prompt: string
  readonly resume: string | undefined
  /** The user's skills the call was given (#78). */
  readonly skills: readonly SkillMount[]
}

export interface FakeSandbox extends Sandbox {
  /** Every sandbox opened, in order. */
  readonly opened: OpenSandbox[]
  /** Every agent call, in order. */
  readonly calls: FakeAgentCall[]
}

export function fakeSandbox(agents: Partial<Record<AgentRole, FakeAgent>>): FakeSandbox {
  const opened: OpenSandbox[] = []
  const calls: FakeAgentCall[] = []
  let sessions = 0
  return {
    opened,
    calls,
    async open(options) {
      opened.push(options)
      return {
        exec: (command, onOutput, signal) => run(command, options, onOutput, signal),
        async agent({ role, prompt, signals, onOutput, resume, signal, skills = [] }) {
          const script = agents[role]
          if (!script) throw new Error(`The fake sandbox has no ${role} agent.`)
          calls.push({ role, prompt, resume, skills })
          const kill = signal ?? new AbortController().signal
          const session = resume ?? `fake-session-${++sessions}`
          const turn = script({
            worktree: options.worktree,
            prompt,
            resume,
            exec: (c) => run(c, options, undefined, kill),
            say: (text) => onOutput({ kind: "text", text }),
            tool: (name, input) => onOutput({ kind: "tool-call", name, input }),
            result: (output) => onOutput({ kind: "tool-result", output }),
            signal: kill
          })
          const output = await Promise.race([turn, aborted(kill)])
          return { output, signal: signals.find((s) => output.includes(s)), session }
        },
        close: async () => {}
      }
    }
  }
}
