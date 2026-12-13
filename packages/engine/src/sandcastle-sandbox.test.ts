import { spawn } from "node:child_process"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RunOptions, RunResult } from "@ai-hero/sandcastle"
import { docker } from "@ai-hero/sandcastle/sandboxes/docker"
import { describe, expect, test } from "vitest"
import type { AgentOutput } from "./build/sandbox.js"
import { type ProviderOptions, type SandcastleRun, sandcastleSandbox } from "./index.js"

const IDENTITY = {
  GIT_AUTHOR_NAME: "Ada",
  GIT_COMMITTER_NAME: "Ada",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_COMMITTER_EMAIL: "ada@example.com"
}
const IMPLEMENTER = { agent: "claude-code", model: "claude-opus-5-5" }
const result = (stdout: string, completionSignal?: string): RunResult => ({
  iterations: [],
  stdout,
  commits: [],
  branch: "issue-2",
  completionSignal
})

/** The container's environment as sandcastle would build it: the sandbox provider's, then the agent provider's. */
const containerEnv = (o: RunOptions): Record<string, string> => ({ ...o.sandbox.env, ...o.agent.env })

/** A stand-in for sandcastle's `run`: records the options, then answers with `answer`. */
function recording(answer: (o: RunOptions) => Promise<RunResult> = async () => result("")) {
  const calls: RunOptions[] = []
  const run: SandcastleRun = (o) => {
    calls.push(o)
    return answer(o)
  }
  return { calls, run }
}

