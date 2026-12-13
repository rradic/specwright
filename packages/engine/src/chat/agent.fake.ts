/** A `ChatAgent` a test drives by hand: it records what each connection was opened with and sent, and the test plays the agent's side. */
import type { AgentEvent, AgentOptions, ChatAgent } from "./agent.js"
import type { PermissionMode } from "./blocks.js"

export interface FakeConnection {
  readonly options: AgentOptions
  /** Every message the chat sent, in order. */
  readonly sent: string[]
  /** Every permission mode the chat set on the live connection, in order. */
  readonly modes: PermissionMode[]
  /** Every model the chat set on the live connection, in order. */
  readonly models: string[]
  /** Plays an event from the agent. */
  emit(event: AgentEvent): void
  readonly interrupted: boolean
  readonly closed: boolean
}

export interface FakeChatAgent extends ChatAgent {
  readonly connections: FakeConnection[]
  /** The connection last opened. */
  last(): FakeConnection
  /** Whether the agent keeps a transcript of `session` for the folder `cwd`: one is kept where a connection reported its session id. */
  hasTranscript(cwd: string, session: string): boolean
}

export function fakeChatAgent(): FakeChatAgent {
  const connections: FakeConnection[] = []
  const transcripts = new Set<string>()
  const key = (cwd: string, session: string) => `${cwd}\n${session}`
  return {
    connections,
    hasTranscript: (cwd, session) => transcripts.has(key(cwd, session)),
    moveTranscript: async (session, from, to) => {
      if (!transcripts.has(key(from, session))) throw new Error(`No transcript of ${session} for ${from}`)
      transcripts.add(key(to, session))
    },
    deleteTranscript: async (session) => {
      for (const kept of [...transcripts]) if (kept.endsWith(`\n${session}`)) transcripts.delete(kept)
    },
    last: () => {
      const connection = connections.at(-1)
      if (connection === undefined) throw new Error("No connection was opened")
      return connection
    },
    open(options, onEvent) {
      const state = { interrupted: false, closed: false }
      const connection: FakeConnection = {
        options,
        sent: [],
        modes: [],
        models: [],
        emit: (event) => {
          if (event.kind === "session") transcripts.add(key(options.cwd, event.id))
          onEvent(event)
        },
        get interrupted() {
          return state.interrupted
        },
        get closed() {
          return state.closed
        }
      }
      connections.push(connection)
      return {
        send: (text) => {
          connection.sent.push(text)
        },
        // As the SDK does, an interrupt ends the turn the agent was in.
        interrupt: async () => {
          state.interrupted = true
          onEvent({ kind: "turn-end", reason: "interrupted" })
        },
        setMode: async (mode) => {
          connection.modes.push(mode)
        },
        setModel: async (model) => {
          connection.models.push(model)
        },
        close: () => {
          state.closed = true
        }
      }
    }
  }
}
