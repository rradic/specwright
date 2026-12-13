/**
 * Chat sessions with the agent (spec #50, ticket #57), run in the main process because a session
 * can exist without a project. Every block shown is stored in `session_events` before it is
 * published, so the screen draws from the store and a restart loses nothing; a session goes on
 * after a restart through the agent's `resume` with the stored id.
 */
import { mkdirSync } from "node:fs"
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type { InclusionRole } from "@specwright/core"
import type { AppState, SessionHistory, SessionHistoryQuery, SessionRecord } from "../app-state/app-state.js"
import { takeOverTree } from "../build/takeover.js"
import type { IncludedItem } from "../library/inclusion.js"
import { MODELS } from "../setup/plan.js"
import type { AgentConnection, AgentEvent, AgentTool, ChatAgent, ToolUse } from "./agent.js"
import {
  type ApprovalAnswer,
  type ArtifactDecision,
  type Chip,
  type PermissionMode,
  refsOf,
  type SessionBlock,
  type SessionEvent
} from "./blocks.js"
import { type Attachment, type SlashCommand, slashCommands } from "./context.js"
import { sessionMarkdown } from "./export.js"
import { autoAttachments, knowledgePrompt, sessionRoles } from "./knowledge.js"
import { type Proposal, type PublishResult, type ToolAnswer, TRACKER_TOOL_NAMES, TRACKER_TOOLS } from "./tracker-tools.js"

/** Where sessions without a project run, one folder each. */
export const SCRATCH = join(homedir(), ".specwright", "scratch")

/** How long a title taken from the first message may be. */
export const TITLE_LENGTH = 60

/** A session's title from its first message: one line, cut to 60 characters. */
export const titleFrom = (message: string): string => message.trim().replace(/\s+/g, " ").slice(0, TITLE_LENGTH).trimEnd()

/** Whether a session is in a turn, and the messages waiting for the turn to end, oldest first. */
export interface SessionStatus {
  readonly working: boolean
  readonly queued: readonly string[]
}

/** The tools whose file becomes an artifact card (#61); every other tool stays a pill. */
export const FILE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit"])

/** An artifact card's file: as the turn found it, as it is now (`null`: absent), and the human's decision once made. */
export interface ArtifactView {
  readonly id: string
  readonly path: string
  readonly before: string | null
  readonly after: string | null
  readonly decision?: ArtifactDecision
}

/** The permission modes a session may use; there is no bypass mode (spec #50). */
export const PERMISSION_MODES: readonly PermissionMode[] = ["default", "acceptEdits", "plan"]

/** The models a chat session may run (#59): Opus, Sonnet, Haiku. A new session takes Opus until the agent picker chooses another. */
export const CHAT_MODELS: readonly string[] = MODELS

/** The app setting the agent picker's model for new sessions is stored under. */
const DEFAULT_MODEL_SETTING = "chatModel"

const knownModel = (model: string) => {
  if (!CHAT_MODELS.includes(model)) throw new Error(`Unknown model ${model}`)
}

/**
 * What "Allow for this session" covers (#58): a Bash call's exact command, or any call of another
 * tool. A call whose rule was allowed for the session is not asked again in it.
 */
export function sessionRule(name: string, input: unknown): string {
  const command = (input as { command?: unknown } | null)?.command
  return name === "Bash" && typeof command === "string" ? `Bash(${command})` : name
}

export type ChatUpdate =
  | { readonly kind: "event"; readonly event: SessionEvent }
  | { readonly kind: "status"; readonly session: string; readonly status: SessionStatus }
  | { readonly kind: "session"; readonly session: SessionRecord }
  /** A session without a project was moved into the project it now names (#63). */
  | { readonly kind: "moved"; readonly session: SessionRecord }
  /** The agent wrote an artifact's file (#61), its first edit in the turn or a later one. */
  | { readonly kind: "artifact"; readonly session: string; readonly id: string; readonly path: string }

/** A take-over's session (#64): its ticket, and its first message, the engine's context attached under `label`. */
export interface TakeOverRequest {
  readonly project: string
  readonly ticket: number
  /** The ticket's spec, recorded as what the session touched (#81). */
  readonly spec?: number
  readonly label: string
  readonly context: string
  readonly text: string
}

/** What a take-over session asks its agent on "Hand back". */
export const COMMIT_REQUEST =
  "Propose a commit message for the changes in this worktree: a subject line and, if needed, a body. Reply with the message only; don't commit."

