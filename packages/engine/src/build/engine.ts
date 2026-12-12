/**
 * The build engine (spec #19), ported from `.sandcastle/main.ts` onto core's frontier, priority and
 * round plan and onto the `Tracker` interface. A library: the host calls `plan`, `start` and
 * `subscribe`; run events go to subscribers and `events.jsonl`, each worker's output to its own
 * stream and `<ticket>-<role>.log`.
 *
 * A run plays rounds (#27): each builds the round plan's tickets side by side, each worker on its own
 * `issue-<n>`, while every write to the lane (merge, gate, revert, close, comment) goes one at a time.
 * A failed ticket gets a comment saying why, keeps its claim, labels and branch, and isn't dispatched
 * again this run; the next `start` continues from its branch. Review comes with a later ticket.
 *
 * #28 adds the gates and branch hygiene around it: the lane synced with the base and a preflight gate
 * before any ticket, a fix pass for a red merge or lane-end gate, the lane-end gate, and a ticket that
 * conflicts with the lane set aside on `issue-<n>-conflict-<runId>`.
 */
import { join } from "node:path"
import {
  type FinishReason,
  frontier,
  type Gate,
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
import { renderPrompt } from "../prompts/render.js"
import type { Tracker } from "../tracker.js"
import { addWorktree, conflictBranch, Git, gitIdentity, isAncestor, laneName, removeWorktree, unmergedFiles } from "./git.js"
import { effectiveImage, type Images } from "./image.js"
import { implementPrompt } from "./prompts.js"
import { fetchBranch, githubRemote, pushWithLease, type Remote, remoteHead } from "./remote.js"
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
  /** Absent for output no ticket owns: the preflight and lane-end gates and the lane-end fix pass. */
  readonly ticket?: number
  readonly role: AgentRole | "gate"
  readonly chunk: string
}

export type ImageBuilt = { readonly ok: true; readonly image: string } | { readonly ok: false; readonly reason: string }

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
  /** Builds the sandbox image from the effective Dockerfile (the project's, else the default), streaming the build's output. */
  buildImage(onOutput: (chunk: string) => void): Promise<ImageBuilt>
  subscribe(onEvent: (event: RunEvent) => void): () => void
  subscribeOutput(onOutput: (output: WorkerOutput) => void): () => void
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
}

export const COMPLETE = "<promise>COMPLETE</promise>"
export const BLOCKED = "<promise>BLOCKED</promise>"

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The last part of a failing command's output, enough to see why without flooding an event or a comment. */
const tail = (text: string, max = 4000) => (text.length > max ? `…${text.slice(-max)}` : text)

/** `{{ISSUE}}` for a fixer that makes the lane-end gate green, not a ticket. */
const NO_TICKET = "(none: this pass makes a failing gate green, not a ticket)"

interface GateRun {
  readonly passed: boolean
  /** The failing command and its output; empty when the gate passed. */
  readonly failure: string
}

