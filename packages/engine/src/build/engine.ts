/**
 * The build engine (spec #19), ported from `.sandcastle/main.ts` onto core's frontier, priority and
 * round plan and onto the `Tracker` interface. A library: the host calls `plan`, `start` and
 * `subscribe`; run events go to subscribers and `events.jsonl`, each worker's output to its own
 * stream and `<ticket>-<role>.log`.
 *
 * A run plays rounds (#27): each builds the round plan's tickets side by side, each worker on its own
 * `issue-<n>`, while every write to the lane (merge, gate, revert, close, comment) goes one at a time.
 * A failed ticket gets a comment saying why, keeps its claim, labels and branch, and isn't dispatched
 * again this run; the next `start` continues from its branch. Review and sync come with later tickets.
 */
import { join } from "node:path"
import {
  type FinishReason,
  frontier,
  idleFinish,
  ownedByOther,
  planRound,
  prioritize,
  type RoundPlan,
  type RunEvent,
  type Ticket
} from "@specwright/core"
import { type AgentRole, NO_GATES, type ProjectConfig } from "../config.js"
import { findLane } from "../local/lane.js"
import type { Tracker } from "../tracker.js"
import { addWorktree, Git, gitIdentity, laneName, removeWorktree } from "./git.js"
import { implementPrompt } from "./prompts.js"
import { acquireLock, ignoreRunFiles, liveLock, type RunLock, RunLog, releaseLock, runIdOf, specLogDir } from "./run-log.js"
import type { Sandbox, SandboxSession } from "./sandbox.js"

/** What the host hands in on `start`; the engine never reads the keychain or the environment. */
export interface Credentials {
  readonly claude?: string
  readonly github?: string
}

/** One chunk of a worker's agent or gate output: never a `RunEvent`, never in `events.jsonl`. */
export interface WorkerOutput {
  readonly run: string
  readonly ticket: number
  readonly role: AgentRole | "gate"
  readonly chunk: string
}

export type Started = { readonly ok: true; readonly run: string } | { readonly ok: false; readonly reason: string }

export interface Engine {
  /** The dry-run: the next round's plan for the spec. Writes nothing. */
  plan(spec: number): Promise<RoundPlan>
  /** Starts a run on the spec's lane and returns its id, or refuses with a reason and touches nothing. */
  start(spec: number, options: { readonly credentials: Credentials }): Promise<Started>
  /** Puts a ticket a live run failed back in that run's frontier; it continues from its branch. Without a live run, the next `start` does that anyway. */
  retry(ticket: number): Promise<void>
  /** Deletes the ticket's `issue-<n>`, so the next build cuts it fresh from the lane tip; refuses while a worker builds it. */
  startOver(ticket: number): Promise<void>
  subscribe(onEvent: (event: RunEvent) => void): () => void
  subscribeOutput(onOutput: (output: WorkerOutput) => void): () => void
}

export interface EngineOptions {
  /** The project's working tree. */
  readonly root: string
  readonly config: ProjectConfig
  readonly tracker: Tracker
  readonly sandbox: Sandbox
  readonly clock?: () => Date
}