/** Why a session was not deleted (#83): it is in a turn, or its take-over worktree for `ticket` exists. */
export type DeleteRefusal =
  | { readonly session: string; readonly reason: "turn" }
  | { readonly session: string; readonly reason: "takeover"; readonly ticket: number }

/** The sessions deleted and those refused, each in the order asked. */
export interface DeleteResult {
  readonly deleted: readonly string[]
  readonly refused: readonly DeleteRefusal[]
}

export interface NewSessionRequest {
  readonly project: string | null
  readonly model?: string
  readonly permissionMode?: PermissionMode
}

export interface Chat {
  create(request: NewSessionRequest): SessionRecord
  /**
   * Opens a take-over session (#64): recorded on the ticket, run in the project's take-over
   * worktree, its first message sent with the take-over's context attached.
   */
  startTakeOver(request: TakeOverRequest): SessionRecord
  /**
   * "Hand back" (#64): asks the take-over session's agent for a commit message in a turn of its
   * own, and resolves with its answer (empty when the turn ends without one). Fails while a turn is on.
   */
  proposeCommitMessage(session: string): Promise<string>
  /**
   * Ends a take-over once its worktree is handed back or discarded: the session leaves its ticket
   * and goes on at the project root, its transcript copied there. Fails while a turn is on.
   */
  endTakeOver(session: string): Promise<SessionRecord>
  session(id: string): SessionRecord | undefined
  /** A project's sessions (`null`: those without one), most recently updated first. */
  sessions(project: string | null): readonly SessionRecord[]
  events(session: string): readonly SessionEvent[]
  /** The Sessions screen (#81): every session a filter and facets leave, newest first, and the facets' counts. */
  history(query: SessionHistoryQuery): SessionHistory
  status(session: string): SessionStatus
  /**
   * Sends `text`, or queues it while a turn is on; it is sent when the turn ends. Each chip's
   * content is read now (#60) and goes above the text as an attachment; a session without a
   * project takes no chips. Resolves once the message is sent or queued.
   */
  send(session: string, text: string, chips?: readonly Chip[]): Promise<void>
  /** The skills and commands the session's agent loads, for the "/" menu (#60). */
  commands(session: string): Promise<SlashCommand[]>
  /** The skills and commands a new session in `project` (`null`: none) would load, for the command palette (#84). */
  projectCommands(project: string | null): Promise<SlashCommand[]>
  /** Stops the session's turn, if one is on. */
  interrupt(session: string): Promise<void>
  rename(session: string, title: string): SessionRecord
  /**
   * Answers the session's open approval card for the tool call `id` (#58); the answer reaches the
   * agent and is stored as a block. Fails when no such card waits.
   */
  approve(session: string, id: string, answer: ApprovalAnswer): Promise<void>
  /** Stores the session's permission mode and sets it on its live agent, if any. */
  setMode(session: string, mode: PermissionMode): Promise<SessionRecord>
  /** The model a new session starts on (the agent picker's, #59), kept across restarts. */
  defaultModel(): string
  /** Chooses the model new sessions start on; sessions already made keep theirs. Fails for a model not in `CHAT_MODELS`. */
  setDefaultModel(model: string): string
  /** Stores the session's own model and sets it on its live agent, if any (#59). Fails for a model not in `CHAT_MODELS`. */
  setModel(session: string, model: string): Promise<SessionRecord>
  /** An artifact card's file now, against its snapshot (#61); fails for an unknown card. */
  artifact(session: string, id: string): Promise<ArtifactView>
  /** Keeps the card's file as it is: nothing changes on disk. Fails once the card is decided. */
  accept(session: string, id: string): Promise<void>
  /** Restores the card's file from its snapshot, or deletes it when the turn created it. Fails once the card is decided. */
  discard(session: string, id: string): Promise<void>
  /** Writes the card's file with the artifact panel's text. */
  saveFile(session: string, id: string, content: string): Promise<void>
  /**
   * Publishes the agent's proposal `id` through its project's Tracker (#62): a spec or tickets are
   * created, an edit saved against the hash it was read with (or `hash`, to overwrite after a
   * conflict). Published, the card is decided; refused or failed (rolled back), it stays undecided
   * and the result says why. Fails once the card is decided or while it is being published.
   */
  acceptProposal(session: string, id: string, hash?: string): Promise<PublishResult>
  /** Drops the proposal: nothing is written. Fails once the card is decided. */
  discardProposal(session: string, id: string): Promise<void>
  /**
   * "Make a project from this session" (#63): holds the move of a session without a project into
   * `folder` until the folder's window has run onboarding and calls `move`. Fails for a session
   * that already has a project.
   */
  startMove(session: string, folder: string): void
  /** The session whose move into `folder` waits for its window, if any. */
  pendingMove(folder: string): string | undefined
  /** The session's files that `folder` already has with other content, relative to it, sorted: the human chooses for each. */
  moveClashes(session: string, folder: string): Promise<string[]>
  /**
   * Moves a session without a project into the project at `folder`: copies its scratch files
   * there (a clashing file is replaced only when named in `replace`, else the project's is kept),
   * copies the agent's transcript so `resume` finds it from the new cwd, and sets the session's
   * project. Fails for a session that has a project or is in a turn, before anything is copied.
   */
  move(session: string, folder: string, replace: readonly string[]): Promise<SessionRecord>
  /**
   * Deletes sessions (#83): their rows, the agent's transcript and, for a session without a project,
   * its scratch folder; files a session wrote into a project stay. A session in a turn, or whose
   * take-over worktree exists, is refused and kept; the others are deleted.
   */
  remove(sessions: readonly string[]): Promise<DeleteResult>
  /** Writes the session as one Markdown file at `path` (#83). */
  exportSession(session: string, path: string): Promise<void>
  subscribe(listener: (update: ChatUpdate) => void): () => void
  /** Closes every connection. */
  close(): void
}

