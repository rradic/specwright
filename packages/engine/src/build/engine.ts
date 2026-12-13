/**
 * The build engine (spec #19), ported from `.sandcastle/main.ts` onto core's frontier, priority and
 * round plan and onto the `Tracker` interface. A library: the host calls `plan`, `start` and
 * `subscribe`; run events go to subscribers and `events.jsonl`, each worker's output as blocks to
 * its own stream and `<ticket>-<role>.jsonl`, all numbered by one `seq` per run (#51).
 *
 * A run plays rounds (#27): each builds the round plan's tickets side by side, each worker on its own
 * `issue-<n>`, while every write to the lane (merge, gate, revert, close, comment) goes one at a time.
 * A failed ticket gets a comment saying why, keeps its claim, labels and branch, and isn't dispatched
 * again this run; the next `start` continues from its branch. After the implementer, a review with one
 * fix pass for its hard and judgement findings, its decisions recorded on the lane (#26).
 *
 * #28 adds the gates and branch hygiene around it: the lane synced with the base and a preflight gate
 * before any ticket, a fix pass for a red merge or lane-end gate, the lane-end gate, and a ticket that
 * conflicts with the lane set aside on `issue-<n>-conflict-<runId>`.
 *
 * #29 lets a human intervene: `stopRun` and `stopWorker` kill agents and gates at once, commit the
 * worker's uncommitted work as WIP on `issue-<n>` and fail its ticket ("stopped by user");
 * `instruct` queues an instruction for a worker's next step boundary. A start that finds a dead
 * run's lock takes it over, closes that run's log and discards its worktrees, their work kept as WIP.
 *
 * #30 publishes the lane: with `pr: github`, each gated merge is pushed before its issue is commented
 * on and closed (a failed push ends the run as `error`, and the next start pushes and closes what it
 * left), and a draft PR's loop-written part is refreshed after each round and at the end. With
 * `pr: none`, that body goes to the run's `pr-body.md` instead.
 */

import { access, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  closeDecision,
  type Decision,
  type Finding,
  type FinishReason,
  frontier,
  type Gate,
  type Inclusion,
  type InclusionRole,
  idleFinish,
  isOpen,
  type LaneCommit,
  loopPart,
  needsFix,
  type OutputBlock,
  type OutputBody,
  ownedByOther,
  parseReview,
  planRound,
  prioritize,
  type RoundPlan,
  type RunEvent,
  raiseDecisions,
  type Ticket,
  unverifiedNotes,
  withLoopPart
} from "@specwright/core"
import type { Chip } from "../chat/blocks.js"
import { type Attachment, type ChipChoices, chipChoices, readAttachments } from "../chat/context.js"
import { type ItemView, markReady, readItem, type SaveItemResult, saveItem } from "../chat/items.js"
import { type Proposal, type PublishResult, publishProposal, runTrackerTool, type ToolAnswer } from "../chat/tracker-tools.js"
import { type AgentRole, NO_GATES, type ProjectConfig } from "../config.js"
import { githubPulls, type PullRequests } from "../github/pulls.js"
import { compareWithDefault, customizePrompt, type PromptComparison, revertPrompt } from "../library/customize.js"
import {
  createDocument,
  type DocumentRef,
  deleteDocument,
  type EditableTab,
  type NewKind,
  type SaveDocumentResult,
  saveDocument,
  watchLibrary
} from "../library/edit.js"
import {
  type IncludedItem,
  type InclusionTab,
  type InclusionView,
  includedFor,
  includedItems,
  listInclusion
} from "../library/inclusion.js"
import { type KnowledgeDocument, type KnowledgeList, type LibraryScope, listKnowledge, readKnowledge } from "../library/library.js"
import { addRolesImport, type RolesMapStatus, regenerateRolesMap, rolesMap, setInclusionAndRegenerate } from "../library/roles-map.js"
import {
  type BuildPrompt,
  listRules,
  listSkills,
  type RuleItem,
  type RuleScope,
  readRule,
  readSkill,
  type SkillItem,
  type SkillScope
} from "../library/rules.js"
import {
  listSkillInclusion,
  type SkillInclusionEntry,
  setSkillInclusion,
  skillAllowlist,
  skillsForRole
} from "../library/skill-inclusion.js"
import { findLane, lanesOf } from "../local/lane.js"
import { collectProblems, type Problem, type ProjectFile, readProjectFile } from "../problems/problems.js"
import { renderPrompt } from "../prompts/render.js"
import { Invalid, NotFound, RateLimited, type SpecSummary, type Tracker } from "../tracker.js"
import { readDecisions, updateDecisions } from "./decisions.js"
import { addWorktree, commitWip, conflictBranch, Git, gitIdentity, isAncestor, laneName, removeWorktree, unmergedFiles } from "./git.js"
import { buildEffectiveImage, effectiveImage, type ImageBuilt, type Images } from "./image.js"
import { instructionPrompt, instructionsFinding, previousAttempt } from "./prompts.js"
import { fetchBranch, githubRemote, push, pushWithLease, type Remote, remoteHead } from "./remote.js"
import {
  acquireLock,
  closeDeadLog,
  exportText,
  findRunDir,
  ignoreRunFiles,
  lastMerges,
  listRuns,
  liveLock,
  mergedCommits,
  type OutputSource,
  type RunHistory,
  type RunLock,
  RunLog,
  type RunSummary,
  readBlocks,
  readHistory,
  releaseLock,
  runIdOf,
  specLogDir
} from "./run-log.js"
import type { Sandbox, SandboxSession } from "./sandbox.js"
import { discardTakeOver, handBack, openTakeOver, TAKEN_OVER, type TakeOver, takenOver, takeOverContext } from "./takeover.js"

/** What the host hands in on `start`; the engine never reads the keychain or the environment. */
export interface Credentials {
  readonly claude?: string
  readonly github?: string
}

/** One block of a worker's agent or gate output (GLOSSARY: Worker output): never a `RunEvent`, never in `events.jsonl`. */
export type WorkerOutput = OutputBlock

export type { ImageBuilt, RunHistory, RunSummary, TakeOver }

export type Started = { readonly ok: true; readonly run: string } | { readonly ok: false; readonly reason: string }

/** What a project's Overview shows (spec #35, ticket #38): source and base, and every spec. */
export interface Overview {
  readonly source: ProjectConfig["source"]
  readonly base: string
  readonly specs: readonly OverviewSpec[]
}

/** A spec as the Overview and a spec tab show it (#47): with the lane its run takes, absent while two branches claim it. */
export interface OverviewSpec extends SpecSummary {
  readonly lane?: string
}

/** A fresh overview after the tracker reported a change, or the reason it couldn't be read, with the error's tag (e.g. `Unauthorized`). */
export type OverviewUpdate =
  | { readonly ok: true; readonly overview: Overview }
  | { readonly ok: false; readonly reason: string; readonly tag?: string }

/** How a run starts: the credentials it builds with, and whether it may notify (#54; on unless `false`). */
export interface StartOptions {
  readonly credentials: Credentials
  readonly notify?: boolean
}

