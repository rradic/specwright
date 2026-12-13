import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CanUseTool, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { describe, expect, it } from "vitest"
import type { AgentEvent } from "./agent.js"
import { type QueryFn, sdkChatAgent, sdkTool } from "./sdk-agent.js"

// Messages shaped as the SDK's `sdk.d.ts` types them, with only the fields the chat reads.
const sdk = (message: Record<string, unknown>) => ({ uuid: "u", session_id: "sdk-1", ...message }) as unknown as SDKMessage

/** A `query` stand-in: it answers each pushed prompt with `answer(text)`, and an interrupt with an error result. */
function fakeQuery(answer: (text: string) => SDKMessage[]) {
  const calls: { options: unknown }[] = []
  const run: QueryFn = ({ prompt, options }) => {
    calls.push({ options })
    const out: SDKMessage[] = []
    let wake: (() => void) | undefined
    const deliver = (messages: SDKMessage[]) => {
      out.push(...messages)
      wake?.()
    }
    void (async () => {
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) deliver(answer(String(m.message.content)))
    })()
    return {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const next = out.shift()
          if (next) yield next
          else await new Promise<void>((r) => (wake = r))
        }
      },
      interrupt: async () => deliver([sdk({ type: "result", subtype: "error_during_execution", is_error: true, errors: [] })]),
      setPermissionMode: async () => undefined,
      setModel: async () => undefined,
      close: () => undefined
    }
  }
  return { run, calls }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

describe("sdkChatAgent (#57)", () => {
  it("turns a turn's SDK messages into the session id, blocks and the turn's end, with the session's options", async () => {
    const { run, calls } = fakeQuery(() => [
      sdk({ type: "system", subtype: "init" }),
      sdk({
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          content: [
            { type: "text", text: "Reading it." },
            { type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } }
          ]
        }
      }),
      sdk({ type: "assistant", parent_tool_use_id: "t9", message: { content: [{ type: "text", text: "a subagent" }] } }),
      sdk({
        type: "user",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "const a = 1" }] }] }
      }),
      sdk({ type: "result", subtype: "success", is_error: false, result: "ok" })
    ])
    const events: AgentEvent[] = []
    const connection = sdkChatAgent(run).open(
      { cwd: "/repos/app", permissionMode: "plan", resume: "sdk-0", settingSources: ["project", "user"] },
      (e) => events.push(e)
    )

    connection.send("Read a.ts")
    await settle()

    expect(calls[0]?.options).toEqual({ cwd: "/repos/app", permissionMode: "plan", resume: "sdk-0", settingSources: ["project", "user"] })
    expect(events).toEqual([
      { kind: "session", id: "sdk-1" },
      { kind: "block", block: { kind: "text", text: "Reading it." } },
      { kind: "block", block: { kind: "tool-call", id: "t1", name: "Read", input: '{"file_path":"a.ts"}' } },
      { kind: "block", block: { kind: "tool-result", id: "t1", output: "const a = 1", isError: false } },
      { kind: "turn-end", reason: "done" }
    ])
    connection.close()
  })

  it("appends the chat's system prompt to Claude Code's own (#77)", async () => {
    const { run, calls } = fakeQuery(() => [sdk({ type: "result", subtype: "success", is_error: false, result: "ok" })])
    const connection = sdkChatAgent(run).open(
      { cwd: "/r", permissionMode: "default", settingSources: ["project"], appendSystemPrompt: "Buttons say what they do." },
      () => {}
    )

    connection.send("Hi")
    await settle()

    expect(calls[0]?.options).toMatchObject({
      systemPrompt: { type: "preset", preset: "claude_code", append: "Buttons say what they do." }
    })
  })

  it("gives the SDK the session's skill allowlist as its skills option, and none when the session has none (#78)", async () => {
    const { run, calls } = fakeQuery(() => [sdk({ type: "result", subtype: "success", is_error: false, result: "ok" })])
    const agent = sdkChatAgent(run)
    const listed = agent.open({ cwd: "/r", permissionMode: "default", settingSources: ["project"], skills: ["grill-with-docs"] }, () => {})
    const unlisted = agent.open({ cwd: "/r", permissionMode: "default", settingSources: ["project"] }, () => {})

    listed.send("Hi")
    unlisted.send("Hi")
    await settle()

    expect(calls[0]?.options).toMatchObject({ skills: ["grill-with-docs"] })
    expect(calls[1]?.options).not.toHaveProperty("skills")
  })

  it("ends an interrupted turn as interrupted, and a failed one as an error with the SDK's reasons", async () => {
    const { run } = fakeQuery((text) =>
      text === "fail" ? [sdk({ type: "result", subtype: "error_max_turns", is_error: true, errors: ["Reached the turn limit"] })] : []
    )
    const events: AgentEvent[] = []
    const connection = sdkChatAgent(run).open({ cwd: "/r", permissionMode: "default", settingSources: ["user"] }, (e) => events.push(e))

    connection.send("long task")
    await connection.interrupt()
    await settle()
    connection.send("fail")
    await settle()

    expect(events.filter((e) => e.kind === "turn-end")).toEqual([
      { kind: "turn-end", reason: "interrupted" },
      { kind: "turn-end", reason: "error", message: "Reached the turn limit" }
    ])
    connection.close()
  })
})