/** What the chat asks of a project's tracker, in its engine (#62). */
export interface ChatTracker {
  trackerTool(name: string, input: unknown): Promise<ToolAnswer>
  publishProposal(proposal: Proposal, hash?: string): Promise<PublishResult>
}

export interface ChatOptions {
  readonly agent: ChatAgent
  readonly state: Pick<
    AppState,
    | "createSession"
    | "session"
    | "sessions"
    | "updateSession"
    | "appendSessionEvent"
    | "sessionEvents"
    | "addSessionRefs"
    | "sessionHistory"
    | "deleteSession"
    | "setting"
    | "saveSetting"
  >
  /** Where sessions without a project get their folder; `~/.specwright/scratch` by default. */
  readonly scratch?: string
  /** The user's home, whose `.claude` holds their own skills and commands; the OS's by default. */
  readonly home?: string
  /** Reads chips' current content in the project (the project engine's `attachments`). */
  readonly attach?: (project: string, chips: readonly Chip[]) => Promise<Attachment[]>
  /** The project's tracker tools (the project engine's); without it, sessions get no tracker tools. */
  readonly tracker?: (project: string) => ChatTracker
  /**
   * The project's documents and agent rules with their inclusion and content, read now (the project
   * engine's `includedItems`, #77); for `null`, the global ones with their inclusion for sessions
   * without a project (`noProjectLibrary`, #80). Without it, sessions get no knowledge.
   */
  readonly knowledge?: (project: string | null) => Promise<readonly IncludedItem[]>
  /**
   * The names of the project's skills included for any of `roles` (the project engine's
   * `skillAllowlist`, #78): a session's allowlist; for `null`, those included for sessions without a
   * project (#80). Without it, sessions get every skill.
   */
  readonly skills?: (project: string | null, roles: readonly InclusionRole[]) => Promise<readonly string[]>
  readonly now?: () => Date
  readonly newId?: () => string
}

/** A message as the user sent it, with what its chips read. */
interface Message {
  readonly text: string
  readonly attachments: readonly Attachment[]
  /** The Library's Always items for the session (#77), appended to the system prompt if this message opens the agent. */
  readonly system?: string
  /** The session's skill allowlist (#78), given to the agent if this message opens it. */
  readonly skills?: readonly string[]
}

interface Live {
  connection?: AgentConnection
  working: boolean
  queued: Message[]
  /** This turn's cards by their file's absolute path. */
  cards: Map<string, string>
  /** Files snapshotted before an edit whose card is not made yet, by absolute path. */
  snapshots: Map<string, string | null>
  /** The approval cards waiting for the human, by tool call id: each answers the agent. */
  pending: Map<string, { reply: (answer: "allow" | "deny") => void; rule: string }>
  /** The rules allowed for this session, read from its stored blocks on first use. */
  rules?: Set<string>
  /** The commit message asked for on "Hand back": the turn's texts, answered when it ends. */
  proposing?: { texts: string[]; resolve: (message: string) => void }
}