export interface Engine {
  /** The dry-run: the next round's plan for the spec. Writes nothing. */
  plan(spec: number): Promise<RoundPlan>
  /** Starts a run on the spec's lane and returns its id, or refuses with a reason and touches nothing. */
  start(spec: number, options: StartOptions): Promise<Started>
  /** Puts a ticket a live run failed back in that run's frontier; it continues from its branch. Without a live run, the next `start` does that anyway. */
  retry(ticket: number): Promise<void>
  /** Deletes the ticket's `issue-<n>`, so the next build cuts it fresh from the lane tip; refuses while a worker builds it. */
  startOver(ticket: number): Promise<void>
  /** Stops the run at once: every worker is killed and its ticket failed as a `stopWorker` fails it, then the run ends as `stopped`. Refuses a run that isn't live. */
  stopRun(run: string): Promise<void>
  /** Stops one worker at once, its work kept as WIP on `issue-<n>` and its ticket released and failed; the run goes on. Nothing when no worker builds the ticket. */
  stopWorker(run: string, ticket: number): Promise<void>
  /**
   * "Take over in chat" (#64): stops the ticket's worker as `stopWorker` does, its ticket failed as
   * "taken over", then opens `issue-<n>` in the take-over worktree on the host, with the session's
   * first context. The ticket waits in the frontier while that worktree exists.
   */
  takeOver(spec: number, run: string, ticket: number): Promise<TakeOver>
  /** Commits the take-over's changes on `issue-<n>` with `message`, then removes its worktree; Retry takes it from there. */
  handBack(ticket: number, message: string): Promise<void>
  /** Removes the take-over worktree and its uncommitted changes, leaving `issue-<n>` as it was. */
  discardTakeOver(ticket: number): Promise<void>
  /**
   * Queues an instruction for the ticket's worker, delivered at its next step boundary: the
   * implementer's session is resumed with it before the merge, or a fix pass gets it as a finding.
   * Dropped with an `instruction.dropped` event when the worker finishes first or isn't running. Refuses a run that isn't live.
   */
  instruct(run: string, ticket: number, text: string): Promise<void>
  /** Builds the sandbox image from the effective Dockerfile (the project's, else the default), streaming the build's output. */
  buildImage(onOutput: (chunk: string) => void): Promise<ImageBuilt>
  /** The spec's lane's decisions, open and closed, in the order they were raised. */
  decisions(spec: number): Promise<readonly Decision[]>
  /**
   * Closes an open decision with a person's answer, signed with the host's git `user.name` and the
   * time; returns it closed. `NotFound` when the lane has no decision `id`, `Invalid` when it is already closed.
   */
  closeDecision(spec: number, id: number, answer: string): Promise<Decision>
  subscribe(onEvent: (event: RunEvent) => void): () => void
  subscribeOutput(onOutput: (output: WorkerOutput) => void): () => void
  /**
   * The run's events and output blocks written so far, read from its log folder (#51). A screen
   * subscribes, calls this, then skips every live event or block whose `seq` it already has.
   * `NotFound` when the spec's lane has no such run (run ids are only unique within a lane).
   */
  history(spec: number, run: string): Promise<RunHistory>
  /** The spec's lane's runs, newest first, read from their log folders (#51). */
  runs(spec: number): Promise<readonly RunSummary[]>
  /** Writes the run's events and output blocks, in `seq` order, as one text file at `path` (#51). `NotFound` when the spec's lane has no such run (run ids are only unique within a lane). */
  exportRun(spec: number, run: string, path: string): Promise<void>
  /** The project's source, base and specs, read from the tracker now. */
  overview(): Promise<Overview>
  /** The chips a chat message can carry: every spec with its tickets, the ADRs and the glossary (#60). */
  chipChoices(): Promise<ChipChoices>
  /** Each chip's content read now from the tracker or the project's files, for a chat message being sent (#60). */
  attachments(chips: readonly Chip[]): Promise<Attachment[]>
  /** A spec or ticket for the artifact panel, with the hash its source took (#61). */
  item(number: number): Promise<ItemView>
  /** Saves the panel's edit of a spec or ticket through the tracker, refused as a value when it changed since `hash` (#61). */
  saveItem(number: number, body: string, hash: string): Promise<SaveItemResult>
  /** "Mark ready-for-agent" (#84): adds the label through the tracker; `Invalid` for a closed ticket. */
  markReady(ticket: number): Promise<void>
  /** The Problems tab's list (#67): tracker diagnostics, Touches warnings, unfilled placeholders and each lane's red gate. */
  problems(): Promise<Problem[]>
  /** A project file for the artifact panel (#67), `path` relative to the root; `Invalid` outside the project. */
  projectFile(path: string): Promise<ProjectFile>
  /** The Library's knowledge (#71): the project's ADRs, glossary and docs and the user's global knowledge, with where it looked. */
  knowledge(): Promise<KnowledgeList>
  /** A listed knowledge document with an ADR's status, Cited by and glossary terms (#71); `Invalid` for anything not listed. */
  knowledgeDocument(scope: LibraryScope, path: string): Promise<KnowledgeDocument>
  /** The Library's rules (#72): what Claude Code always loads, the agent rules and the build prompts. */
  rules(): Promise<RuleItem[]>
  /** A listed rule's text and its hash (#73), the engine's default for a default build prompt (#72); `Invalid` for anything not listed. */
  ruleDocument(scope: RuleScope, path: string): Promise<{ content: string; hash: string }>
  /** The Library's skills and commands (#72): the project's, the user's and the plugins'. */
  skills(): Promise<SkillItem[]>
  /** A listed skill's text (#72); `Invalid` for anything not listed. */
  skillDocument(scope: SkillScope, path: string): Promise<{ content: string }>
  /** Saves a listed doc or rule to the working tree (#73), refused as a value when it changed since `hash`; never a skill or an engine default. */
  saveDocument(tab: EditableTab, scope: RuleScope, path: string, content: string, hash: string): Promise<SaveDocumentResult>
  /** "New" (#73): a doc or an agent rule, project or global, named `name`; answers where it is listed. */
  createDocument(scope: LibraryScope, kind: NewKind, name: string): Promise<DocumentRef>
  /** Deletes a listed doc or rule (#73), a Claude-loaded one too, and its inclusion; never a skill or a build prompt. */
  deleteDocument(tab: EditableTab, scope: RuleScope, path: string): Promise<void>
  /** "Customize" (#74): copies the engine's default build prompt into the project under its header; answers where it is listed. */
  customizePrompt(prompt: BuildPrompt): Promise<DocumentRef>
  /** "Compare with default" (#74): the current default and the project's copy, without its header. */
  compareWithDefault(prompt: BuildPrompt): Promise<PromptComparison>
  /** "Revert to default" (#74): deletes the project's copy of a build prompt. */
  revertPrompt(prompt: BuildPrompt): Promise<void>
  /** Watches the Library's folders while anyone is subscribed (#73): each change outside the app reaches subscribers. */
  subscribeLibrary(onChange: () => void): () => void
  /** Every knowledge document's and agent rule's inclusion and each role's Always tokens (#75), from the working tree. */
  inclusion(): Promise<InclusionView>
  /** Sets a listed document's or agent rule's inclusion (#75): `project.yaml` for the project's, `local.yaml` for a global one. */
  setInclusion(tab: InclusionTab, scope: LibraryScope, path: string, inclusion: Inclusion): Promise<void>
  /** Whether `.specwright/roles.md` differs from what the settings render and whether `CLAUDE.md` imports it (#79). */
  rolesMap(): Promise<RolesMapStatus>
  /** "Regenerate" (#79): writes `.specwright/roles.md` from the working tree's settings. */
  regenerateRolesMap(): Promise<void>
  /** "Add to CLAUDE.md" (#79): appends `@.specwright/roles.md` to the project's `CLAUDE.md`, creating it when absent, once. */
  addRolesImport(): Promise<void>
  /** Every document and agent rule with its inclusion and content (#77), from the working tree: what a chat session is given. */
  includedItems(): Promise<IncludedItem[]>
  /** Every listed skill's inclusion (#78), the default where `local.yaml` sets none. */
  skillInclusion(): Promise<SkillInclusionEntry[]>
  /** Includes a listed skill or not, and for which roles (#78), in `local.yaml`; the skill itself is never changed. */
  setSkillInclusion(scope: SkillScope, path: string, inclusion: Inclusion): Promise<void>
  /** The names of the skills included for any of `roles` (#78): a chat session's allowlist. */
  skillAllowlist(roles: readonly InclusionRole[]): Promise<string[]>
  /** Runs one of the chat agent's tracker tools over the tracker (ADR 0007, #62); a proposal in the answer is not published. */
  trackerTool(name: string, input: unknown): Promise<ToolAnswer>
  /** Publishes a proposal the human accepted through the tracker; an edit against `hash` when given (Overwrite). */
  publishProposal(proposal: Proposal, hash?: string): Promise<PublishResult>
  /**
   * Watches the tracker while anyone is subscribed: each change it reports (a file edited, an issue
   * updated on GitHub) reaches subscribers as the overview read again, in the order they were read.
   */
  subscribeOverview(onUpdate: (update: OverviewUpdate) => void): () => void
  /** Asks the tracker for changes now (window focus); see `Tracker.refresh`. */
  refresh(): Promise<void>
  /** Stops the tracker's polling until `resume` (a hidden window). */
  pause(): Promise<void>
  resume(): Promise<void>
}

export interface EngineOptions {
  /** The project's working tree. */
  readonly root: string
  readonly config: ProjectConfig
  readonly tracker: Tracker
  readonly sandbox: Sandbox
  /** Where the sandbox image is checked and built: `containerImages(config.sandbox)` in the app. */
  readonly images: Images
  readonly clock?: () => Date
  /** With `pr: github`, the URL the lane syncs from and pushes to; `https://github.com/<github.repo>.git` when absent. */
  readonly remote?: string
  /** With `pr: github`, the REST API root the lane's draft PR is opened through; GitHub.com's when absent. */
  readonly githubApi?: string
  /** The user's home folder, holding their global knowledge (#71); `os.homedir()` when absent. */
  readonly home?: string
}