describe("the sandcastle sandbox", () => {
  test("an agent resumes a session by id and returns its own; a stop reaches sandcastle as the abort signal", async () => {
    const { calls, run } = recording(async () => ({
      ...result("Done. <promise>COMPLETE</promise>", "<promise>COMPLETE</promise>"),
      iterations: [{ sessionId: "s-1" }]
    }))
    const session = await sandcastleSandbox({ runtime: "docker", run }).open({
      worktree: "/repo/.specwright/worktrees/issue-2",
      image: "specwright-rivet:bb57c7da220a",
      env: IDENTITY,
      claude: "sk-ant-oat01-token"
    })
    const stop = new AbortController()
    const answer = await session.agent({
      role: "implementer",
      agent: IMPLEMENTER,
      prompt: "Also log the lane.",
      signals: [],
      onOutput: () => {},
      resume: "s-0",
      signal: stop.signal
    })
    expect(answer.session).toBe("s-1")
    expect(calls[0]).toMatchObject({ resumeSession: "s-0", prompt: "Also log the lane." })
    expect(calls[0]?.signal).toBe(stop.signal)
  })

  test("a killed command rejects with the stop, not a failing exit", async () => {
    const stop = new AbortController()
    const { run } = recording(async () => {
      stop.abort(new Error("stopped by user"))
      throw new Error("aborted")
    })
    const session = await sandcastleSandbox({ runtime: "docker", run }).open({
      worktree: "/repo/.specwright/worktrees/issue-2",
      image: "specwright-rivet:bb57c7da220a",
      env: IDENTITY,
      claude: "sk-ant-oat01-token"
    })
    await expect(session.exec("sleep 100", undefined, stop.signal)).rejects.toThrow("stopped by user")
  })

  test("an agent runs Claude Code headless on the worktree, its stream forwarded, its signal returned", async () => {
    const { calls, run } = recording(async (o) => {
      if (o.logging?.type !== "file") throw new Error("expected file logging")
      o.logging.onAgentStreamEvent?.({ type: "text", message: "thinking\n", iteration: 1, timestamp: new Date() })
      o.logging.onAgentStreamEvent?.({ type: "toolCall", name: "Bash", formattedArgs: "pnpm test", iteration: 1, timestamp: new Date() })
      o.logging.onAgentStreamEvent?.({ type: "raw", line: '{"type":"assistant"}', iteration: 1, timestamp: new Date() })
      // Claude Code's stream-json gives a tool's result back as a user message's tool_result block.
      const toolResult = (content: unknown) =>
        JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content }] } })
      o.logging.onAgentStreamEvent?.({ type: "raw", line: toolResult("12 passed\n"), iteration: 1, timestamp: new Date() })
      o.logging.onAgentStreamEvent?.({
        type: "raw",
        line: toolResult([{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }]),
        iteration: 1,
        timestamp: new Date()
      })
      o.logging.onAgentStreamEvent?.({ type: "raw", line: "not json", iteration: 1, timestamp: new Date() })
      return result("Done. <promise>COMPLETE</promise>", "<promise>COMPLETE</promise>")
    })
    const session = await sandcastleSandbox({ runtime: "docker", run }).open({
      worktree: "/repo/.specwright/worktrees/issue-2",
      image: "specwright-rivet:bb57c7da220a",
      env: IDENTITY,
      claude: "sk-ant-oat01-token"
    })
    const chunks: AgentOutput[] = []
    const answer = await session.agent({
      role: "implementer",
      agent: IMPLEMENTER,
      prompt: "Build #2.",
      signals: ["<promise>COMPLETE</promise>", "<promise>BLOCKED</promise>"],
      onOutput: (c) => chunks.push(c)
    })
    await session.close()

    expect(answer).toEqual({ output: "Done. <promise>COMPLETE</promise>", signal: "<promise>COMPLETE</promise>" })
    expect(chunks).toEqual([
      { kind: "text", text: "thinking\n" },
      { kind: "tool-call", name: "Bash", input: "pnpm test" },
      { kind: "tool-result", output: "12 passed\n" },
      { kind: "tool-result", output: "ab" }
    ])
    const [o] = calls
    expect(o).toMatchObject({
      cwd: "/repo/.specwright/worktrees/issue-2",
      branchStrategy: { type: "head" },
      prompt: "Build #2.",
      completionSignal: ["<promise>COMPLETE</promise>", "<promise>BLOCKED</promise>"]
    })
    expect(o?.sandbox.name).toBe("docker")
    expect(o?.agent.name).toBe("claude-code")
    expect(o?.agent.buildPrintCommand({ prompt: "x", dangerouslySkipPermissions: true }).command).toMatch(/--model '?claude-opus-5-5'?/)
  })

  test("podman when the project says so", async () => {
    const { calls, run } = recording()
    const session = await sandcastleSandbox({ runtime: "podman", run }).open({ worktree: "/w", image: "i:1", env: IDENTITY, claude: "k" })
    await session.agent({ role: "fixer", agent: IMPLEMENTER, prompt: "p", signals: [], onOutput: () => {} })
    expect(calls[0]?.sandbox.name).toBe("podman")
  })

  test("an agent given the user's skills runs in a container with each mounted read-only under its home; one without, with none (#78)", async () => {
    const { calls, run } = recording()
    const made = new Map<unknown, ProviderOptions>()
    const provider = (_runtime: "docker" | "podman", o: ProviderOptions) => {
      const p = docker(o)
      made.set(p, o)
      return p
    }
    const session = await sandcastleSandbox({ runtime: "docker", run, provider }).open({
      worktree: "/w",
      image: "i:1",
      env: IDENTITY,
      claude: "k"
    })
    const tdd = await mkdtemp(join(tmpdir(), "specwright-skill-tdd-"))
    const skills = [{ host: tdd, path: ".claude/skills/tdd" }]
    await session.agent({ role: "implementer", agent: IMPLEMENTER, prompt: "p", signals: [], onOutput: () => {}, skills })
    await session.agent({ role: "reviewer", agent: IMPLEMENTER, prompt: "p", signals: [], onOutput: () => {} })

    const mountsOf = (i: number) => made.get(calls[i]?.sandbox)?.mounts
    expect(mountsOf(0)).toEqual([{ hostPath: tdd, sandboxPath: "~/.claude/skills/tdd", readonly: true }])
    expect(mountsOf(1)).toEqual([])
  })

  test("an OAuth token goes in as CLAUDE_CODE_OAUTH_TOKEN, an API key as ANTHROPIC_API_KEY, with the git identity", async () => {
    const envFor = async (claude: string) => {
      const { calls, run } = recording()
      const session = await sandcastleSandbox({ runtime: "docker", run }).open({ worktree: "/w", image: "i:1", env: IDENTITY, claude })
      await session.agent({ role: "implementer", agent: IMPLEMENTER, prompt: "p", signals: [], onOutput: () => {} })
      return containerEnv(calls[0] as RunOptions)
    }
    expect(await envFor("sk-ant-oat01-token")).toEqual({ ...IDENTITY, CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-token" })
    expect(await envFor("sk-ant-api03-key")).toEqual({ ...IDENTITY, ANTHROPIC_API_KEY: "sk-ant-api03-key" })
  })

  test("exec runs the command in the sandbox and returns its exit code, streaming its lines", async () => {
    // A sandcastle that runs the provider's print command with sh on the host, raw line by raw line.
    const { run } = recording(
      (o) =>
        new Promise((resolve) => {
          const { command } = o.agent.buildPrintCommand({ prompt: o.prompt ?? "", dangerouslySkipPermissions: true })
          const child = spawn("sh", ["-c", command], { cwd: o.cwd })
          let out = ""
          child.stdout.on("data", (c: Buffer) => {
            out += c.toString()
          })
          child.on("close", () => {
            for (const line of out.split("\n").filter(Boolean)) {
              if (o.logging?.type === "file") o.logging.onAgentStreamEvent?.({ type: "raw", line, iteration: 1, timestamp: new Date() })
            }
            resolve(result(""))
          })
        })
    )
    const worktree = await mkdtemp(join(tmpdir(), "specwright-sandcastle-"))
    const session = await sandcastleSandbox({ runtime: "docker", run }).open({ worktree, image: "i:1", env: IDENTITY, claude: "k" })
    const chunks: string[] = []
    const red = await session.exec("echo one; echo two >&2; exit 3", (c) => chunks.push(c))
    expect(red).toEqual({ exitCode: 3, stdout: "one\ntwo\n", stderr: "" })
    expect(chunks.join("")).toBe("one\ntwo\n")
    expect(await session.exec("test -d .")).toEqual({ exitCode: 0, stdout: "", stderr: "" })
    // The last output has no newline: the marker lands on its line, and a green command stays green.
    expect(await session.exec("printf ok")).toEqual({ exitCode: 0, stdout: "ok\n", stderr: "" })
  })

  test("refuses to run when the worktree has a .sandcastle/.env that would copy host variables in", async () => {
    const { calls, run } = recording()
    const worktree = await mkdtemp(join(tmpdir(), "specwright-sandcastle-"))
    await mkdir(join(worktree, ".sandcastle"))
    await writeFile(join(worktree, ".sandcastle", ".env"), "GH_TOKEN=\n")
    const session = await sandcastleSandbox({ runtime: "docker", run }).open({ worktree, image: "i:1", env: IDENTITY, claude: "k" })
    await expect(session.agent({ role: "implementer", agent: IMPLEMENTER, prompt: "p", signals: [], onOutput: () => {} })).rejects.toThrow(
      /\.sandcastle\/\.env/
    )
    expect((await session.exec("true")).exitCode).toBe(1)
    expect(calls).toEqual([])
  })
})
