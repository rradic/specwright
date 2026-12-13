/**
 * The `ChatAgent` over the Claude Agent SDK's `query` (spec #50). One `query` per session, in
 * streaming input mode, so that `interrupt` is available and the session's turns share one agent
 * process: each message is pushed to the prompt stream and the turn ends at the SDK's `result`.
 * It uses the host's Claude Code login (brief §8): no credential is passed.
 *
 * What this relies on in `@anthropic-ai/claude-agent-sdk` (its `sdk.d.ts`): `query({ prompt:
 * AsyncIterable<SDKUserMessage>, options })` returning a `Query` that is an async generator of
 * `SDKMessage` with `interrupt()` and `close()`; the options `cwd`, `model`, `permissionMode`,
 * `resume` and `settingSources`; `session_id` on its messages; `assistant` messages whose
 * `message.content` holds `text` and `tool_use` blocks; `user` messages whose content holds
 * `tool_result` blocks; and one `result` message per turn (`subtype` `success` or an `error_…`
 * with `errors`). For file artifacts (#61): `hooks` with `PreToolUse` and `PostToolUse` matchers
 * (a `matcher` of tool names joined by `|`), whose callbacks get `tool_name`, `tool_input` and
 * `tool_use_id`, are awaited before the tool runs (Pre) or after it succeeded (Post), and answer
 * `{ continue: true }` to go on. For approvals (#58): `canUseTool(toolName, input, { signal,
 * toolUseID })` answered with a `PermissionResult`, `{ behavior: "allow" }` (no `updatedInput`
 * runs the input as asked) or `{ behavior: "deny", message }`; and `Query.setPermissionMode(mode)`.
 * For the model (#59): `Query.setModel(model)`, which the SDK documents as "Change the model used
 * for subsequent responses", available in streaming input mode.
 * For the tracker tools (#62): `createSdkMcpServer({ name, tools })` with `tool(name, description,
 * zodShape, handler)`, whose handler answers an MCP `CallToolResult` (`content` of `text` parts,
 * `isError`), passed in the top-level `mcpServers`; and `allowedTools`, which lets tools run without
 * `canUseTool`.
 * For knowledge (#77): `systemPrompt: { type: "preset", preset: "claude_code", append }`, which keeps
 * Claude Code's own prompt and adds `append` after it; recorded on the session's first request.
 * For skills (#78): `skills?: string[] | 'all'`, an allowlist of skill names (a SKILL.md's `name` or
 * folder, `plugin:skill` for a plugin's); unlisted skills are hidden from the model and refused by
 * the Skill tool, their files untouched.
 */

import { cp, mkdir, readdir, rm, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  type CanUseTool,
  createSdkMcpServer,
  type HookCallbackMatcher,
  type Options,
  query,
  type SDKMessage,
  type SDKUserMessage,
  type SdkMcpToolDefinition,
  tool
} from "@anthropic-ai/claude-agent-sdk"
import type { AgentEvent, AgentOptions, AgentTool, ChatAgent, ToolHooks } from "./agent.js"
import type { PermissionMode } from "./blocks.js"
import { FILE_TOOLS } from "./chat.js"

/** What `sdkChatAgent` needs of the SDK's `query`; a test hands in its own. */
export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }) => AsyncIterable<SDKMessage> & {
  interrupt(): Promise<unknown>
  setPermissionMode(mode: PermissionMode): Promise<unknown>
  setModel(model?: string): Promise<unknown>
  close(): void
}

type Content = readonly Record<string, unknown>[]

const contentOf = (message: unknown): Content => {
  const content = (message as { content?: unknown } | undefined)?.content
  return Array.isArray(content) ? (content as Content) : []
}

const asText = (value: unknown): string => {
  if (typeof value === "string") return value
  if (Array.isArray(value)) {
    return value
      .map((part: unknown) => {
        const p = part as { type?: unknown; text?: unknown }
        return p.type === "text" && typeof p.text === "string" ? p.text : ""
      })
      .join("")
  }
  return value === undefined ? "" : JSON.stringify(value)
}

/**
 * The chat's events in one SDK message: its blocks, and the end of the turn at a `result`
 * (`interrupted` when the user stopped it). Subagents' messages (`parent_tool_use_id` set) and
 * every other message kind show nothing.
 */