export function createEngine(options: EngineOptions): Engine {
  const { root, config, tracker, sandbox, images } = options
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
    if (config.build.gates === NO_GATES) return { refused: `${NO_GATES}: set build.gates in .specwright/project.yaml.` }
    const { tag } = await effectiveImage(root, config)
    if (!(await images.exists(tag))) return { refused: `Sandbox image not built: ${tag}. Build the image, then start again.` }
    const identity = await gitIdentity(root)
    if (!identity.name) return { refused: "No git user.name: set it so the engine's and the agents' commits are signed." }
    return { claude: credentials.claude, env: identity.env, title: specItem.ticket.title, image: tag }
  }

  const start: Engine["start"] = async (spec, { credentials }) => {
    let lane: string
    let go: Go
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
    const output = (ticket: number | undefined, role: WorkerOutput["role"]) => (chunk: string) => {
      log.output(ticket, role, chunk)
      const o: WorkerOutput = ticket === undefined ? { run, role, chunk } : { run, ticket, role, chunk }
      for (const listener of outputListeners) listener(o)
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
    const remote: Remote | undefined =
      config.pr === "github" && config.github
        ? { url: options.remote ?? githubRemote(config.github.repo), token: credentials.github }
        : undefined
    void play({ spec, lane, run, emit, output, env: go.env, claude: go.claude, image: go.image, failed, building, onLane, remote }).catch(
      () => undefined
    )
    return { ok: true, run }
  }

  interface Run {
    readonly spec: number
    readonly lane: string
    readonly run: string
    readonly emit: (event: RunEvent) => void
    readonly output: (ticket: number | undefined, role: WorkerOutput["role"]) => (chunk: string) => void
    readonly env: Readonly<Record<string, string>>
    readonly claude: string
    /** Tickets failed this run: never dispatched again in it, unless retried. */
    readonly failed: Set<number>
    readonly building: Set<number>
    /** Runs `body` once every earlier lane write has settled: the lane's worktree takes one writer at a time. */
    readonly onLane: <A>(body: () => Promise<A>) => Promise<A>
    /** Where the lane syncs from and pushes to with `pr: github`; `undefined` syncs with the local base branch. */
    readonly remote: Remote | undefined
    readonly image: string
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
      const synced = await syncLane(r, laneTree)
      if (synced) {
        finish = {
          reason: "lane-conflict",
          message: `${config.base} conflicts with ${lane} in ${synced.join(", ")}; the lane was left as it was. Resolve it, then start again.`
        }
        return
      }
      laneBox = await sandbox.open({ worktree: laneTree, image: r.image, env: r.env, claude: r.claude })
      const box = laneBox
      const laneStart = (await git.raw(["rev-parse", lane])).trim()
      const preflight = await runGate(box, gateCommands("merge", laneStart), r.output(undefined, "gate"))
      emit({ kind: "gate.result", ...common(), gate: "preflight", passed: preflight.passed })
      if (!preflight.passed) {
        finish = { reason: "error", message: `The preflight gate is red on ${lane}; no ticket was dispatched.\n${preflight.failure}` }
        return
      }
      let merges = 0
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
        merges += settled.filter((s) => s.status === "fulfilled" && s.value).length
        emit({ kind: "round.finish", ...common(), round })
      }
      if (merges > 0) {
        const { value: specItem } = await tracker.spec(spec)
        await gateWithFix(r, "lane-end", box, laneTree, {
          base: laneStart,
          ticket: undefined,
          issue: NO_TICKET,
          spec: specItem.body,
          fixedWhat: "lane-end"
        })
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

  /** Builds one ticket on `issue-<n>` and merges it into the lane; on failure, says why on the ticket and keeps the branch. Whether it merged. */
  const worker = async (r: Run, ticket: Ticket, laneTree: string, laneBox: SandboxSession): Promise<boolean> => {
    const { run, lane, emit, onLane } = r
    const n = ticket.number
    const common = () => ({ run, lane, at: clock().toISOString(), ticket: n })
    const step = async <A>(name: "implement" | "merge", body: () => Promise<A>) => {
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
    r.building.add(n)
    emit({ kind: "worker.start", ...common() })
    let box: SandboxSession | undefined
    let treeAdded = false
    let merged = false
    try {
      const previous = (await new Git(root).hasBranch(branch)) ? undefined : await conflictBranch(root, n)
      await tracker.claim(n)
      await onLane(() => addWorktree(root, tree, branch, lane))
      treeAdded = true
      const opened = await sandbox.open({ worktree: tree, image: r.image, env: r.env, claude: r.claude })
      box = opened
      const [{ value: item }, { value: specItem }] = await Promise.all([tracker.item(n), tracker.spec(r.spec)])
      const work = { n, branch, issue: item.body, spec: specItem.body }
      let failure = await implement(r, work, opened, step, laneGit, previous)
      if (failure === undefined) {
        const result = await onLane(() => mergeIntoLane(r, work, tree, laneTree, laneBox, step))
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
      if (merged) throw e
      await fail(why(e) || "The worker failed unexpectedly.")
    } finally {
      r.building.delete(n)
      await box?.close().catch(() => undefined)
      if (treeAdded) await removeWorktree(tree).catch(() => undefined)
      if (merged) await onLane(() => new Git(root).raw(["branch", "-D", branch])).catch(() => undefined)
    }
    return merged
  }

  type Step = <A>(name: "implement" | "merge", body: () => Promise<A>) => Promise<A>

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
    work: Work,
    box: SandboxSession,
    step: Step,
    laneGit: Git,
    previous: string | undefined
  ): Promise<string | undefined> => {
    const { n, branch } = work
    const implemented = await step("implement", () =>
      box.agent({
        role: "implementer",
        agent: config.agents.implementer,
        prompt: implementPrompt({
          issue: work.issue,
          spec: work.spec,
          branch,
          base: r.lane,
          complete: COMPLETE,
          blocked: BLOCKED,
          ...(previous === undefined ? {} : { previous })
        }),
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

  /**
   * Rebases the ticket's branch onto the lane tip, merges it into the lane and gates it, with one fix
   * pass for a red gate (call inside `onLane`). `merged` once the ticket is closed on the lane; the
   * conflicted files when the rebase or merge conflicts.
   */
  const mergeIntoLane = async (
    r: Run,
    work: Work,
    tree: string,
    laneTree: string,
    laneBox: SandboxSession,
    step: Step
  ): Promise<{ merged: boolean; failure?: string } | { merged: false; conflicted: string[] }> => {
    const { run, lane, emit } = r
    const { n, branch } = work
    const laneGit = new Git(laneTree)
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

    const passed = await gateWithFix(r, "merge", laneBox, laneTree, {
      base: before,
      ticket: n,
      issue: work.issue,
      spec: work.spec,
      fixedWhat: `merge of ${branch}`
    })
    if (!passed) {
      // Back to the lane before the merge, the fix pass's commits included; history keeps both.
      await laneGit.raw(["read-tree", "-u", "--reset", before])
      await laneGit.raw(["commit", "-m", `Revert merge of ${branch}: the merge gate failed`, "-m", `Specwright-Run: ${run}`])
      return { merged: false, failure: "The merge gate failed, and stayed red after a fix pass." }
    }
    const commit = (await laneGit.raw(["rev-parse", "HEAD"])).trim()
    await tracker.close(n, { worktree: laneTree, run })
    emit({ kind: "worker.merged", run, lane, at: clock().toISOString(), ticket: n, commit })
    return { merged: true }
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
  const syncLane = async (r: Run, laneTree: string): Promise<string[] | undefined> => {
    const base = r.remote ? await fetchBranch(laneTree, r.remote, config.base) : config.base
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

  /** Runs `commands` in order; red on the first that fails, with its output. */
  const runGate = async (box: SandboxSession, commands: readonly string[], onOutput: (chunk: string) => void): Promise<GateRun> => {
    if (config.build.gates === NO_GATES) return { passed: false, failure: NO_GATES }
    for (const command of commands) {
      onOutput(`$ ${command}\n`)
      const result = await box.exec(command, onOutput)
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
    work: { base: string; ticket: number | undefined; issue: string; spec: string; fixedWhat: string }
  ): Promise<boolean> => {
    const commands = gateCommands(gate, work.base)
    const onGate = r.output(work.ticket, "gate")
    let result = await runGate(box, commands, onGate)
    if (!result.passed) {
      await fixPass(r, box, laneTree, { ...work, findings: `The ${gate} gate fails after the ${work.fixedWhat}:\n\n${result.failure}` })
      result = await runGate(box, commands, onGate)
    }
    r.emit({ kind: "gate.result", run: r.run, lane: r.lane, at: clock().toISOString(), gate, passed: result.passed })
    return result.passed
  }

  /** One fixer turn on the lane, its leftovers committed so the gate sees and the lane keeps exactly what it changed. */
  const fixPass = async (
    r: Run,
    box: SandboxSession,
    laneTree: string,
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
      findings: work.findings
    })
    await box.agent({
      role: "fixer",
      agent: config.agents.fixer,
      prompt: prompt.text,
      signals: [],
      onOutput: r.output(work.ticket, "fixer")
    })
    if ((await git.raw(["status", "--porcelain"])).trim() !== "") {
      await git.raw(["add", "-A"])
      await git.raw(["commit", "-m", "Commit the fix pass's uncommitted changes", "-m", `Specwright-Run: ${r.run}`])
    }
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
    async buildImage(onOutput) {
      try {
        const image = await effectiveImage(root, config)
        await images.build(image, onOutput)
        return { ok: true, image: image.tag }
      } catch (e) {
        return { ok: false, reason: why(e) }
      }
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