export const COMPLETE = "<promise>COMPLETE</promise>"
export const BLOCKED = "<promise>BLOCKED</promise>"
/** Why a stopped worker's ticket failed. */
export const STOPPED = "stopped by user"
/** How many times a reviewer's session is resumed when its `<review>` block is missing or malformed. */
export const REVIEW_RETRIES = 2

const renderFinding = (f: Finding) => `- **${f.severity}** \`${f.where}\`: ${f.finding}\n  Source: ${f.source}`
const renderDecision = (d: Decision) =>
  `- ${d.raisedBy === "lane" ? "the lane" : `#${d.raisedBy}`} \`${d.where}\`: ${d.text}\n  Source: ${d.source}`

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The last part of a failing command's output, enough to see why without flooding an event or a comment. */
const tail = (text: string, max = 4000) => (text.length > max ? `…${text.slice(-max)}` : text)

/** `{{ISSUE}}` for a fixer that makes the lane-end gate green, not a ticket. */
const NO_TICKET = "(none: this pass makes a failing gate green, not a ticket)"

/** The lane's push failed: the run ends as `error`, its gated merges kept on the local lane for the next run to push. */
class PushFailed extends Error {}

interface GateRun {
  readonly passed: boolean
  /** The failing command and its output; empty when the gate passed. */
  readonly failure: string
}