export function agentEvents(message: SDKMessage, interrupted: boolean): AgentEvent[] {
  switch (message.type) {
    case "assistant":
      if (message.parent_tool_use_id !== null) return []
      return contentOf(message.message).flatMap((part): AgentEvent[] => {
        if (part.type === "text" && typeof part.text === "string" && part.text.trim() !== "")
          return [{ kind: "block", block: { kind: "text", text: part.text } }]
        if (part.type === "tool_use")
          return [
            {
              kind: "block",
              block: { kind: "tool-call", id: String(part.id), name: String(part.name), input: JSON.stringify(part.input ?? {}) }
            }
          ]
        return []
      })
    case "user":
      if (message.parent_tool_use_id !== null) return []
      return contentOf(message.message).flatMap((part): AgentEvent[] =>
        part.type === "tool_result"
          ? [
              {
                kind: "block",
                block: { kind: "tool-result", id: String(part.tool_use_id), output: asText(part.content), isError: part.is_error === true }
              }
            ]
          : []
      )
    case "result":
      if (interrupted) return [{ kind: "turn-end", reason: "interrupted" }]
      if (message.subtype === "success" && !message.is_error) return [{ kind: "turn-end", reason: "done" }]
      return [{ kind: "turn-end", reason: "error", message: "errors" in message ? message.errors.join("\n") : message.result }]
    default:
      return []
  }
}

/** The tools whose file the chat snapshots (the chat's `FILE_TOOLS`), as a hook matcher. */
const FILE_TOOL_MATCHER = [...FILE_TOOLS].join("|")

/** The SDK hooks that call the chat's tool hooks before and after a file tool. */
function toolHooks(tools: ToolHooks): Options["hooks"] {
  const matcher = (call: (use: { id: string; name: string; input: unknown }) => Promise<void>): HookCallbackMatcher[] => [
    {
      matcher: FILE_TOOL_MATCHER,
      hooks: [
        async (input) => {
          const i = input as { tool_name?: unknown; tool_input?: unknown; tool_use_id?: unknown }
          await call({ id: String(i.tool_use_id), name: String(i.tool_name), input: i.tool_input })
          return { continue: true }
        }
      ]
    }
  ]
  return { PreToolUse: matcher(tools.before), PostToolUse: matcher(tools.after) }
}

/** The SDK's `canUseTool` over the chat's `approve`: the tool runs as asked, or is denied. */
function canUseTool(approve: NonNullable<AgentOptions["approve"]>): CanUseTool {
  return async (name, input, { signal, toolUseID }) =>
    (await approve({ id: toolUseID, name, input }, signal)) === "allow"
      ? { behavior: "allow" }
      : { behavior: "deny", message: "The user denied this tool use." }
}

/** The in-process MCP server the chat's own tools are served on; the agent sees `mcp__specwright__<tool>`. */
export const TOOL_SERVER = "specwright"

/** A chat tool as the SDK's in-process tool: its text answer as an MCP tool result. */
// biome-ignore lint/suspicious/noExplicitAny: the SDK's own list type, `createSdkMcpServer`'s `tools`, is `SdkMcpToolDefinition<any>`.
export function sdkTool(t: AgentTool): SdkMcpToolDefinition<any> {
  return tool(t.name, t.description, t.input, async (args: unknown) => {
    const { text, isError } = await t.run(args)
    return { content: [{ type: "text", text }], isError }
  })
}

/** The options that give the agent the chat's own tools, allowed without asking: they publish nothing. */
function inProcess(tools: readonly AgentTool[]): Pick<Options, "mcpServers" | "allowedTools"> {
  return {
    mcpServers: { [TOOL_SERVER]: createSdkMcpServer({ name: TOOL_SERVER, tools: tools.map(sdkTool) }) },
    allowedTools: tools.map((t) => `mcp__${TOOL_SERVER}__${t.name}`)
  }
}

