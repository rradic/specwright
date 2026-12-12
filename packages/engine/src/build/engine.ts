/**
 * The build engine (spec #19), ported from `.sandcastle/main.ts` onto core's frontier, priority and
 * round plan and onto the `Tracker` interface. A library: the host calls `plan`, `start` and
 * `subscribe`; run events go to subscribers and `events.jsonl`, each worker's output to its own
 * stream and `<ticket>-<role>.log`.
 *
 * This is the tracer (#25): one ticket per round, implementer then `--no-ff` merge, merge gate and
 * close on the lane. Review, parallel rounds, sync and failures' comments come with later tickets.
 */
import { join } from "node:path"
import { type FinishReason, frontier, planRound, prioritize, type RoundPlan, type RunEvent, type Ticket } from "@specwright/core"
import { type AgentRole, NO_GATES, type ProjectConfig } from "../config.js"
import { findLane } from "../local/lane.js"
import type { Tracker } from "../tracker.js"
import { addWorktree, Git, gitIdentity, laneName, removeWorktree } from "./git.js"
import { implementPrompt } from "./prompts.js"
import { acquireLock, ignoreRunFiles, liveLock, RunLog, releaseLock, runIdOf, specLogDir } from "./run-log.js"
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

  const planFor = async (spec: number, skip: ReadonlySet<number>) => {
    const [{ value: tickets }, done] = await Promise.all([tracker.tickets(spec), tracker.done(spec)])
    const { ready, waiting } = frontier({ tickets, done, me: undefined, skip })
    const plan = planRound({ ready, priorities: prioritize(tickets), maxParallel: config.build.maxParallel })
    return { plan, waiting }
  }

  /** Why `start` must refuse, before anything is written; `undefined` when it may go. */
  const refusal = async (spec: number, credentials: Credentials) => {
    const lock = await liveLock(root, spec)
    if (lock) return `A run is already running on spec #${spec}'s lane (run ${lock.runId}, pid ${lock.pid}).`
    if (!credentials.claude) return "No Claude credential: add one in Settings → Accounts."
    if (config.build.gates === NO_GATES) return `${NO_GATES}: set build.gates in .specwright/project.yaml.`
    const identity = await gitIdentity(root)
    if (!identity.name) return "No git user.name: set it so the engine's and the agents' commits are signed."
    return undefined
  }

  const start: Engine["start"] = async (spec, { credentials }) => {
    let lane: string
    let refused: string | undefined
    try {
      refused = await refusal(spec, credentials)
      const { value: specItem } = await tracker.spec(spec)
      lane = (await findLane(root, spec)) ?? laneName(spec, specItem.ticket.title)
    } catch (e) {
      return { ok: false, reason: why(e) }
    }
    if (refused) return { ok: false, reason: refused }

    const startedAt = clock()
    const run = runIdOf(startedAt)
    await ignoreRunFiles(root)
    await acquireLock(root, spec, { runId: run, pid: process.pid, startedAt: startedAt.toISOString() })
    const log = await RunLog.open(join(specLogDir(root, spec), run))
    const emit = (event: RunEvent) => {
      log.event(event)
      for (const listener of eventListeners) listener(event)
    }
    const output = (ticket: number, role: WorkerOutput["role"]) => (chunk: string) => {
      log.output(ticket, role, chunk)
      for (const listener of outputListeners) listener({ run, ticket, role, chunk })
    }
    const identity = await gitIdentity(root)
    void play({
      spec,
      lane,
      run,
      emit,
      output,
      env: identity.env,
      claude: credentials.claude as string
    })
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
      if (!(await git.hasBranch(lane))) await git.raw(["branch", lane, config.base])
      await addWorktree(root, laneTree, lane)
      laneBox = await sandbox.open({ worktree: laneTree, env: r.env, claude: r.claude })
      emit({ kind: "run.start", ...common(), spec })
      const failed = new Set<number>()
      finish = { reason: "round-cap" }
      for (let round = 1; round <= config.build.maxRounds; round++) {
        const { plan, waiting } = await planFor(spec, failed)
        const going = plan.goes[0]?.ticket
        if (!going) {
          finish = { reason: waiting.length || failed.size ? "nothing-ready" : "done" }
          break
        }
        emit({ kind: "round.start", ...common(), round, tickets: [going.number] })
        const merged = await worker(r, going, laneTree, laneBox)
        if (!merged) failed.add(going.number)
        emit({ kind: "round.finish", ...common(), round })
      }
    } catch (e) {
      finish = { reason: "error", message: why(e) || "error" }
    } finally {
      await laneBox?.close().catch(() => undefined)
      await removeWorktree(laneTree).catch(() => undefined)
      emit({ kind: "run.finish", ...common(), ...finish })
      await releaseLock(root, spec, run)
    }
  }

  /** Builds one ticket on `issue-<n>` and merges it into the lane; `false` when it failed. */
  const worker = async (r: Run, ticket: Ticket, laneTree: string, laneBox: SandboxSession): Promise<boolean> => {
    const { run, lane, emit } = r
    const n = ticket.number
    const common = () => ({ run, lane, at: clock().toISOString(), ticket: n })
    const step = async <A>(name: "implement" | "merge", body: () => Promise<A>) => {
      emit({ kind: "step.start", ...common(), step: name })
      const a = await body()
      emit({ kind: "step.finish", ...common(), step: name })
      return a
    }
    const fail = async (reason: string) => {
      emit({ kind: "worker.failed", ...common(), reason })
      await tracker.release(n)
      return false
    }
    const branch = `issue-${n}`
    const tree = join(root, ".specwright", "worktrees", branch)
    const laneGit = new Git(laneTree)
    emit({ kind: "worker.start", ...common() })
    await tracker.claim(n)
    await addWorktree(root, tree, branch, lane)
    const box = await sandbox.open({ worktree: tree, env: r.env, claude: r.claude })
    let merged = false
    try {
      const [{ value: item }, { value: specItem }] = await Promise.all([tracker.item(n), tracker.spec(r.spec)])
      const implemented = await step("implement", () =>
        box.agent({
          role: "implementer",
          agent: config.agents.implementer,
          prompt: implementPrompt({ issue: item.body, spec: specItem.body, branch, base: lane, complete: COMPLETE, blocked: BLOCKED }),
          signals: [COMPLETE, BLOCKED],
          onOutput: r.output(n, "implementer")
        })
      )
      const ahead = Number((await laneGit.raw(["rev-list", "--count", `${lane}..${branch}`])).trim())
      if (implemented.signal !== COMPLETE) {
        return await fail(implemented.signal === BLOCKED ? "The implementer stopped: BLOCKED." : "The implementer did not finish.")
      }
      if (ahead === 0) return await fail("The implementer made no commits.")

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
      if (!mergedOk) return await fail(`Merging ${branch} into ${lane} failed.`)

      const passed = await mergeGate(laneBox, before, r.output(n, "gate"))
      emit({ kind: "gate.result", run, lane, at: clock().toISOString(), gate: "merge", passed })
      if (!passed) {
        await laneGit.raw(["reset", "--hard", before])
        return await fail("The merge gate failed.")
      }
      const commit = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
      await tracker.close(n, { worktree: laneTree, run })
      emit({ kind: "worker.merged", ...common(), commit })
      merged = true
      return true
    } finally {
      await box.close().catch(() => undefined)
      await removeWorktree(tree)
      if (merged) await new Git(root).raw(["branch", "-D", branch])
    }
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