export const COMPLETE = "<promise>COMPLETE</promise>"
export const BLOCKED = "<promise>BLOCKED</promise>"

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function createEngine(options: EngineOptions): Engine {
  const { root, config, tracker, sandbox } = options
  const clock = options.clock ?? (() => new Date())
  const eventListeners = new Set<(event: RunEvent) => void>()
  const outputListeners = new Set<(output: WorkerOutput) => void>()

  /** The live runs' failed tickets and the tickets their workers are building, for `retry` and `startOver`. */
  const live = new Map<string, { readonly failed: Set<number>; readonly building: Set<number> }>()

  const planFor = async (spec: number, skip: ReadonlySet<number>) => {
    const [{ value: tickets }, done, me] = await Promise.all([tracker.tickets(spec), tracker.done(spec), tracker.me()])
    // Another's ticket waits as `owned`; an unowned one is claimed when its worker starts.
    const { ready, waiting } = frontier({ tickets, done, me, skip })
    const plan = planRound({ ready, priorities: prioritize(tickets), maxParallel: config.build.maxParallel })
    return { plan, waiting }
  }

  const running = (spec: number, lock: RunLock) => `A run is already running on spec #${spec}'s lane (run ${lock.runId}, pid ${lock.pid}).`

  /** Why `start` must refuse, before anything is written, or the claude credential and git identity it needs. */
  const refusal = async (
    spec: number,
    credentials: Credentials
  ): Promise<{ refused: string } | { claude: string; env: Readonly<Record<string, string>>; title: string }> => {
    const lock = await liveLock(root, spec)
    if (lock) return { refused: running(spec, lock) }
    const [{ value: specItem }, me] = await Promise.all([tracker.spec(spec), tracker.me()])
    const owner = specItem.ticket.owner
    if (ownedByOther(owner, me)) return { refused: `Spec #${spec} is owned by ${owner}: only they can build its lane.` }
    if (!credentials.claude) return { refused: "No Claude credential: add one in Settings → Accounts." }
    if (config.build.gates === NO_GATES) return { refused: `${NO_GATES}: set build.gates in .specwright/project.yaml.` }
    const identity = await gitIdentity(root)
    if (!identity.name) return { refused: "No git user.name: set it so the engine's and the agents' commits are signed." }
    return { claude: credentials.claude, env: identity.env, title: specItem.ticket.title }
  }

  const start: Engine["start"] = async (spec, { credentials }) => {
    let lane: string
    let go: { claude: string; env: Readonly<Record<string, string>>; title: string }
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
      const held = await acquireLock(root, spec, { runId: run, pid: process.pid, startedAt: startedAt.toISOString() })
      if (held) return { ok: false, reason: running(spec, held) }
    } catch (e) {
      return { ok: false, reason: why(e) }
    }
    try {
      log = await RunLog.open(join(specLogDir(root, spec), run))
    } catch (e) {
      await releaseLock(root, spec, run).catch(() => undefined)
      return { ok: false, reason: why(e) }
    }
    const emit = (event: RunEvent) => {
      log.event(event)
      for (const listener of eventListeners) listener(event)
    }
    const output = (ticket: number, role: WorkerOutput["role"]) => (chunk: string) => {
      log.output(ticket, role, chunk)
      for (const listener of outputListeners) listener({ run, ticket, role, chunk })
    }
    // `play` settles its own failures; a throw out of its cleanup must not become an unhandled rejection.
    const failed = new Set<number>()
    const building = new Set<number>()
    live.set(run, { failed, building })
    let tail: Promise<unknown> = Promise.resolve()
    const onLane = <A>(body: () => Promise<A>): Promise<A> => {
      const next = tail.then(body)
      tail = next.catch(() => undefined)
      return next
    }
    void play({ spec, lane, run, emit, output, env: go.env, claude: go.claude, failed, building, onLane }).catch(() => undefined)
    return { ok: true, run }
  }

  interface Run {
    readonly spec: number
    readonly lane: string
    readonly run: string
    readonly emit: (event: RunEvent) => void
    readonly output: (ticket: number, role: WorkerOutput["role"]) => (chunk: string) => void
    readonly env: Readonly<Record<string, string>>
    readonly claude: string
    /** Tickets failed this run: never dispatched again in it, unless retried. */
    readonly failed: Set<number>
    readonly building: Set<number>
    /** Runs `body` once every earlier lane write has settled: the lane's worktree takes one writer at a time. */
    readonly onLane: <A>(body: () => Promise<A>) => Promise<A>
  }

  const play = async (r: Run) => {
    const { spec, lane, run, emit } = r
    const at = () => clock().toISOString()
    const common = () => ({ run, lane, at: at() })
    const git = new Git(root)
    const laneTree = join(root, ".specwright", "worktrees", lane)
    let laneBox: SandboxSession | undefined
    let finish: { reason: FinishReason; message?: string } = { reason: "error", message: "The run ended unexpectedly." }
    try {
      emit({ kind: "run.start", ...common(), spec })
      if (!(await git.hasBranch(lane))) await git.raw(["branch", lane, config.base])
      await addWorktree(root, laneTree, lane)
      laneBox = await sandbox.open({ worktree: laneTree, env: r.env, claude: r.claude })
      const box = laneBox
      for (let round = 1; ; round++) {
        const { plan, waiting } = await planFor(spec, r.failed)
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
        emit({ kind: "round.finish", ...common(), round })
      }
    } catch (e) {
      finish = { reason: "error", message: why(e) || "error" }
    } finally {
      live.delete(run)
      await laneBox?.close().catch(() => undefined)
      await removeWorktree(laneTree).catch(() => undefined)
      try {
        emit({ kind: "run.finish", ...common(), ...finish })
      } finally {
        await releaseLock(root, spec, run).catch(() => undefined)
      }
    }
  }

  /** Builds one ticket on `issue-<n>` and merges it into the lane; on failure, says why on the ticket and keeps the branch. */
  const worker = async (r: Run, ticket: Ticket, laneTree: string, laneBox: SandboxSession): Promise<void> => {
    const { run, lane, emit, onLane } = r
    const n = ticket.number
    const common = () => ({ run, lane, at: clock().toISOString(), ticket: n })
    const step = async <A>(name: "implement" | "merge", body: () => Promise<A>) => {
      emit({ kind: "step.start", ...common(), step: name })
      const a = await body()
      emit({ kind: "step.finish", ...common(), step: name })
      return a
    }
    /** Failed (GLOSSARY): open, still `ready-for-agent` and claimed, its branch the next run's resume point. */
    const fail = async (reason: string) => {
      r.failed.add(n)
      emit({ kind: "worker.failed", ...common(), reason })
      const text = `Run ${run} did not land this ticket: ${reason}\n\nIts work is kept on \`issue-${n}\`; the next run continues from there.`
      // The failure stands even when the comment can't be written; the event already says why.
      await onLane(() => tracker.comment(n, text, { worktree: laneTree, run })).catch(() => undefined)
    }
    const branch = `issue-${n}`
    const tree = join(root, ".specwright", "worktrees", branch)
    const laneGit = new Git(laneTree)
    r.building.add(n)
    emit({ kind: "worker.start", ...common() })
    let box: SandboxSession | undefined
    let treeAdded = false
    let merged = false
    try {
      await tracker.claim(n)
      await onLane(() => addWorktree(root, tree, branch, lane))
      treeAdded = true
      const opened = await sandbox.open({ worktree: tree, env: r.env, claude: r.claude })
      box = opened
      let failure = await implement(r, n, opened, branch, step, laneGit)
      if (failure === undefined) {
        failure = await onLane(async () => {
          const result = await mergeIntoLane(r, n, branch, laneTree, laneBox, step)
          merged = result.merged
          return result.failure
        })
      }
      if (failure !== undefined) await fail(failure)
    } catch (e) {
      if (merged) throw e
      await fail(why(e) || "The worker failed unexpectedly.")
    } finally {
      r.building.delete(n)
      await box?.close().catch(() => undefined)
      if (treeAdded) await removeWorktree(tree).catch(() => undefined)
      if (merged) await onLane(() => new Git(root).raw(["branch", "-D", branch])).catch(() => undefined)
    }
  }

  type Step = <A>(name: "implement" | "merge", body: () => Promise<A>) => Promise<A>

  /** Runs the implementer on `branch`; the reason it failed, or nothing when it committed work. */
  const implement = async (
    r: Run,
    n: number,
    box: SandboxSession,
    branch: string,
    step: Step,
    laneGit: Git
  ): Promise<string | undefined> => {
    const [{ value: item }, { value: specItem }] = await Promise.all([tracker.item(n), tracker.spec(r.spec)])
    const implemented = await step("implement", () =>
      box.agent({
        role: "implementer",
        agent: config.agents.implementer,
        prompt: implementPrompt({ issue: item.body, spec: specItem.body, branch, base: r.lane, complete: COMPLETE, blocked: BLOCKED }),
        signals: [COMPLETE, BLOCKED],
        onOutput: r.output(n, "implementer")
      })
    )
    if (implemented.signal === BLOCKED) {
      const said = implemented.output.slice(implemented.output.lastIndexOf(BLOCKED) + BLOCKED.length).trim()
      return said ? `The implementer is blocked: ${said}` : "The implementer is blocked and gave no reason."
    }
    if (implemented.signal !== COMPLETE) return "The implementer did not finish."
    const ahead = Number((await laneGit.raw(["rev-list", "--count", `${r.lane}..${branch}`])).trim())
    return ahead === 0 ? "The implementer made no commits." : undefined
  }

  /** Merges `branch` into the lane and gates it (call inside `onLane`); `merged` once the ticket is closed on the lane. */
  const mergeIntoLane = async (
    r: Run,
    n: number,
    branch: string,
    laneTree: string,
    laneBox: SandboxSession,
    step: Step
  ): Promise<{ merged: boolean; failure?: string }> => {
    const { run, lane, emit } = r
    const laneGit = new Git(laneTree)
    const before = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
    const mergedOk = await step("merge", async () => {
      try {
        await laneGit.raw(["merge", "--no-ff", "-m", `Merge ${branch} into ${lane}`, "-m", `Specwright-Run: ${run}`, branch])
        return true
      } catch {
        await laneGit.raw(["merge", "--abort"]).catch(() => undefined)
        return false
      }
    })
    if (!mergedOk) return { merged: false, failure: `Merging ${branch} into ${lane} failed.` }

    const passed = await mergeGate(laneBox, before, r.output(n, "gate"))
    emit({ kind: "gate.result", run, lane, at: clock().toISOString(), gate: "merge", passed })
    if (!passed) {
      await laneGit.raw(["revert", "--no-commit", "-m", "1", "HEAD"])
      await laneGit.raw(["commit", "-m", `Revert merge of ${branch}: the merge gate failed`, "-m", `Specwright-Run: ${run}`])
      return { merged: false, failure: "The merge gate failed." }
    }
    const commit = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
    await tracker.close(n, { worktree: laneTree, run })
    emit({ kind: "worker.merged", run, lane, at: clock().toISOString(), ticket: n, commit })
    return { merged: true }
  }

  /** `build.install`, then each merge gate command with `{base}` set to the lane before the merge; red on the first failure. */
  const mergeGate = async (box: SandboxSession, base: string, onOutput: (chunk: string) => void): Promise<boolean> => {
    const gates = config.build.gates
    if (gates === NO_GATES) return false
    for (const command of [...config.build.install, ...gates.merge.map((c) => c.replaceAll("{base}", base))]) {
      onOutput(`$ ${command}\n`)
      const result = await box.exec(command, onOutput)
      if (result.exitCode !== 0) return false
    }
    return true
  }

  return {
    plan: async (spec) => (await planFor(spec, new Set())).plan,
    start,
    async retry(ticket) {
      for (const run of live.values()) run.failed.delete(ticket)
    },
    async startOver(ticket) {
      if ([...live.values()].some((run) => run.building.has(ticket))) {
        throw new Error(`A worker is building #${ticket}: stop it before starting over.`)
      }
      const git = new Git(root)
      if (await git.hasBranch(`issue-${ticket}`)) await git.raw(["branch", "-D", `issue-${ticket}`])
      for (const run of live.values()) run.failed.delete(ticket)
    },
    subscribe(onEvent) {
      eventListeners.add(onEvent)
      return () => eventListeners.delete(onEvent)
    },
    subscribeOutput(onOutput) {
      outputListeners.add(onOutput)
      return () => outputListeners.delete(onOutput)
    }
  }
}