/** A prompt stream the chat pushes messages into, ending when the session closes. */
function promptStream() {
  const pending: SDKUserMessage[] = []
  let wake: (() => void) | undefined
  let ended = false
  const iterable: AsyncIterable<SDKUserMessage> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const next = pending.shift()
        if (next !== undefined) yield next
        else if (ended) return
        else await new Promise<void>((resolve) => (wake = resolve))
      }
    }
  }
  const poke = () => {
    wake?.()
    wake = undefined
  }
  return {
    iterable,
    push: (message: SDKUserMessage) => {
      pending.push(message)
      poke()
    },
    end: () => {
      ended = true
      poke()
    }
  }
}

/** The longest folder name Claude Code uses as is; a longer one it shortens with a hash this can't reproduce. */
const LONGEST_PROJECT_DIR = 200

/** The folder Claude Code keeps the transcripts of sessions run in `cwd` in, under `<config>/projects`. */
export function transcriptDir(config: string, cwd: string): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-")
  if (name.length > LONGEST_PROJECT_DIR) throw new Error(`The folder ${cwd} is too long a path to move a session into.`)
  return join(config, "projects", name)
}

const exists = async (path: string) => {
  try {
    await stat(path)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false
    throw e
  }
}

export function sdkChatAgent(
  run: QueryFn = query,
  config: string = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
): ChatAgent {
  return {
    moveTranscript: async (session, from, to) => {
      const source = transcriptDir(config, from)
      const target = transcriptDir(config, to)
      if (!(await exists(join(source, `${session}.jsonl`)))) throw new Error(`No transcript of the session ${session} in ${source}`)
      await mkdir(target, { recursive: true })
      await cp(join(source, `${session}.jsonl`), join(target, `${session}.jsonl`))
      if (await exists(join(source, session))) await cp(join(source, session), join(target, session), { recursive: true })
    },
    deleteTranscript: async (session) => {
      // The id names files under every project folder; one that could step out of it is never a session's.
      if (!/^[\w-]+$/.test(session)) throw new Error(`${session} is not a session id.`)
      let folders: string[]
      try {
        folders = await readdir(join(config, "projects"))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return
        throw e
      }
      for (const folder of folders) {
        await rm(join(config, "projects", folder, `${session}.jsonl`), { force: true })
        await rm(join(config, "projects", folder, session), { recursive: true, force: true })
      }
    },
    open(options, onEvent) {
      const prompt = promptStream()
      const q = run({
        prompt: prompt.iterable,
        options: {
          cwd: options.cwd,
          permissionMode: options.permissionMode,
          settingSources: [...options.settingSources],
          ...(options.model === undefined ? {} : { model: options.model }),
          ...(options.resume === undefined ? {} : { resume: options.resume }),
          ...(options.appendSystemPrompt === undefined
            ? {}
            : { systemPrompt: { type: "preset", preset: "claude_code", append: options.appendSystemPrompt } }),
          ...(options.skills === undefined ? {} : { skills: [...options.skills] }),
          ...(options.tools === undefined ? {} : { hooks: toolHooks(options.tools) }),
          ...(options.approve === undefined ? {} : { canUseTool: canUseTool(options.approve) }),
          ...(options.inProcessTools === undefined ? {} : inProcess(options.inProcessTools))
        }
      })
      let interrupted = false
      let session: string | undefined
      let closed = false
      void (async () => {
        try {
          for await (const message of q) {
            const id = (message as { session_id?: unknown }).session_id
            if (typeof id === "string" && id !== session) {
              session = id
              onEvent({ kind: "session", id })
            }
            for (const event of agentEvents(message, interrupted)) {
              if (event.kind === "turn-end") interrupted = false
              onEvent(event)
            }
          }
          if (!closed) onEvent({ kind: "turn-end", reason: "error", message: "The agent process ended" })
        } catch (e) {
          if (!closed) onEvent({ kind: "turn-end", reason: "error", message: e instanceof Error ? e.message : String(e) })
        }
      })()
      return {
        send: (text) => {
          prompt.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null })
        },
        interrupt: async () => {
          interrupted = true
          try {
            await q.interrupt()
          } catch (e) {
            interrupted = false
            throw e
          }
        },
        setMode: async (mode) => {
          await q.setPermissionMode(mode)
        },
        setModel: async (model) => {
          await q.setModel(model)
        },
        close: () => {
          closed = true
          prompt.end()
          q.close()
        }
      }
    }
  }
}