describe("sdkChatAgent's tool hooks (#61)", () => {
  it("calls the chat around file tools through the SDK's PreToolUse and PostToolUse hooks", async () => {
    const { run, calls } = fakeQuery(() => [])
    const seen: string[] = []
    sdkChatAgent(run).open(
      {
        cwd: "/repos/app",
        permissionMode: "default",
        settingSources: ["project"],
        tools: {
          before: async (call) => void seen.push(`before ${call.id} ${call.name} ${JSON.stringify(call.input)}`),
          after: async (call) => void seen.push(`after ${call.id} ${call.name}`)
        }
      },
      () => undefined
    )
    type Hooks = Record<string, { matcher?: string; hooks: ((input: unknown, id: string | undefined, o: unknown) => Promise<unknown>)[] }[]>
    const hooks = (calls[0] as { options: { hooks: Hooks } }).options.hooks
    const signal = { signal: new AbortController().signal }
    const pre = hooks.PreToolUse?.[0]
    const post = hooks.PostToolUse?.[0]
    expect(pre?.matcher).toBe("Write|Edit|MultiEdit")
    expect(post?.matcher).toBe("Write|Edit|MultiEdit")

    const input = { tool_name: "Edit", tool_input: { file_path: "a.ts" }, tool_use_id: "t1" }
    expect(await pre?.hooks[0]?.({ hook_event_name: "PreToolUse", ...input }, "t1", signal)).toEqual({ continue: true })
    expect(await post?.hooks[0]?.({ hook_event_name: "PostToolUse", ...input, tool_response: {} }, "t1", signal)).toEqual({
      continue: true
    })

    expect(seen).toEqual(['before t1 Edit {"file_path":"a.ts"}', "after t1 Edit"])
  })
})

describe("sdkChatAgent's approvals and mode (#58)", () => {
  it("answers the SDK's canUseTool with the chat's answer, and sets the mode on the live query", async () => {
    const { run, calls } = fakeQuery(() => [])
    const asked: string[] = []
    const modes: unknown[] = []
    const wrapped: QueryFn = (params) => {
      const q = run(params)
      return Object.assign(q, { setPermissionMode: async (mode: unknown) => void modes.push(mode) })
    }
    const connection = sdkChatAgent(wrapped).open(
      {
        cwd: "/repos/app",
        permissionMode: "default",
        settingSources: ["project"],
        approve: async (call) => {
          asked.push(`${call.id} ${call.name} ${JSON.stringify(call.input)}`)
          return call.name === "Bash" ? "deny" : "allow"
        }
      },
      () => undefined
    )
    const canUseTool = (calls[0] as { options: { canUseTool: CanUseTool } }).options.canUseTool
    const signal = new AbortController().signal

    expect(await canUseTool("Edit", { file_path: "a.ts" }, { signal, toolUseID: "t1", requestId: "r1" })).toEqual({ behavior: "allow" })
    expect(await canUseTool("Bash", { command: "rm -rf /" }, { signal, toolUseID: "t2", requestId: "r2" })).toEqual({
      behavior: "deny",
      message: "The user denied this tool use."
    })
    expect(asked).toEqual(['t1 Edit {"file_path":"a.ts"}', 't2 Bash {"command":"rm -rf /"}'])

    await connection.setMode("plan")
    expect(modes).toEqual(["plan"])
    connection.close()
  })
})