export function createEngine(options: EngineOptions): Engine {
  const { root, config, tracker, sandbox, images } = options
  const clock = options.clock ?? (() => new Date())
  const home = options.home ?? homedir()
  const eventListeners = new Set<(event: RunEvent) => void>()
  const outputListeners = new Set<(output: WorkerOutput) => void>()

  const overviewListeners = new Set<(update: OverviewUpdate) => void>()
  /** The tracker's subscription while anyone listens for overviews. */
  let watching: Promise<() => void> | undefined
  const libraryListeners = new Set<() => void>()
  let libraryWatch: Promise<() => void> | undefined
  /** Reads run one after another, so an older read never lands after a newer one. */
  let overviewReads: Promise<void> = Promise.resolve()

  async function readOverview(): Promise<Overview> {
    const { value: specs } = await tracker.specs()
    // The lane is an optional field: a project whose branches can't be listed (not a git repo yet) keeps its spec list.
    const lanes = await lanesOf(root, specs, (s) => laneName(s.number, s.title)).catch(() => new Map<number, string | undefined>())
    return {
      source: config.source,
      base: config.base,
      specs: specs.map((s) => {
        const lane = lanes.get(s.number)
        return lane === undefined ? s : { ...s, lane }
      })
    }
  }

  function pushOverview(read: () => Promise<Overview>): void {
    overviewReads = overviewReads.then(async () => {
      const update: OverviewUpdate = await read().then(
        (overview) => ({ ok: true, overview }),
        (e: unknown) => {
          const tag = (e as { _tag?: unknown } | undefined)?._tag
          return { ok: false, reason: e instanceof Error ? e.message : String(e), ...(typeof tag === "string" ? { tag } : {}) }
        }
      )
      for (const l of overviewListeners) l(update)
    })
  }

  /** The live runs, for `retry`, `startOver`, the stops and `instruct`. */
  const live = new Map<string, Run>()

  const planFor = async (spec: number, skip: ReadonlySet<number>) => {
    const [{ value: tickets }, done, me, taken] = await Promise.all([
      tracker.tickets(spec),
      tracker.done(spec),
      tracker.me(),
      takenOver(root)
    ])
    // Another's ticket waits as `owned`; an unowned one is claimed when its worker starts.
    const { ready, waiting } = frontier({ tickets, done, me, skip, takenOver: taken })
    const plan = planRound({ ready, priorities: prioritize(tickets), maxParallel: config.build.maxParallel })
    return { plan, waiting }
  }

  /** A spec's tickets as its live run, else its latest run, leaves them. */
  const runState = async (spec: number) => {
    for (const r of live.values()) if (r.spec === spec) return { inProgress: new Set(r.workers.keys()), failed: new Set(r.failed) }
    const [latest] = await listRuns(root, spec)
    return { inProgress: new Set<number>(), failed: new Set(latest?.failed ?? []) }
  }

  const running = (spec: number, lock: RunLock) => `A run is already running on spec #${spec}'s lane (run ${lock.runId}, pid ${lock.pid}).`

  interface Go {
    readonly claude: string
    readonly env: Readonly<Record<string, string>>
    readonly title: string
    readonly image: string
  }

  /** Why `start` must refuse, before anything is written, or the claude credential, git identity and image it needs. */
  const refusal = async (spec: number, credentials: Credentials): Promise<{ refused: string } | Go> => {
    const lock = await liveLock(root, spec)
    if (lock) return { refused: running(spec, lock) }
    const [{ value: specItem }, me] = await Promise.all([tracker.spec(spec), tracker.me()])
    const owner = specItem.ticket.owner
    if (ownedByOther(owner, me)) return { refused: `Spec #${spec} is owned by ${owner}: only they can build its lane.` }
    if (!credentials.claude) return { refused: "No Claude credential: add one in Settings → Accounts." }
    if (config.pr === "github" && !credentials.github) {
      return { refused: "No GitHub account: add one in Settings → Accounts, or set pr: none." }
    }
    if (config.build.gates === NO_GATES) return { refused: `${NO_GATES}: set build.gates in .specwright/project.yaml.` }
    const { tag } = await effectiveImage(root, config)
    if (!(await images.exists(tag))) return { refused: `Sandbox image not built: ${tag}. Build the image, then start again.` }
    const identity = await gitIdentity(root)
    if (!identity.name) return { refused: "No git user.name: set it so the engine's and the agents' commits are signed." }
    return { claude: credentials.claude, env: identity.env, title: specItem.ticket.title, image: tag }
  }

  const start: Engine["start"] = async (spec, { credentials, notify = true }) => {
    let lane: string
    let go: Go
    let took: RunLock | undefined
    try {
      const checked = await refusal(spec, credentials)
      if ("refused" in checked) return { ok: false, reason: checked.refused }
      go = checked
      lane = (await findLane(root, spec)) ?? laneName(spec, checked.title)
    } catch (e) {
      return { ok: false, reason: why(e) }
    }

    const startedAt = clock()
    const run = runIdOf(startedAt)
    let log: RunLog
    try {
      await ignoreRunFiles(root)
      // The atomic write is the real check: another start may have passed `refusal` at the same time.
      const acquired = await acquireLock(root, spec, { runId: run, pid: process.pid, startedAt: startedAt.toISOString() })
      if ("held" in acquired) return { ok: false, reason: running(spec, acquired.held) }
      took = acquired.took
    } catch (e) {
      return { ok: false, reason: why(e) }
    }
    try {
      log = await RunLog.open(join(specLogDir(root, spec), run))
    } catch (e) {
      await releaseLock(root, spec, run).catch(() => undefined)
      return { ok: false, reason: why(e) }
    }
    // Written before it is sent, so a `history` read never misses what a subscriber already got.
    const emit = (event: RunEvent) => {
      const numbered = log.event(event)
      for (const listener of eventListeners) listener(numbered)
    }
    const output = (source: OutputSource) => (body: OutputBody) => {
      const block = log.output(run, clock().toISOString(), source, body)
      for (const listener of outputListeners) listener(block)
    }
    // `play` settles its own failures; a throw out of its cleanup must not become an unhandled rejection.
    let tail: Promise<unknown> = Promise.resolve()
    const onLane = <A>(body: () => Promise<A>): Promise<A> => {
      const next = tail.then(body)
      tail = next.catch(() => undefined)
      return next
    }
    const remote: Remote | undefined =
      config.pr === "github" && config.github
        ? { url: options.remote ?? githubRemote(config.github.repo), token: credentials.github }
        : undefined
    const pulls =
      config.pr === "github" && config.github && credentials.github
        ? githubPulls({
            repo: config.github.repo,
            token: credentials.github,
            ...(options.githubApi === undefined ? {} : { apiUrl: options.githubApi }),
            onWait: (until) => emit({ kind: "tracker.waiting", run, lane, at: clock().toISOString(), until })
          })
        : undefined
    const r: Run = {
      spec,
      notify,
      logDir: log.dir,
      pulls,
      lane,
      run,
      emit,
      output,
      env: go.env,
      claude: go.claude,
      image: go.image,
      failed: new Set(),
      workers: new Map(),
      onLane,
      remote,
      stop: new AbortController(),
      took
    }
    live.set(run, r)
    void play(r).catch(() => undefined)
    return { ok: true, run }
  }

  interface Run {
    readonly spec: number
    /** The starter's "Notify me" choice, written on `run.start` (#54). */
    readonly notify: boolean
    /** The run's log folder, where `pr-body.md` goes with `pr: none`. */
    readonly logDir: string
    /** The lane's draft PR on GitHub, with `pr: github`. */
    readonly pulls: PullRequests | undefined
    /** The lane's PR on GitHub once this run found or opened it; `run.finish` links it (#55). */
    pr?: string
    readonly lane: string
    readonly run: string
    readonly emit: (event: RunEvent) => void
    /** Writes and sends one block of worker output from `source`. */
    readonly output: (source: OutputSource) => (body: OutputBody) => void
    readonly env: Readonly<Record<string, string>>
    readonly claude: string
    /** Tickets failed this run: never dispatched again in it, unless retried. */
    readonly failed: Set<number>
    /** The workers building now, by ticket. */
    readonly workers: Map<number, Worker>
    /** Runs `body` once every earlier lane write has settled: the lane's worktree takes one writer at a time. */
    readonly onLane: <A>(body: () => Promise<A>) => Promise<A>
    /** Where the lane syncs from and pushes to with `pr: github`; `undefined` syncs with the local base branch. */
    readonly remote: Remote | undefined
    readonly image: string
    /** Aborted by `stopRun`: kills every agent and gate of the run. */
    readonly stop: AbortController
    /** The dead run's lock this run took over, to clean up after before anything else. */
    readonly took: RunLock | undefined
  }

  interface Worker {
    /** Aborted by `stopWorker` (or with the run's): kills this worker's agents and gates. */
    readonly stop: AbortController
    readonly signal: AbortSignal
    /** Instructions not yet delivered, oldest first. */
    readonly instructions: string[]
    /** Resolves once the worker has failed or merged and cleaned up its worktree. */
    readonly settled: Promise<void>
    /** Set once the worker failed its ticket as "taken over": `takeOver` opens a session only then. */
    takenOver: boolean
  }

  /** The log folder of `run` on the spec's lane; `NotFound` when it has none. */
  const runDir = async (spec: number, run: string): Promise<string> => {
    const dir = await findRunDir(root, spec, run)
    if (dir === undefined) throw new NotFound(`Spec #${spec}'s lane has no run ${run}.`)
    return dir
  }

  /** The text every `stop*` aborts with; a killed call rejects with it. */
  const stopped = () => new Error(STOPPED)
  /** What `takeOver` aborts a worker with: its ticket fails as "taken over". */
  class TakenOver extends Error {}

  /**
   * After a run that died: ends its log, then commits each leftover worktree's work as WIP on its
   * `issue-<n>` and discards it, and discards the lane's (whatever it held uncommitted was never gated).
   * Its tickets stay claimed and continue from their branches.
   */
  const recover = async (r: Run, dead: RunLock, laneTree: string) => {
    await closeDeadLog(root, r.spec, dead.runId, r.lane, clock().toISOString())
    const there = (path: string) =>
      access(path).then(
        () => true,
        () => false
      )
    const { value: tickets } = await tracker.tickets(r.spec)
    for (const { number: n } of tickets) {
      const tree = join(root, ".specwright", "worktrees", `issue-${n}`)
      if (!(await there(tree))) continue
      await commitWip(tree, `WIP: work left by run ${dead.runId}, which died (#${n})`, r.run)
      await removeWorktree(tree)
    }
    if (await there(laneTree)) {
      const git = new Git(laneTree)
      await git.exit(["rebase", "--abort"])
      await git.exit(["merge", "--abort"])
      await git.raw(["reset", "--hard"])
      await removeWorktree(laneTree)
    }
  }

  /**
   * A run that died after a `--no-ff` merge but before its gate finished left an ungated merge on the
   * lane. Takes the oldest such merge of the dead run (after its last `worker.merged`) back out, and what
   * followed it, with a revert commit; history keeps both.
   */
  const revertUngated = async (r: Run, dead: RunLock, laneTree: string) => {
    const merged = await mergedCommits(root, r.spec, dead.runId)
    const laneGit = new Git(laneTree)
    // Newest first, first-parent only: the lane's own line of merges.
    const log = await laneGit.raw([
      "log",
      "--first-parent",
      "-n",
      "500",
      "--format=%H%x1f%s%x1f%(trailers:key=Specwright-Run,valueonly,separator=%x2C)%x1e"
    ])
    let oldest: string | undefined
    for (const entry of log.split("\x1e")) {
      const [hash, subject, trailer] = entry.trim().split("\x1f")
      if (!hash) continue
      if (merged.has(hash)) break
      if (subject?.startsWith("Merge issue-") && trailer?.trim() === dead.runId) oldest = hash
    }
    if (oldest === undefined) return
    const parent = (await laneGit.raw(["rev-parse", `${oldest}^1`])).trim()
    await laneGit.raw(["read-tree", "-u", "--reset", parent])
    await laneGit.raw(["clean", "-fdq"])
    await laneGit.raw([
      "commit",
      "--allow-empty",
      "-m",
      `Revert ungated merge left by run ${dead.runId}, which died`,
      "-m",
      `Specwright-Run: ${r.run}`
    ])
  }

  /** A queued instruction reached the agent at `step`. */
  const delivered = (r: Run, ticket: number, text: string, step: "implement" | "merge") =>
    r.emit({ kind: "instruction.delivered", run: r.run, lane: r.lane, at: clock().toISOString(), ticket, text, step })

  const play = async (r: Run) => {
    const { spec, lane, run, emit, onLane, notify } = r
    const at = () => clock().toISOString()
    const common = () => ({ run, lane, at: at() })
    const git = new Git(root)
    const laneTree = join(root, ".specwright", "worktrees", lane)
    let laneBox: SandboxSession | undefined
    let finish: { reason: FinishReason; message?: string; until?: string } = { reason: "error", message: "The run ended unexpectedly." }
    try {
      emit({ kind: "run.start", ...common(), spec, notify })
      if (r.took) {
        emit({ kind: "lock.takeover", ...common(), previous: r.took.runId, pid: r.took.pid })
        await recover(r, r.took, laneTree)
      }
      if (!(await git.hasBranch(lane))) await git.raw(["branch", lane, config.base])
      await addWorktree(root, laneTree, lane)
      if (r.took) await revertUngated(r, r.took, laneTree)
      const synced = await syncLane(r, laneTree)
      if (synced.conflicted) {
        finish = {
          reason: "lane-conflict",
          message: `${config.base} conflicts with ${lane} in ${synced.conflicted.join(", ")}; the lane was left as it was. Resolve it, then start again.`
        }
        return
      }
      const published = { base: synced.base, laneEndRed: false }
      await closeUnpublished(r, laneTree)
      laneBox = withSkills(await sandbox.open({ worktree: laneTree, image: r.image, env: r.env, claude: r.claude }))
      const box = laneBox
      const laneStart = (await git.raw(["rev-parse", lane])).trim()
      const preflight = await runGate(box, gateCommands("merge", laneStart), gateOutput(r, undefined, undefined), r.stop.signal)
      emit({ kind: "gate.result", ...common(), gate: "preflight", passed: preflight.passed })
      if (!preflight.passed) {
        finish = { reason: "error", message: `The preflight gate is red on ${lane}; no ticket was dispatched.\n${preflight.failure}` }
        return
      }
      let merges = 0
      for (let round = 1; ; round++) {
        r.stop.signal.throwIfAborted()
        const { plan, waiting } = await planFor(spec, r.failed)
        // A stop that landed while the tracker answered must neither dispatch workers nor finish the run as idle.
        r.stop.signal.throwIfAborted()
        const going = plan.goes.map((g) => g.ticket)
        const ending = idleFinish({
          going: going.length,
          round,
          maxRounds: config.build.maxRounds,
          waiting: waiting.length,
          failed: r.failed.size
        })
        if (ending) {
          finish = { reason: ending }
          break
        }
        emit({ kind: "round.start", ...common(), round, tickets: going.map((t) => t.number) })
        // Every worker settles before the round ends, even when one throws past its own failure handling.
        const settled = await Promise.allSettled(going.map((t) => worker(r, t, laneTree, box)))
        const thrown = settled.find((s) => s.status === "rejected")
        if (thrown) throw thrown.reason
        merges += settled.filter((s) => s.status === "fulfilled" && s.value).length
        emit({ kind: "round.finish", ...common(), round })
        await onLane(() => publish(r, laneTree, published))
      }
      if (merges > 0) {
        r.stop.signal.throwIfAborted()
        const { value: specItem } = await tracker.spec(spec)
        published.laneEndRed = !(await gateWithFix(r, "lane-end", box, laneTree, r.stop.signal, {
          base: laneStart,
          ticket: undefined,
          issue: NO_TICKET,
          spec: specItem.body,
          fixedWhat: "lane-end"
        }))
      }
      await publish(r, laneTree, published)
    } catch (e) {
      finish = r.stop.signal.aborted
        ? { reason: "stopped" }
        : e instanceof RateLimited
          ? { reason: "rate-limited", message: e.message, until: e.until }
          : { reason: "error", message: why(e) || "error" }
    } finally {
      live.delete(run)
      await laneBox?.close().catch(() => undefined)
      await removeWorktree(laneTree).catch(() => undefined)
      try {
        emit({ kind: "run.finish", ...common(), ...finish, ...(r.pr === undefined ? {} : { pr: r.pr }) })
      } finally {
        await releaseLock(root, spec, run).catch(() => undefined)
      }
    }
  }

  /** Builds one ticket on `issue-<n>` and merges it into the lane; on failure, says why on the ticket and keeps the branch. Whether it merged. */
  const worker = async (r: Run, ticket: Ticket, laneTree: string, laneBox: SandboxSession): Promise<boolean> => {
    const { run, lane, emit, onLane } = r
    const n = ticket.number
    const common = () => ({ run, lane, at: clock().toISOString(), ticket: n })
    const step = async <A>(name: "implement" | "review" | "fix" | "merge", body: () => Promise<A>) => {
      emit({ kind: "step.start", ...common(), step: name })
      const a = await body()
      emit({ kind: "step.finish", ...common(), step: name })
      return a
    }
    const branch = `issue-${n}`
    /** Failed (GLOSSARY): open, still `ready-for-agent` and claimed, its branch the next run's resume point. */
    const fail = async (reason: string, kept = `Its work is kept on \`${branch}\`; the next run continues from there.`) => {
      r.failed.add(n)
      emit({ kind: "worker.failed", ...common(), reason })
      const text = kept ? `Run ${run} did not land this ticket: ${reason}\n\n${kept}` : `Run ${run} did not land this ticket: ${reason}`
      // The failure stands even when the comment can't be written; the event already says why.
      await onLane(() => tracker.comment(n, text, { worktree: laneTree, run })).catch(() => undefined)
    }
    const tree = join(root, ".specwright", "worktrees", branch)
    const laneGit = new Git(laneTree)
    const stop = new AbortController()
    let settle = () => {}
    const settled = new Promise<void>((resolve) => {
      settle = resolve
    })
    const w: Worker = { stop, signal: AbortSignal.any([r.stop.signal, stop.signal]), instructions: [], settled, takenOver: false }
    r.workers.set(n, w)
    emit({ kind: "worker.start", ...common() })
    let box: SandboxSession | undefined
    let treeAdded = false
    let merged = false
    let landedLocally = false
    try {
      const previous = (await new Git(root).hasBranch(branch)) ? undefined : await conflictBranch(root, n)
      await tracker.claim(n)
      await onLane(() => addWorktree(root, tree, branch, lane))
      treeAdded = true
      const opened = withSkills(await sandbox.open({ worktree: tree, image: r.image, env: r.env, claude: r.claude }))
      box = opened
      const [{ value: item }, { value: specItem }] = await Promise.all([tracker.item(n), tracker.spec(r.spec)])
      const work = { n, branch, issue: item.body, spec: specItem.body }
      let failure = await implement(r, w, work, opened, step, laneGit, previous)
      if (failure === undefined) failure = await reviewAndFix(r, w, work, tree, opened, step, laneGit)
      if (failure === undefined) {
        const result = await onLane(() => mergeIntoLane(r, w, work, tree, laneTree, laneBox, step))
        merged = result.merged
        if ("conflicted" in result) {
          // Sets the conflicting branch aside, then fails the ticket with the files in its comment. A failed rename fails the ticket as an error instead.
          await removeWorktree(tree)
          treeAdded = false
          await onLane(() => new Git(root).raw(["branch", "-m", branch, `${branch}-conflict-${run}`]))
          const reason = `${branch} conflicts with ${lane}'s tip in ${result.conflicted.join(", ")}. Its work is kept on ${branch}-conflict-${run}; the next run cuts ${branch} again from ${lane}.`
          await fail(reason, "")
          return false
        }
        failure = result.failure
      }
      if (failure !== undefined) await fail(failure)
    } catch (e) {
      // Gated and merged, but not on the remote: the run ends, and the next start pushes and closes it.
      if (e instanceof PushFailed) landedLocally = true
      if (merged || landedLocally) throw e
      if (w.signal.aborted) {
        // Stopped (GLOSSARY: Failed): the killed agent's work survives as WIP, and the ticket is let go.
        const reason = w.signal.reason instanceof TakenOver ? TAKEN_OVER : STOPPED
        let saved = true
        if (treeAdded) {
          saved = await commitWip(tree, `WIP: ${reason} (#${n})`, run).then(
            () => true,
            () => false
          )
          // Without its WIP commit the worktree is the only copy of the work: leave it, `finally` must not remove it.
          if (!saved) treeAdded = false
        }
        await tracker.release(n).catch(() => undefined)
        if (reason === TAKEN_OVER && saved) w.takenOver = true
        await fail(
          saved ? reason : `${reason}. Its uncommitted work could not be committed and was not saved on ${branch}; it is left in ${tree}.`
        )
      } else await fail(why(e) || "The worker failed unexpectedly.")
    } finally {
      r.workers.delete(n)
      for (const text of w.instructions.splice(0)) emit({ kind: "instruction.dropped", ...common(), text })
      await box?.close().catch(() => undefined)
      if (treeAdded) await removeWorktree(tree).catch(() => undefined)
      if (merged || landedLocally) await onLane(() => new Git(root).raw(["branch", "-D", branch])).catch(() => undefined)
      settle()
    }
    return merged
  }

  /**
   * A worker's sandbox whose every agent call is given the user's skills included for its role, as
   * the working tree's `local.yaml` sets them now (#78); the project's come with the repo.
   */
  const withSkills = (box: SandboxSession): SandboxSession => ({
    agent: async (request) => box.agent({ ...request, skills: await skillsForRole({ root, home }, request.role) }),
    exec: (...args) => box.exec(...args),
    close: () => box.close()
  })

  /**
   * The Library's items a build role gets for the ticket, its body and its spec's the text they
   * are matched in, with the working tree's settings as they are now (ADR 0008, #76).
   */
  const knowledgeFor = (role: AgentRole, work: { readonly issue: string; readonly spec: string }) =>
    includedFor({ root, home, paths: config.paths }, role, `${work.issue}\n\n${work.spec}`)

  type Step = <A>(name: "implement" | "review" | "fix" | "merge", body: () => Promise<A>) => Promise<A>

  /** The ticket a worker builds: its number, branch, and the bodies its prompts quote. */
  interface Work {
    readonly n: number
    readonly branch: string
    readonly issue: string
    readonly spec: string
  }

  /** Runs the implementer on the ticket's branch; the reason it failed, or nothing when it committed work. */
  const implement = async (
    r: Run,
    w: Worker,
    work: Work,
    box: SandboxSession,
    step: Step,
    laneGit: Git,
    previous: string | undefined
  ): Promise<string | undefined> => {
    const { n, branch } = work
    let implemented = await step("implement", async () => {
      const commits = (await laneGit.raw(["log", `${r.lane}..${branch}`, "--format=%h %s"])).trim() || "(none: a fresh start)"
      const prompt = await renderPrompt(root, config, {
        role: "implementer",
        issue: work.issue,
        spec: work.spec,
        branch,
        base: r.lane,
        commits,
        knowledge: await knowledgeFor("implementer", work)
      })
      return box.agent({
        role: "implementer",
        agent: config.agents.implementer,
        prompt: previous === undefined ? prompt.text : `${prompt.text.trimEnd()}${previousAttempt({ base: r.lane, previous })}`,
        signals: [COMPLETE, BLOCKED],
        onOutput: r.output({ ticket: n, role: "implementer", step: "implement" }),
        signal: w.signal
      })
    })
    // The step boundary before the merge: instructions sent meanwhile resume the implementer's session.
    while (w.instructions.length > 0 && implemented.session !== undefined) {
      const session = implemented.session
      const instructions = w.instructions.splice(0)
      for (const text of instructions) delivered(r, n, text, "implement")
      implemented = await step("implement", () =>
        box.agent({
          role: "implementer",
          agent: config.agents.implementer,
          prompt: instructionPrompt({ instructions, complete: COMPLETE, blocked: BLOCKED }),
          signals: [COMPLETE, BLOCKED],
          onOutput: r.output({ ticket: n, role: "implementer", step: "implement" }),
          resume: session,
          signal: w.signal
        })
      )
    }
    if (implemented.signal === BLOCKED) {
      const said = implemented.output.slice(implemented.output.lastIndexOf(BLOCKED) + BLOCKED.length).trim()
      return said ? `The implementer is blocked: ${said}` : "The implementer is blocked and gave no reason."
    }
    if (implemented.signal !== COMPLETE) return "The implementer did not finish."
    const ahead = Number((await laneGit.raw(["rev-list", "--count", `${r.lane}..${branch}`])).trim())
    return ahead === 0 ? "The implementer made no commits." : undefined
  }

  /**
   * Reviews the implemented branch; hard or judgement findings get one fix pass on `issue-<n>`, its
   * leftovers committed. The reason it failed, or nothing when the branch is ready to merge.
   */
  const reviewAndFix = async (
    r: Run,
    w: Worker,
    work: Work,
    tree: string,
    box: SandboxSession,
    step: Step,
    laneGit: Git
  ): Promise<string | undefined> => {
    const { n, branch } = work
    const reviewed = await step("review", () => review(r, n, { issue: work.issue, spec: work.spec, base: r.lane }, box, w.signal))
    if ("error" in reviewed) return reviewed.error
    if (!needsFix(reviewed.findings)) return undefined
    await step("fix", async () => {
      const commits = await laneGit.raw(["log", `${r.lane}..${branch}`, "--format=%h %s%n%b"])
      const prompt = await renderPrompt(root, config, {
        role: "fixer",
        issue: work.issue,
        spec: work.spec,
        branch,
        base: r.lane,
        commits,
        findings: reviewed.findings.map(renderFinding).join("\n"),
        knowledge: await knowledgeFor("fixer", work)
      })
      await box.agent({
        role: "fixer",
        agent: config.agents.fixer,
        prompt: prompt.text,
        signals: [COMPLETE],
        onOutput: r.output({ ticket: n, role: "fixer", step: "fix" }),
        signal: w.signal
      })
      await commitLeftovers(tree, `Commit the fix pass's uncommitted work on ${branch}`, r.run)
    })
    return undefined
  }

  /**
   * Rebases the ticket's branch onto the lane tip, merges it into the lane and gates it, with one fix
   * pass for a red gate (call inside `onLane`). `merged` once the ticket is closed on the lane; the
   * conflicted files when the rebase or merge conflicts.
   */
  const mergeIntoLane = async (
    r: Run,
    w: Worker,
    work: Work,
    tree: string,
    laneTree: string,
    laneBox: SandboxSession,
    step: Step
  ): Promise<{ merged: boolean; failure?: string } | { merged: false; conflicted: string[] }> => {
    const { run, lane, emit } = r
    const { n, branch } = work
    const laneGit = new Git(laneTree)
    w.signal.throwIfAborted()
    const before = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
    const mergedOk = await step("merge", async (): Promise<true | { conflicted: string[] }> => {
      // Onto the lane tip first, so the merge below only ever adds the ticket's own commits.
      const rebased = await settle(tree, ["rebase", lane], ["rebase", "--abort"])
      if (rebased !== true) return rebased
      return settle(
        laneTree,
        ["merge", "--no-ff", "-m", `Merge ${branch} into ${lane}`, "-m", `Specwright-Run: ${run}`, branch],
        ["merge", "--abort"]
      )
    })
    if (mergedOk !== true) return { merged: false, conflicted: mergedOk.conflicted }

    /** Back to the lane before the merge, the fix pass's commits included; history keeps both. */
    const revert = async (why: string) => {
      await laneGit.raw(["read-tree", "-u", "--reset", before])
      await laneGit.raw(["clean", "-fdq"])
      await laneGit.raw(["commit", "-m", `Revert merge of ${branch}: ${why}`, "-m", `Specwright-Run: ${run}`])
    }
    let passed: boolean
    try {
      passed = await gateWithFix(r, "merge", laneBox, laneTree, w.signal, {
        base: before,
        ticket: n,
        issue: work.issue,
        spec: work.spec,
        fixedWhat: `merge of ${branch}`,
        takeInstructions: () => w.instructions.splice(0)
      })
    } catch (e) {
      // A stop mid-gate leaves an ungated merge on the lane: take it back out.
      if (w.signal.aborted) await revert(STOPPED)
      throw e
    }
    if (!passed) {
      await revert("the merge gate failed")
      return { merged: false, failure: "The merge gate failed, and stayed red after a fix pass." }
    }
    const commit = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
    emit({ kind: "worker.merged", run, lane, at: clock().toISOString(), ticket: n, commit })
    await pushLane(r, laneTree)
    await closeMerged(r, n, laneTree, commit)
    return { merged: true }
  }

  /** With `pr: github`, pushes the lane to the remote (no force: a lane that moved there refuses). A failure is `PushFailed`. */
  const pushLane = async (r: Run, laneTree: string) => {
    if (!r.remote) return
    await push(laneTree, r.remote, r.lane).catch((e: unknown) => {
      throw new PushFailed(`Pushing ${r.lane} failed; its commits stay on the local lane and the next run pushes them. ${why(e)}`)
    })
  }

  /** Closes a ticket whose merge is on the lane; with `pr: github` the merge is pushed by now, and the issue says where it went first. */
  const closeMerged = async (r: Run, n: number, laneTree: string, commit: string) => {
    const target = { worktree: laneTree, run: r.run }
    if (r.remote)
      await tracker.comment(n, `Run ${r.run} merged this ticket into \`${r.lane}\` (${commit.slice(0, 7)}) and pushed it.`, target)
    await tracker.close(n, target)
  }

  /**
   * The tickets an earlier run merged and gated but never closed, because its push or close failed or it
   * died first: with `pr: github` the lane is pushed, then each is commented on and closed. A ticket counts
   * when it is still open and its last worker event, over every earlier run, is `worker.merged`.
   */
  const closeUnpublished = async (r: Run, laneTree: string) => {
    const last = await lastMerges(root, r.spec)
    const { value: tickets } = await tracker.tickets(r.spec)
    const done = await tracker.done(r.spec)
    const left = tickets.filter((t) => !done.has(t.number) && last.has(t.number))
    if (left.length === 0) return
    await pushLane(r, laneTree)
    for (const t of left) await closeMerged(r, t.number, laneTree, last.get(t.number) ?? "")
  }

  /**
   * Once the lane holds a merged ticket: with `pr: github`, pushes it and opens its draft PR, or
   * refreshes the loop's part of the open one, keeping the text above it; with `pr: none`, writes the
   * same body to the run's `pr-body.md`.
   */
  const publish = async (r: Run, laneTree: string, at: { readonly base: string; readonly laneEndRed: boolean }) => {
    const [{ value: specItem }, { value: tickets }, done, decisions] = await Promise.all([
      tracker.spec(r.spec),
      tracker.tickets(r.spec),
      tracker.done(r.spec),
      readDecisions(root, r.spec)
    ])
    const open = r.pulls ? await r.pulls.open(r.lane) : undefined
    // The tickets this lane merged, from its `Merge issue-<n> into <lane>` commits, and still closed (a reverted merge is not).
    const laneGit = new Git(laneTree)
    const subjects = await laneGit.raw(["log", "--first-parent", "--merges", "--format=%s"])
    const merged = new Set([...subjects.matchAll(/^Merge issue-(\d+) into /gm)].map((m) => Number(m[1])).filter((n) => done.has(n)))
    if (open === undefined && merged.size === 0) return
    const log = await laneGit.raw(["log", "--no-merges", "--format=%h%x1f%s%x1f%B%x1e", `${at.base}..HEAD`])
    const commits: LaneCommit[] = log.split("\x1e").flatMap((entry) => {
      const [hash, subject, body] = entry.trim().split("\x1f")
      return hash ? [{ hash, subject: subject ?? "", body: body ?? "" }] : []
    })
    const part = loopPart({
      spec: { number: r.spec, title: specItem.ticket.title },
      tickets: tickets.map((t) => ({ number: t.number, title: t.title, closed: done.has(t.number), merged: merged.has(t.number) })),
      decisions,
      unverified: unverifiedNotes(commits),
      laneEndRed: at.laneEndRed
    })
    if (!r.pulls) {
      await writeFile(join(r.logDir, "pr-body.md"), part)
      return
    }
    if (open) await r.pulls.update(open.number, withLoopPart(open.body, part))
    const number = open ? open.number : await r.pulls.create({ title: specItem.ticket.title, head: r.lane, base: config.base, body: part })
    if (config.github) r.pr = `https://github.com/${config.github.repo}/pull/${number}`
  }

  /** Runs a merge or rebase in `dir`: `true`, or the conflicted files once `abort` put things back. Any other failure throws, after the abort. */
  const settle = async (dir: string, args: readonly string[], abort: readonly string[]): Promise<true | { conflicted: string[] }> => {
    const git = new Git(dir)
    const done = await git.exit(args)
    if (done.code === 0) return true
    const conflicted = await unmergedFiles(dir).catch(() => [])
    await git.exit(abort)
    if (conflicted.length === 0) throw new Error(`git ${args[0]} failed: ${tail(done.output.trim(), 2000)}`)
    return { conflicted }
  }

  /**
   * At the run's start only, brings the base into the lane by `build.sync`: `merge` with `--no-ff`,
   * `rebase` with `--rebase-merges` and, when the remote has the lane, a `--force-with-lease` push
   * (a lost lease throws, ending the run as `error`). The conflicted files when the base conflicts,
   * the lane left as it was.
   */
  const syncLane = async (r: Run, laneTree: string): Promise<{ readonly base: string; readonly conflicted?: string[] }> => {
    const base = r.remote ? await fetchBranch(laneTree, r.remote, config.base) : config.base
    const synced = { base: (await new Git(laneTree).raw(["rev-parse", base])).trim() }
    const conflicted = await syncOnto(r, laneTree, base)
    return conflicted ? { ...synced, conflicted } : synced
  }

  /** `syncLane`'s merge or rebase onto `base`: the conflicted files, or nothing once the lane holds it. */
  const syncOnto = async (r: Run, laneTree: string, base: string): Promise<string[] | undefined> => {
    if (await isAncestor(laneTree, base, "HEAD")) return undefined
    if (config.build.sync === "merge") {
      const merged = await settle(
        laneTree,
        ["merge", "--no-ff", "-m", `Merge ${config.base} into ${r.lane}`, "-m", `Specwright-Run: ${r.run}`, base],
        ["merge", "--abort"]
      )
      return merged === true ? undefined : merged.conflicted
    }
    const leased = r.remote ? await remoteHead(laneTree, r.remote, r.lane) : undefined
    if (r.remote && leased) {
      // The lease is the remote's tip, so commits this lane never had must stop the run here, or the push would overwrite them.
      await fetchBranch(laneTree, r.remote, r.lane)
      if (!(await isAncestor(laneTree, leased, "HEAD"))) {
        throw new Error(`${r.lane} on the remote has commits this lane does not have; not rebasing over them.`)
      }
    }
    const rebased = await settle(laneTree, ["rebase", "--quiet", "--rebase-merges", base], ["rebase", "--abort"])
    if (rebased !== true) return rebased.conflicted
    if (r.remote && leased) {
      await pushWithLease(laneTree, r.remote, r.lane, leased).catch((e: unknown) => {
        throw new Error(`Pushing ${r.lane} after the rebase onto ${config.base} lost its lease: ${why(e)}`)
      })
    }
    return undefined
  }

  /** `build.install`, then the gate's commands with `{base}` set to `base`. Preflight is the merge gate. */
  const gateCommands = (gate: "merge" | "lane-end", base: string): string[] => {
    const gates = config.build.gates
    if (gates === NO_GATES) return []
    const commands = gate === "merge" ? gates.merge : gates.laneEnd
    return [...config.build.install, ...commands.map((c) => c.replaceAll("{base}", base))]
  }

  /** A gate's terminal output as `gate-output` blocks of `ticket` (absent for a lane gate) in `step`. */
  const gateOutput = (r: Run, ticket: number | undefined, step: "merge" | undefined) => {
    const write = r.output({ ticket, role: "gate", step })
    return (chunk: string) => write({ kind: "gate-output", chunk })
  }

  /** Runs `commands` in order; red on the first that fails, with its output. */
  const runGate = async (
    box: SandboxSession,
    commands: readonly string[],
    onOutput: (chunk: string) => void,
    signal: AbortSignal
  ): Promise<GateRun> => {
    if (config.build.gates === NO_GATES) return { passed: false, failure: NO_GATES }
    for (const command of commands) {
      onOutput(`$ ${command}\n`)
      const result = await box.exec(command, onOutput, signal)
      if (result.exitCode !== 0) {
        return { passed: false, failure: `\`${command}\` failed (exit ${result.exitCode}):\n${tail(`${result.stdout}${result.stderr}`)}` }
      }
    }
    return { passed: true, failure: "" }
  }

  /**
   * A merge or lane-end gate on the lane: red gets one fix pass in the lane's sandbox, then the gate
   * again. Emits the final `gate.result` and returns whether it passed.
   */
  const gateWithFix = async (
    r: Run,
    gate: Exclude<Gate, "preflight">,
    box: SandboxSession,
    laneTree: string,
    signal: AbortSignal,
    work: {
      base: string
      ticket: number | undefined
      issue: string
      spec: string
      fixedWhat: string
      /** Takes the worker's queued instructions: a fix pass gets them as extra findings. */
      takeInstructions?: () => string[]
    }
  ): Promise<boolean> => {
    const commands = gateCommands(gate, work.base)
    // A merge gate runs in its ticket's merge step; the lane-end gate in no step, its fix pass in `fix`.
    const step = gate === "merge" ? "merge" : undefined
    const onGate = gateOutput(r, work.ticket, step)
    let result = await runGate(box, commands, onGate, signal)
    if (!result.passed) {
      const taken = work.takeInstructions?.() ?? []
      const { ticket } = work
      if (ticket !== undefined) for (const text of taken) delivered(r, ticket, text, "merge")
      const asked = instructionsFinding(taken)
      await fixPass(r, box, laneTree, signal, step ?? "fix", {
        ...work,
        findings: `The ${gate} gate fails after the ${work.fixedWhat}:\n\n${result.failure}${asked}`
      })
      result = await runGate(box, commands, onGate, signal)
    }
    r.emit({ kind: "gate.result", run: r.run, lane: r.lane, at: clock().toISOString(), gate, passed: result.passed })
    return result.passed
  }

  /** One fixer turn on the lane, its leftovers committed so the gate sees and the lane keeps exactly what it changed. */
  const fixPass = async (
    r: Run,
    box: SandboxSession,
    laneTree: string,
    signal: AbortSignal,
    step: "merge" | "fix",
    work: { base: string; ticket: number | undefined; issue: string; spec: string; findings: string }
  ) => {
    const git = new Git(laneTree)
    const commits = (await git.raw(["log", "--format=%h %s", `${work.base}..HEAD`])).trim() || "(none)"
    const prompt = await renderPrompt(root, config, {
      role: "fixer",
      issue: work.issue,
      spec: work.spec,
      branch: r.lane,
      base: r.lane,
      gateBase: work.base,
      commits,
      findings: work.findings,
      knowledge: await knowledgeFor("fixer", work)
    })
    await box.agent({
      role: "fixer",
      agent: config.agents.fixer,
      prompt: prompt.text,
      signals: [],
      onOutput: r.output({ ticket: work.ticket, role: "fixer", step }),
      signal
    })
    if ((await git.raw(["status", "--porcelain"])).trim() !== "") {
      await git.raw(["add", "-A"])
      await git.raw(["commit", "-m", "Commit the fix pass's uncommitted changes", "-m", `Specwright-Run: ${r.run}`])
    }
  }

  /**
   * The reviewer reads the ticket's change and ends on a `<review>` block. A missing or malformed
   * block resumes its session with why, up to REVIEW_RETRIES times; still unreadable, the ticket
   * fails rather than merging unreviewed. Its decision findings are recorded on the lane and raised.
   */
  const review = async (
    r: Run,
    n: number,
    work: { readonly issue: string; readonly spec: string; readonly base: string },
    box: SandboxSession,
    signal: AbortSignal
  ): Promise<{ readonly findings: readonly Finding[] } | { readonly error: string }> => {
    const others = (await readDecisions(root, r.spec)).filter((d) => isOpen(d) && d.raisedBy !== n)
    const prompt = await renderPrompt(root, config, {
      role: "reviewer",
      ...work,
      decisions: others.map(renderDecision).join("\n") || "None yet.",
      knowledge: await knowledgeFor("reviewer", work)
    })
    const ask = (text: string, resume?: string) =>
      box.agent({
        role: "reviewer",
        agent: config.agents.reviewer,
        prompt: text,
        signals: [COMPLETE],
        onOutput: r.output({ ticket: n, role: "reviewer", step: "review" }),
        resume,
        signal
      })
    let answer = await ask(prompt.text)
    let parsed = parseReview(answer.output)
    let retries = 0
    while ("error" in parsed && retries < REVIEW_RETRIES && answer.session) {
      retries++
      answer = await ask(
        `The orchestrator could not read your review: ${parsed.error}. Change no file. Re-emit only the <review> block the prompt describes, then ${COMPLETE}.`,
        answer.session
      )
      parsed = parseReview(answer.output)
    }
    if ("error" in parsed) {
      const why = answer.session ? `after ${retries} retries` : "and its session was not available to resume"
      return { error: `The reviewer gave no readable review ${why}: ${parsed.error}.` }
    }
    const { findings } = parsed
    const raised = await updateDecisions(root, r.spec, (existing) => {
      const next = raiseDecisions(existing, { raisedBy: n, run: r.run, findings })
      return { decisions: next.decisions, result: next.raised }
    })
    for (const d of raised)
      r.emit({ kind: "decision.raised", run: r.run, lane: r.lane, at: clock().toISOString(), ticket: n, text: d.text })
    return { findings }
  }

  /** Commits what an agent left uncommitted in `tree`, so removing the worktree loses nothing. */
  const commitLeftovers = async (tree: string, subject: string, run: string) => {
    const git = new Git(tree)
    if (!(await git.raw(["status", "--porcelain"])).trim()) return
    await git.raw(["add", "-A"])
    await git.raw(["commit", "-m", subject, "-m", `Specwright-Run: ${run}`])
  }

  const liveRun = (run: string): Run => {
    const r = live.get(run)
    if (!r) throw new Error(`No run ${run} is live.`)
    return r
  }

  return {
    plan: async (spec) => {
      const { plan, waiting } = await planFor(spec, new Set())
      return { ...plan, waiting }
    },
    start,
    async retry(ticket) {
      for (const run of live.values()) run.failed.delete(ticket)
    },
    async startOver(ticket) {
      if ([...live.values()].some((run) => run.workers.has(ticket))) {
        throw new Error(`A worker is building #${ticket}: stop it before starting over.`)
      }
      const git = new Git(root)
      if (await git.hasBranch(`issue-${ticket}`)) await git.raw(["branch", "-D", `issue-${ticket}`])
      for (const run of live.values()) run.failed.delete(ticket)
    },
    async stopRun(run) {
      const r = liveRun(run)
      r.stop.abort(stopped())
    },
    async stopWorker(run, ticket) {
      liveRun(run).workers.get(ticket)?.stop.abort(stopped())
    },
    async takeOver(spec, run, ticket) {
      const w = live.get(run)?.workers.get(ticket)
      if (!w) throw new Invalid(`#${ticket} has no worker in run ${run}: it can't be taken over.`)
      w.stop.abort(new TakenOver(TAKEN_OVER))
      await w.settled
      if (!w.takenOver) throw new Invalid(`#${ticket} was not stopped as taken over (its worker was merging or finished first).`)
      const [{ value: item }, { value: specItem }] = await Promise.all([tracker.item(ticket), tracker.spec(spec)])
      const lane = laneName(spec, specItem.ticket.title)
      const opened = await openTakeOver(root, ticket, lane)
      const diff = await new Git(root).raw(["diff", `${lane}...${opened.branch}`]).catch(() => "")
      const dir = await findRunDir(root, spec, run)
      const blocks = dir === undefined ? [] : (await readBlocks(dir)).filter((b) => b.ticket === ticket)
      const context = takeOverContext({ ticket, ...opened, lane, issue: item.body, spec: specItem.body, diff, blocks })
      return { ticket, ...opened, context }
    },
    handBack: (ticket, message) => handBack(root, ticket, message),
    discardTakeOver: (ticket) => discardTakeOver(root, ticket),
    async instruct(run, ticket, text) {
      if (text.trim() === "") throw new Error("An instruction needs some text.")
      const r = liveRun(run)
      const w = r.workers.get(ticket)
      if (w && !w.signal.aborted) w.instructions.push(text)
      else r.emit({ kind: "instruction.dropped", run, lane: r.lane, at: clock().toISOString(), ticket, text })
    },
    buildImage: (onOutput) => buildEffectiveImage(root, config, images, onOutput),
    decisions: (spec) => readDecisions(root, spec),
    async closeDecision(spec, id, answer) {
      const { name } = await gitIdentity(root)
      if (!name) throw new Invalid("No git user.name: set it so a closed decision says who answered it.")
      const closed = { by: name, answer, at: clock().toISOString() }
      return updateDecisions(root, spec, (decisions) => {
        const after = closeDecision(decisions, id, closed)
        if ("error" in after) {
          throw after.error === "not-found"
            ? new NotFound(`Spec #${spec}'s lane has no decision ${id}.`)
            : new Invalid(`Decision ${id} on spec #${spec}'s lane is already closed.`)
        }
        return { decisions: after.decisions, result: after.closed }
      })
    },
    async history(spec, run) {
      return readHistory(await runDir(spec, run))
    },
    runs: (spec) => listRuns(root, spec),
    async exportRun(spec, run, path) {
      await writeFile(path, exportText(await readHistory(await runDir(spec, run))))
    },
    subscribe(onEvent) {
      eventListeners.add(onEvent)
      return () => eventListeners.delete(onEvent)
    },
    subscribeOutput(onOutput) {
      outputListeners.add(onOutput)
      return () => outputListeners.delete(onOutput)
    },
    overview: readOverview,
    chipChoices: () => chipChoices({ tracker, root, runState }),
    attachments: (chips) => readAttachments(chips, { tracker, root }),
    item: (number) => readItem(tracker, number),
    saveItem: (number, body, hash) => saveItem(tracker, number, body, hash),
    markReady: (ticket) => markReady(tracker, ticket),
    problems: () => collectProblems({ root, home, config, tracker }),
    projectFile: (path) => readProjectFile(root, path),
    knowledge: () => listKnowledge({ root, home, paths: config.paths }),
    knowledgeDocument: (scope, path) => readKnowledge({ root, home, paths: config.paths, tracker }, scope, path),
    rules: () => listRules({ root, home }),
    ruleDocument: (scope, path) => readRule({ root, home }, scope, path),
    skills: () => listSkills({ root, home }),
    skillDocument: (scope, path) => readSkill({ root, home }, scope, path),
    saveDocument: (tab, scope, path, content, hash) => saveDocument({ root, home, paths: config.paths }, tab, scope, path, content, hash),
    createDocument: (scope, kind, name) => createDocument({ root, home, paths: config.paths }, scope, kind, name),
    deleteDocument: (tab, scope, path) => deleteDocument({ root, home, paths: config.paths }, tab, scope, path),
    customizePrompt: (prompt) => customizePrompt(root, prompt),
    compareWithDefault: (prompt) => compareWithDefault(root, prompt),
    revertPrompt: (prompt) => revertPrompt(root, prompt),
    subscribeLibrary(onChange) {
      libraryListeners.add(onChange)
      if (!libraryWatch) {
        const started = watchLibrary({ root, home, paths: config.paths }, () => {
          for (const l of libraryListeners) l()
        })
        libraryWatch = started
        // A folder that can't be watched leaves the Library without live refresh; reads still work.
        started.catch(() => {
          if (libraryWatch === started) libraryWatch = undefined
        })
      }
      return () => {
        libraryListeners.delete(onChange)
        if (libraryListeners.size > 0 || !libraryWatch) return
        const stopping = libraryWatch
        libraryWatch = undefined
        stopping.then(
          (stop) => stop(),
          () => {}
        )
      }
    },
    inclusion: () => listInclusion({ root, home, paths: config.paths }),
    setInclusion: (tab, scope, path, inclusion) =>
      setInclusionAndRegenerate({ root, home, paths: config.paths }, tab, scope, path, inclusion),
    rolesMap: () => rolesMap({ root, home, paths: config.paths }),
    regenerateRolesMap: () => regenerateRolesMap({ root, home, paths: config.paths }),
    addRolesImport: () => addRolesImport({ root }),
    includedItems: () => includedItems({ root, home, paths: config.paths }),
    skillInclusion: () => listSkillInclusion({ root, home }),
    setSkillInclusion: (scope, path, inclusion) => setSkillInclusion({ root, home }, scope, path, inclusion),
    skillAllowlist: (roles) => skillAllowlist({ root, home }, roles),
    trackerTool: (name, input) => runTrackerTool(tracker, name, input),
    publishProposal: (proposal, hash) => publishProposal(tracker, proposal, hash),
    subscribeOverview(onUpdate) {
      overviewListeners.add(onUpdate)
      if (!watching) {
        const started = tracker.subscribe(() => pushOverview(readOverview))
        watching = started
        started.catch((e: unknown) => {
          if (watching === started) watching = undefined
          pushOverview(() => Promise.reject(e))
        })
      }
      return () => {
        overviewListeners.delete(onUpdate)
        if (overviewListeners.size > 0 || !watching) return
        const stopping = watching
        watching = undefined
        stopping.then(
          (stop) => stop(),
          () => {}
        )
      }
    },
    refresh: () => tracker.refresh(),
    pause: async () => tracker.pause(),
    resume: async () => tracker.resume()
  }
}