const readOrNull = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
    throw e
  }
}

/** The file a Write, Edit or MultiEdit call names, absolute; `undefined` for any other tool. */
const fileOf = (call: ToolUse, cwd: string): string | undefined => {
  if (!FILE_TOOLS.has(call.name)) return undefined
  const path = (call.input as { file_path?: unknown } | null)?.file_path
  return typeof path === "string" ? resolve(cwd, path) : undefined
}

/** The regular files under `root`, relative to it, sorted; none when it does not exist. */
const filesUnder = async (root: string): Promise<string[]> => {
  let entries: string[]
  try {
    entries = await readdir(root, { recursive: true })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return []
    throw e
  }
  const files: string[] = []
  for (const entry of entries) if ((await stat(join(root, entry))).isFile()) files.push(entry)
  return files.sort()
}

/** Whether `path` exists with content other than `content`. */
const differs = async (path: string, content: Buffer): Promise<boolean> => {
  try {
    return !content.equals(await readFile(path))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false
    throw e
  }
}

const escapeAttr = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** What the agent is sent: each attachment, labelled, then the text. */
const forAgent = ({ text, attachments }: Message): string =>
  [...attachments.map((a) => `<attachment label="${escapeAttr(a.label)}">\n${a.content}\n</attachment>`), text].join("\n\n")