describe("sdkChatAgent's in-process tools (#62)", () => {
  it("serves the chat's tools on the specwright MCP server, allowed without asking", async () => {
    const { run, calls } = fakeQuery(() => [])
    const tools = [
      { name: "list_specs", description: "List specs.", input: {}, run: async () => ({ text: "#1 Spec: Login", isError: false }) }
    ]
    sdkChatAgent(run).open({ cwd: "/repos/app", permissionMode: "default", settingSources: ["project"], inProcessTools: tools }, () => {})
    const options = calls[0]?.options as { mcpServers: Record<string, { type: string; name: string }>; allowedTools: string[] }
    expect(options.allowedTools).toEqual(["mcp__specwright__list_specs"])
    expect(options.mcpServers.specwright).toMatchObject({ type: "sdk", name: "specwright" })
  })

  it("answers a tool call with the chat tool's text as an MCP result", async () => {
    const definition = sdkTool({
      name: "propose_tickets",
      description: "Propose.",
      input: {},
      run: async () => ({ text: "Tickets 1 → 2 → 1 are in a blocker cycle", isError: true })
    })
    expect(await definition.handler({}, undefined)).toEqual({
      content: [{ type: "text", text: "Tickets 1 → 2 → 1 are in a blocker cycle" }],
      isError: true
    })
  })
})

describe("moving a transcript (#63)", () => {
  it("copies the session's transcript and its folder to where Claude Code looks for them from the new cwd", async () => {
    const config = await mkdtemp(join(tmpdir(), "specwright-claude-"))
    try {
      // Claude Code keeps a cwd's transcripts in `projects/<the cwd, each character not a letter or digit as "-">`.
      const from = join(config, "projects", "-home-me--specwright-scratch-s-1")
      await mkdir(join(from, "sdk-1", "subagents"), { recursive: true })
      await writeFile(join(from, "sdk-1.jsonl"), '{"type":"user"}\n')
      await writeFile(join(from, "sdk-1", "subagents", "agent-a.jsonl"), "{}\n")

      await sdkChatAgent(fakeQuery(() => []).run, config).moveTranscript("sdk-1", "/home/me/.specwright/scratch/s-1", "/repos/my_app")

      const to = join(config, "projects", "-repos-my-app")
      expect(await readFile(join(to, "sdk-1.jsonl"), "utf8")).toBe('{"type":"user"}\n')
      expect(await readFile(join(to, "sdk-1", "subagents", "agent-a.jsonl"), "utf8")).toBe("{}\n")
      await expect(
        sdkChatAgent(fakeQuery(() => []).run, config).moveTranscript("sdk-2", "/home/me/.specwright/scratch/s-1", "/repos/my_app")
      ).rejects.toThrow(/sdk-2/)
    } finally {
      await rm(config, { recursive: true, force: true })
    }
  })
})

describe("deleting a transcript (#83)", () => {
  it("deletes the session's transcript and its folder from every cwd Claude Code kept it for, leaving other sessions'", async () => {
    const config = await mkdtemp(join(tmpdir(), "specwright-claude-"))
    try {
      const scratch = join(config, "projects", "-home-me--specwright-scratch-s-1")
      const project = join(config, "projects", "-repos-my-app")
      await mkdir(join(scratch, "sdk-1", "subagents"), { recursive: true })
      await mkdir(project, { recursive: true })
      await writeFile(join(scratch, "sdk-1.jsonl"), "{}\n")
      await writeFile(join(project, "sdk-1.jsonl"), "{}\n")
      await writeFile(join(project, "sdk-2.jsonl"), "{}\n")
      const agent = sdkChatAgent(fakeQuery(() => []).run, config)

      await agent.deleteTranscript("sdk-1")

      expect(existsSync(join(scratch, "sdk-1.jsonl"))).toBe(false)
      expect(existsSync(join(scratch, "sdk-1"))).toBe(false)
      expect(existsSync(join(project, "sdk-1.jsonl"))).toBe(false)
      expect(existsSync(join(project, "sdk-2.jsonl"))).toBe(true)
      await agent.deleteTranscript("sdk-3")
    } finally {
      await rm(config, { recursive: true, force: true })
    }
  })
})
