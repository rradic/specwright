/**
 * The fake sandbox for headless engine tests (spec #19): commands run on the host in the worktree,
 * and each role's agent is a script the test writes.
 */
import { spawn } from "node:child_process"
import type { AgentRole } from "../config.js"
import type { ExecResult, OpenSandbox, Sandbox } from "./sandbox.js"

/** One scripted agent turn: it may run commands in the worktree and stream output; it returns its final words. */
export type FakeAgent = (turn: {
  readonly worktree: string
  readonly prompt: string
  readonly exec: (command: string) => Promise<ExecResult>
  readonly say: (chunk: string) => void
}) => Promise<string>

function run(command: string, options: OpenSandbox, onOutput?: (chunk: string) => void): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("sh", ["-c", command], { cwd: options.worktree, env: { ...process.env, ...options.env } })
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
    child.on("close", (code) => resolve({ exitCode: code ?? 1, stdout, stderr }))
  })
}

export interface FakeSandbox extends Sandbox {
  /** Every sandbox opened, in order. */
  readonly opened: OpenSandbox[]
}

export function fakeSandbox(agents: Partial<Record<AgentRole, FakeAgent>>): FakeSandbox {
  const opened: OpenSandbox[] = []
  return {
    opened,
    async open(options) {
      opened.push(options)
      return {
        exec: (command, onOutput) => run(command, options, onOutput),
        async agent({ role, prompt, signals, onOutput }) {
          const script = agents[role]
          if (!script) throw new Error(`The fake sandbox has no ${role} agent.`)
          const output = await script({ worktree: options.worktree, prompt, exec: (c) => run(c, options), say: onOutput })
          return { output, signal: signals.find((s) => output.includes(s)) }
        },
        close: async () => {}
      }
    }
  }
}