export function createChat({
  agent,
  state,
  scratch = SCRATCH,
  home = homedir(),
  attach = async () => {
    throw new Error("Chips can't be read here.")
  },
  tracker,
  knowledge,
  skills,
  now = () => new Date(),
  newId = () => crypto.randomUUID()
}: ChatOptions): Chat {
  const live = new Map<string, Live>()
  /** Whether a session's messages wait for the Library to be read: its knowledge or its skills. */
  const libraryRead = knowledge !== undefined || skills !== undefined
  const listeners = new Set<(update: ChatUpdate) => void>()
  const publish = (update: ChatUpdate) => {
    for (const l of listeners) l(update)
  }
  const stamp = () => now().toISOString()
  const sends = new Map<string, Promise<void>>()
  const liveOf = (id: string): Live => {
    let l = live.get(id)
    if (l === undefined) {
      l = { working: false, queued: [], cards: new Map(), snapshots: new Map(), pending: new Map() }
      live.set(id, l)
    }
    return l
  }
  const statusOf = (id: string): SessionStatus => {
    const l = live.get(id)
    return { working: l?.working ?? false, queued: (l?.queued ?? []).map((m) => m.text) }
  }
  const publishStatus = (id: string) => publish({ kind: "status", session: id, status: statusOf(id) })
  const record = (id: string): SessionRecord => {
    const session = state.session(id)
    if (session === undefined) throw new Error(`No session ${id}`)
    return session
  }
  /** Stores `block` and what it tells the session touched (#81); `proposal` is the one a decision decides. */
  const append = (id: string, block: SessionBlock, proposal?: Proposal) => {
    const event = state.appendSessionEvent(id, block, stamp())
    const refs = refsOf(block, proposal)
    if (refs.length > 0) state.addSessionRefs(id, refs, event.at)
    publish({ kind: "event", event })
  }
  const update = (id: string, change: Omit<Parameters<typeof state.updateSession>[1], "updated">) => {
    const session = state.updateSession(id, { ...change, updated: stamp() })
    publish({ kind: "session", session })
    return session
  }

  /** The rules allowed for the session so far, read from its stored blocks so they outlive a restart. */
  const allowedRules = (id: string): Set<string> => {
    const requests = new Map<string, SessionBlock & { kind: "approval-request" }>()
    const rules = new Set<string>()
    for (const { block } of state.sessionEvents(id)) {
      if (block.kind === "approval-request") requests.set(block.id, block)
      else if (block.kind === "approval" && block.answer === "session") {
        const request = requests.get(block.id)
        if (request !== undefined) rules.add(sessionRule(request.name, JSON.parse(request.input)))
      }
    }
    return rules
  }
  /** Closes an open card with `answer` and tells the agent. */
  const answer = (id: string, l: Live, call: string, given: ApprovalAnswer | "cancelled") => {
    const open = l.pending.get(call)
    if (open === undefined) return false
    l.pending.delete(call)
    append(id, { kind: "approval", id: call, answer: given })
    if (given === "session") l.rules?.add(open.rule)
    open.reply(given === "once" || given === "session" ? "allow" : "deny")
    return true
  }
  const ask = (id: string, l: Live, call: ToolUse, signal: AbortSignal): Promise<"allow" | "deny"> => {
    l.rules ??= allowedRules(id)
    const rule = sessionRule(call.name, call.input)
    if (l.rules.has(rule)) return Promise.resolve("allow")
    append(id, { kind: "approval-request", id: call.id, name: call.name, input: JSON.stringify(call.input ?? {}) })
    return new Promise((reply) => {
      l.pending.set(call.id, { reply, rule })
      if (signal.aborted) answer(id, l, call.id, "cancelled")
      else signal.addEventListener("abort", () => answer(id, l, call.id, "cancelled"), { once: true })
    })
  }

  /** The tracker tools of a project session (ADR 0007); a proposal becomes a card, publishing nothing. */
  const trackerTools = (session: SessionRecord): AgentTool[] => {
    const { project } = session
    if (project === null || tracker === undefined) return []
    return TRACKER_TOOL_NAMES.map((name) => ({
      name,
      description: TRACKER_TOOLS[name].description,
      input: TRACKER_TOOLS[name].input,
      run: async (input) => {
        let answer: ToolAnswer
        try {
          answer = await tracker(project).trackerTool(name, input)
        } catch (e) {
          return { text: `${name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true }
        }
        if (answer.proposal) append(session.id, { kind: "proposal", id: newId(), proposal: answer.proposal })
        return { text: answer.text, isError: answer.isError }
      }
    }))
  }

  const scratchOf = (id: string) => join(scratch, id)
  const connect = (session: SessionRecord, l: Live, message: Pick<Message, "system" | "skills">): AgentConnection => {
    const { system, skills: allowed } = message
    if (l.connection) return l.connection
    let cwd = session.project
    if (cwd !== null && session.takeoverTicket !== undefined) cwd = takeOverTree(cwd, session.takeoverTicket)
    if (cwd === null) {
      cwd = scratchOf(session.id)
      mkdirSync(cwd, { recursive: true })
    }
    const tools = trackerTools(session)
    const connection = agent.open(
      {
        cwd,
        permissionMode: session.permissionMode,
        settingSources: session.project === null ? ["user"] : ["project", "user"],
        ...(system === undefined ? {} : { appendSystemPrompt: system }),
        ...(allowed === undefined ? {} : { skills: allowed }),
        ...(session.model === undefined ? {} : { model: session.model }),
        ...(session.sdkSessionId === undefined ? {} : { resume: session.sdkSessionId }),
        approve: (call, signal) => ask(session.id, l, call, signal),
        ...(tools.length === 0 ? {} : { inProcessTools: tools }),
        tools: {
          before: async (call) => {
            const path = fileOf(call, cwd)
            if (path === undefined || l.cards.has(path) || l.snapshots.has(path)) return
            l.snapshots.set(path, await readOrNull(path))
          },
          after: async (call) => {
            const path = fileOf(call, cwd)
            if (path === undefined) return
            if (!l.cards.has(path)) {
              const before = l.snapshots.get(path)
              if (before === undefined) return
              l.snapshots.delete(path)
              l.cards.set(path, call.id)
              append(session.id, { kind: "artifact", id: call.id, path, before })
            }
            publish({ kind: "artifact", session: session.id, id: l.cards.get(path) ?? call.id, path })
          }
        }
      },
      (event) => onAgent(session.id, event)
    )
    l.connection = connection
    return connection
  }

  const startTurn = (id: string, message: Message) => {
    const { text } = message
    const session = record(id)
    const l = liveOf(id)
    for (const a of message.attachments) append(id, { kind: "attachment", ...a })
    append(id, { kind: "user", text })
    if (session.title === "") update(id, { title: titleFrom(text) })
    l.working = true
    publishStatus(id)
    try {
      connect(session, l, message).send(forAgent(message))
    } catch (e) {
      onAgent(id, { kind: "turn-end", reason: "error", message: e instanceof Error ? e.message : String(e) })
    }
  }

  function onAgent(id: string, event: AgentEvent): void {
    const l = liveOf(id)
    switch (event.kind) {
      case "session":
        if (state.session(id)?.sdkSessionId !== event.id) update(id, { sdkSessionId: event.id })
        return
      case "block":
        append(id, event.block)
        if (event.block.kind === "text") l.proposing?.texts.push(event.block.text)
        return
      case "turn-end": {
        if (event.reason !== "done") {
          append(
            id,
            event.message === undefined
              ? { kind: "turn-end", reason: event.reason }
              : { kind: "turn-end", reason: event.reason, message: event.message }
          )
        }
        // A failed connection is dropped; the next message opens a new one, resuming.
        if (event.reason === "error") {
          l.connection?.close()
          delete l.connection
        }
        for (const call of [...l.pending.keys()]) answer(id, l, call, "cancelled")
        if (l.proposing) {
          const said = event.reason === "done" ? (l.proposing.texts.at(-1) ?? "") : ""
          l.proposing.resolve(
            said
              .trim()
              .replace(/^```\w*\n?|\n?```$/g, "")
              .trim()
          )
          delete l.proposing
        }
        l.working = false
        l.cards.clear()
        l.snapshots.clear()
        const next = l.queued.shift()
        if (next === undefined) publishStatus(id)
        else startTurn(id, next)
        return
      }
    }
  }

  const card = (id: string, artifact: string) => {
    let block: (SessionBlock & { kind: "artifact" }) | undefined
    let decision: ArtifactDecision | undefined
    for (const { block: b } of state.sessionEvents(id)) {
      if (b.kind === "artifact" && b.id === artifact) block = b
      else if (b.kind === "artifact-decision" && b.id === artifact) decision = b.decision
    }
    if (block === undefined) throw new Error(`No artifact ${artifact} in session ${id}`)
    return { block, decision }
  }
  /** A decided card leaves the turn's cards: the next edit of its file snapshots again and makes a new card. */
  const release = (id: string, artifact: string) => {
    const cards = live.get(id)?.cards
    if (cards) for (const [path, card] of cards) if (card === artifact) cards.delete(path)
  }
  const undecided = (id: string, artifact: string) => {
    const found = card(id, artifact)
    if (found.decision !== undefined) throw new Error(`The artifact ${found.block.path} was already ${found.decision}.`)
    return found.block
  }

  const defaultModel = () => {
    const chosen = state.setting(DEFAULT_MODEL_SETTING)
    return chosen !== undefined && CHAT_MODELS.includes(chosen) ? chosen : (CHAT_MODELS[0] as string)
  }
  const proposalCard = (id: string, proposal: string) => {
    let block: (SessionBlock & { kind: "proposal" }) | undefined
    let decision: ArtifactDecision | undefined
    for (const { block: b } of state.sessionEvents(id)) {
      if (b.kind === "proposal" && b.id === proposal) block = b
      else if (b.kind === "proposal-decision" && b.id === proposal) decision = b.decision
    }
    if (block === undefined) throw new Error(`No proposal ${proposal} in session ${id}`)
    if (decision !== undefined) throw new Error(`The proposal was already ${decision}.`)
    if (publishing.has(`${id}/${proposal}`)) throw new Error("The proposal is being published.")
    return block.proposal
  }
  const publishing = new Set<string>()
  /** Moves waiting for their project's window, by the project's folder. */
  const moves = new Map<string, string>()
  const movable = (id: string) => {
    const session = record(id)
    if (session.project !== null) throw new Error(`The session is already in the project ${session.project}.`)
    return session
  }
  const clashes = async (id: string, folder: string) => {
    const from = scratchOf(id)
    const found: string[] = []
    for (const file of await filesUnder(from)) if (await differs(join(folder, file), await readFile(join(from, file)))) found.push(file)
    return found
  }

  const create = ({ project, model = defaultModel(), permissionMode = "default" }: NewSessionRequest) => {
    knownModel(model)
    const session = state.createSession({ id: newId(), project, title: "", permissionMode, created: stamp(), model })
    publish({ kind: "session", session })
    return session
  }
  /**
   * A session's message with the Library's knowledge (#77): the auto attachments it and its chips
   * mention after the hand-attached ones, and the Always items for the system prompt. A session
   * without a project reads the Welcome window's Library (#80).
   */
  const withKnowledge = async (session: SessionRecord, message: Message): Promise<Message> => {
    const { project } = session
    if (!libraryRead) return message
    const roles = sessionRoles(session.takeoverTicket !== undefined)
    // A Library that can't be read (Problems says why) doesn't hold the message back.
    const [items, allowed] = await Promise.all([
      knowledge === undefined ? [] : knowledge(project).catch(() => []),
      skills === undefined ? undefined : skills(project, roles).catch(() => undefined)
    ])
    const auto = autoAttachments(items, roles, message.text, message.attachments)
    const system = knowledgePrompt(items, roles)
    return {
      ...message,
      attachments: [...message.attachments, ...auto],
      ...(system === undefined ? {} : { system }),
      ...(allowed === undefined ? {} : { skills: allowed })
    }
  }

  /** A take-over session, its agent not in a turn: what "Hand back" and "Discard" act on. */
  const idleTakeOver = (id: string) => {
    const session = record(id)
    if (session.project === null || session.takeoverTicket === undefined) throw new Error("The session is not a take-over.")
    const l = live.get(id)
    if (l?.working || (l?.queued.length ?? 0) > 0 || sends.has(id)) throw new Error("The session is in a turn; wait for it to end.")
    return { session, project: session.project, ticket: session.takeoverTicket }
  }

  return {
    create,
    startTakeOver: ({ project, ticket, spec, label, context, text }) => {
      const { id } = create({ project })
      update(id, { takeoverTicket: ticket })
      const chip = { chip: { kind: "ticket", number: ticket }, label, content: context } as const
      const message = { text, attachments: [spec === undefined ? chip : { ...chip, spec }] }
      if (!libraryRead) startTurn(id, message)
      else {
        // The Library is read before the turn starts.
        const run = withKnowledge(record(id), message)
          .then((m) => startTurn(id, m))
          .finally(() => {
            if (sends.get(id) === run) sends.delete(id)
          })
        sends.set(id, run)
      }
      return record(id)
    },
    proposeCommitMessage: (id) => {
      try {
        idleTakeOver(id)
      } catch (e) {
        return Promise.reject(e)
      }
      return new Promise((resolve) => {
        liveOf(id).proposing = { texts: [], resolve }
        startTurn(id, { text: COMMIT_REQUEST, attachments: [] })
      })
    },
    endTakeOver: async (id) => {
      const { session, project, ticket } = idleTakeOver(id)
      // Without the transcript, the next message starts the agent afresh at the project root; the take-over still ends.
      if (session.sdkSessionId !== undefined) {
        await agent.moveTranscript(session.sdkSessionId, takeOverTree(project, ticket), project).catch(() => undefined)
      }
      live.get(id)?.connection?.close()
      live.delete(id)
      return update(id, { takeoverTicket: null })
    },
    session: (id) => state.session(id),
    sessions: (project) => state.sessions(project),
    events: (id) => state.sessionEvents(id),
    history: (query) => state.sessionHistory(query),
    status: statusOf,
    send: (id, text, chips = []) => {
      // Sends of a session go one after the other, so a message with chips keeps its place while they are read.
      const place = (message: Message) => {
        const l = liveOf(id)
        if (l.working) {
          l.queued.push(message)
          publishStatus(id)
        } else startTurn(id, message)
      }
      const pending = sends.get(id)
      const { project } = record(id)
      if (chips.length === 0 && pending === undefined && !libraryRead) {
        place({ text, attachments: [] })
        return Promise.resolve()
      }
      const run = async () => {
        let attachments: readonly Attachment[] = []
        if (chips.length > 0) {
          if (project === null) throw new Error("A session without a project takes no chips.")
          attachments = await attach(project, chips)
        }
        place(await withKnowledge(record(id), { text, attachments }))
      }
      const result = (pending ?? Promise.resolve()).then(run)
      const tail = result
        .catch(() => undefined)
        .then(() => {
          if (sends.get(id) === tail) sends.delete(id)
        })
      sends.set(id, tail)
      return result
    },
    commands: async (id) => slashCommands({ project: record(id).project, home }),
    projectCommands: (project) => slashCommands({ project, home }),
    interrupt: async (id) => {
      const l = live.get(id)
      if (l?.working && l.connection) await l.connection.interrupt()
    },
    rename: (id, title) => update(id, { title: title.trim() }),
    approve: async (id, call, given) => {
      const l = live.get(id)
      if (l === undefined || !answer(id, l, call, given)) throw new Error(`No approval waits for the tool call ${call}.`)
    },
    setMode: async (id, mode) => {
      if (!PERMISSION_MODES.includes(mode)) throw new Error(`Unknown permission mode ${String(mode)}`)
      record(id)
      const session = update(id, { permissionMode: mode })
      await live.get(id)?.connection?.setMode(mode)
      return session
    },
    defaultModel,
    setDefaultModel: (model) => {
      knownModel(model)
      state.saveSetting(DEFAULT_MODEL_SETTING, model)
      return model
    },
    setModel: async (id, model) => {
      knownModel(model)
      record(id)
      const session = update(id, { model })
      await live.get(id)?.connection?.setModel(model)
      return session
    },
    artifact: async (id, artifact) => {
      const { block, decision } = card(id, artifact)
      const view = { id: block.id, path: block.path, before: block.before, after: await readOrNull(block.path) }
      return decision === undefined ? view : { ...view, decision }
    },
    accept: async (id, artifact) => {
      undecided(id, artifact)
      append(id, { kind: "artifact-decision", id: artifact, decision: "accepted" })
      release(id, artifact)
    },
    discard: async (id, artifact) => {
      const { path, before } = undecided(id, artifact)
      if (before === null) await rm(path, { force: true })
      else await writeFile(path, before)
      append(id, { kind: "artifact-decision", id: artifact, decision: "discarded" })
      release(id, artifact)
    },
    saveFile: async (id, artifact, content) => {
      await writeFile(card(id, artifact).block.path, content)
    },
    acceptProposal: async (id, proposal, hash) => {
      const held = proposalCard(id, proposal)
      const { project } = record(id)
      if (project === null || tracker === undefined) throw new Error("This session has no project to publish to.")
      const key = `${id}/${proposal}`
      publishing.add(key)
      try {
        const result = await tracker(project).publishProposal(held, hash)
        if (result.ok) append(id, { kind: "proposal-decision", id: proposal, decision: "accepted", numbers: result.numbers }, held)
        return result
      } finally {
        publishing.delete(key)
      }
    },
    discardProposal: async (id, proposal) => {
      proposalCard(id, proposal)
      append(id, { kind: "proposal-decision", id: proposal, decision: "discarded" })
    },
    startMove: (id, folder) => {
      movable(id)
      moves.set(resolve(folder), id)
    },
    pendingMove: (folder) => moves.get(resolve(folder)),
    moveClashes: async (id, folder) => {
      movable(id)
      return clashes(id, resolve(folder))
    },
    move: async (id, to, replace) => {
      const session = movable(id)
      const l = live.get(id)
      if (l?.working || (l?.queued.length ?? 0) > 0) throw new Error("The session is in a turn; move it once the turn ends.")
      const folder = resolve(to)
      const from = scratchOf(id)
      const kept = new Set((await clashes(id, folder)).filter((file) => !replace.includes(file)))
      // The transcript first: it is what can still fail, and a copy of it left behind harms nothing.
      if (session.sdkSessionId !== undefined) await agent.moveTranscript(session.sdkSessionId, from, folder)
      for (const file of await filesUnder(from)) {
        if (kept.has(file)) continue
        await mkdir(dirname(join(folder, file)), { recursive: true })
        await copyFile(join(from, file), join(folder, file))
      }
      // The live agent runs in the scratch folder: the next message opens one in the project, resuming.
      l?.connection?.close()
      live.delete(id)
      if (moves.get(folder) === id) moves.delete(folder)
      const moved = update(id, { project: folder })
      publish({ kind: "moved", session: moved })
      return moved
    },
    remove: async (ids) => {
      const deleted: string[] = []
      const refused: DeleteRefusal[] = []
      for (const id of ids) {
        const session = state.session(id)
        if (session === undefined) {
          deleted.push(id) // Already gone, e.g. deleted from another window.
          continue
        }
        const l = live.get(id)
        if (l?.working || (l?.queued.length ?? 0) > 0 || sends.has(id)) {
          refused.push({ session: id, reason: "turn" })
          continue
        }
        if (session.takeoverTicket !== undefined) {
          refused.push({ session: id, reason: "takeover", ticket: session.takeoverTicket })
          continue
        }
        l?.connection?.close()
        live.delete(id)
        // The transcript and folder first: a failure there leaves the session listed, to delete again.
        if (session.sdkSessionId !== undefined) await agent.deleteTranscript(session.sdkSessionId)
        if (session.project === null) await rm(scratchOf(id), { recursive: true, force: true })
        state.deleteSession(id)
        deleted.push(id)
      }
      return { deleted, refused }
    },
    exportSession: async (id, path) => {
      const session = record(id)
      const events = state.sessionEvents(id)
      const files = new Map<string, string | null>()
      for (const { block } of events) if (block.kind === "artifact") files.set(block.path, await readOrNull(block.path))
      await writeFile(path, sessionMarkdown(session, events, files))
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: () => {
      for (const l of live.values()) l.connection?.close()
      live.clear()
    }
  }
}
