import { hasLiveRun, type LiveRun, nextLiveRuns, type OutputBlock, type RunEvent, type RunsInput } from "@specwright/core"
import {
  type BuildPrompt,
  type Chip,
  type EditableTab,
  ENGINE_EXITED,
  type Inclusion,
  type InclusionRole,
  type InclusionTab,
  type LibraryScope,
  type NewKind,
  type OverviewUpdate,
  type Proposal,
  type RuleScope,
  type SkillScope
} from "../shared/bridge"
import type { ProjectEngine } from "./handlers"
import type { ProjectEngineHost } from "./windows"

/** A project's engine process as main holds it: the engine over its IPC adapter, and a way to end it. */
export interface EngineProcess {
  readonly engine: ProjectEngine & {
    subscribeOverview(onUpdate: (update: OverviewUpdate) => void): () => void
    subscribe(onEvent: (event: RunEvent) => void): () => void
    subscribeOutput(onOutput: (block: OutputBlock) => void): () => void
    subscribeLibrary(onChange: () => void): () => void
  }
  /** Closes the connection and ends the process. */
  stop(): void
}

export interface ProjectEngines extends ProjectEngineHost {
  /** The open project's engine; throws for a project with none running. */
  get(path: string): ProjectEngine
  /** Replaces the project's engine with a fresh process that reads its config again; no-op for a project with none. */
  reload(path: string): void
  /** Reloads every open project's engine, e.g. so a newly connected GitHub account reaches its tracker. */
  reloadAll(): void
  /** The runs live now across every project, open or closed (ticket #48). */
  live(): readonly LiveRun[]
  /** Stops every live run; settles once none is live (each run's `run.finish`, or its process exiting). */
  stopRuns(): Promise<void>
}

export interface ProjectEnginesOptions {
  /** GitHub answered 401 to an engine's token (the engine's `Unauthorized`): main marks the account. */
  readonly onUnauthorized?: () => void
  /** The live runs changed: main shows or updates the tray (ticket #48). */
  readonly onRuns?: (live: readonly LiveRun[]) => void
  /**
   * A project's engine emitted a run event: main sends it to the project's window (#52) and maps it
   * to a notification (#56). `run` is the event's run as it was live before the event, if it was.
   */
  readonly onRunEvent?: (project: string, event: RunEvent, run: LiveRun | undefined) => void
  /** A project's engine emitted a worker output block: main sends it to the project's window (#52). */
  readonly onOutput?: (project: string, block: OutputBlock) => void
  /** A file under a project's Library folders changed outside the app: main tells its window (#73). */
  readonly onLibraryChange?: (project: string) => void
}

/** The tag the engine's GitHub client fails a 401 with. */
const UNAUTHORIZED = "Unauthorized"

/**
 * One engine process per open project (spec #35, ticket #38); `spawn` forks the utility process and
 * calls `onExit` if it ends on its own. An engine that exited is reported to its window as the
 * Overview's reason, and every later call is answered with it until the window closes.
 *
 * A build outlives its window (ADR 0003, ticket #48): `stop` on a project with a live run only
 * detaches its window; the process ends when its last live run does, unless the window reopened.
 */
export function createProjectEngines(
  spawn: (path: string, onExit: (code: number) => void) => EngineProcess,
  options: ProjectEnginesOptions = {}
): ProjectEngines {
  const running = new Map<string, EngineProcess>()
  const listeners = new Map<string, (update: OverviewUpdate) => void>()
  let live: readonly LiveRun[] = []
  const settled: (() => void)[] = []
  /** A project whose window closed during a run: its process ends with its last live run. */
  const detached = (path: string) => running.has(path) && !listeners.has(path)
  const follow = (input: RunsInput) => {
    const before = live
    live = nextLiveRuns(live, input)
    if (live === before) return
    const { project } = input
    if (detached(project) && !hasLiveRun(live, project)) {
      running.get(project)?.stop()
      running.delete(project)
    }
    options.onRuns?.(live)
    if (!hasLiveRun(live)) for (const done of settled.splice(0)) done()
  }
  const unauthorized = (tag: unknown) => {
    if (tag === UNAUTHORIZED) options.onUnauthorized?.()
  }
  /** The engine with every call's 401 reported before it rejects. */
  const watched = (engine: ProjectEngine): ProjectEngine => {
    const watch =
      <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      (...args: A) =>
        call(...args).catch((e: unknown) => {
          unauthorized((e as { _tag?: unknown } | undefined)?._tag)
          throw e
        })
    return {
      overview: watch(() => engine.overview()),
      refresh: watch(() => engine.refresh()),
      pause: watch(() => engine.pause()),
      resume: watch(() => engine.resume()),
      start: watch((spec: number, o: Parameters<ProjectEngine["start"]>[1]) => engine.start(spec, o)),
      plan: watch((spec: number) => engine.plan(spec)),
      history: watch((spec: number, run: string) => engine.history(spec, run)),
      runs: watch((spec: number) => engine.runs(spec)),
      exportRun: watch((spec: number, run: string, path: string) => engine.exportRun(spec, run, path)),
      stopRun: watch((run: string) => engine.stopRun(run)),
      stopWorker: watch((run: string, ticket: number) => engine.stopWorker(run, ticket)),
      instruct: watch((run: string, ticket: number, text: string) => engine.instruct(run, ticket, text)),
      retry: watch((ticket: number) => engine.retry(ticket)),
      takeOver: watch((spec: number, run: string, ticket: number) => engine.takeOver(spec, run, ticket)),
      handBack: watch((ticket: number, message: string) => engine.handBack(ticket, message)),
      discardTakeOver: watch((ticket: number) => engine.discardTakeOver(ticket)),
      chipChoices: watch(() => engine.chipChoices()),
      attachments: watch((chips: readonly Chip[]) => engine.attachments(chips)),
      item: watch((number: number) => engine.item(number)),
      problems: watch(() => engine.problems()),
      projectFile: watch((path: string) => engine.projectFile(path)),
      knowledge: watch(() => engine.knowledge()),
      knowledgeDocument: watch((scope: LibraryScope, path: string) => engine.knowledgeDocument(scope, path)),
      rules: watch(() => engine.rules()),
      ruleDocument: watch((scope: RuleScope, path: string) => engine.ruleDocument(scope, path)),
      skills: watch(() => engine.skills()),
      skillDocument: watch((scope: SkillScope, path: string) => engine.skillDocument(scope, path)),
      inclusion: watch(() => engine.inclusion()),
      setInclusion: watch((tab: InclusionTab, scope: LibraryScope, path: string, inclusion: Inclusion) =>
        engine.setInclusion(tab, scope, path, inclusion)
      ),
      rolesMap: watch(() => engine.rolesMap()),
      regenerateRolesMap: watch(() => engine.regenerateRolesMap()),
      addRolesImport: watch(() => engine.addRolesImport()),
      includedItems: watch(() => engine.includedItems()),
      skillInclusion: watch(() => engine.skillInclusion()),
      setSkillInclusion: watch((scope: SkillScope, path: string, inclusion: Inclusion) => engine.setSkillInclusion(scope, path, inclusion)),
      skillAllowlist: watch((roles: readonly InclusionRole[]) => engine.skillAllowlist(roles)),
      saveDocument: watch((tab: EditableTab, scope: RuleScope, path: string, content: string, hash: string) =>
        engine.saveDocument(tab, scope, path, content, hash)
      ),
      createDocument: watch((scope: LibraryScope, kind: NewKind, name: string) => engine.createDocument(scope, kind, name)),
      deleteDocument: watch((tab: EditableTab, scope: RuleScope, path: string) => engine.deleteDocument(tab, scope, path)),
      customizePrompt: watch((prompt: BuildPrompt) => engine.customizePrompt(prompt)),
      compareWithDefault: watch((prompt: BuildPrompt) => engine.compareWithDefault(prompt)),
      revertPrompt: watch((prompt: BuildPrompt) => engine.revertPrompt(prompt)),
      saveItem: watch((number: number, body: string, hash: string) => engine.saveItem(number, body, hash)),
      markReady: watch((ticket: number) => engine.markReady(ticket)),
      trackerTool: watch((name: string, input: unknown) => engine.trackerTool(name, input)),
      publishProposal: watch((proposal: Proposal, hash?: string) => engine.publishProposal(proposal, hash))
    }
  }
  const engines: ProjectEngines = {
    start(path, onUpdate) {
      if (running.has(path)) {
        // Reopened while its run went on: the window gets the engine that plays it.
        if (detached(path)) listeners.set(path, onUpdate)
        return
      }
      listeners.set(path, onUpdate)
      const started = spawn(path, (code) => {
        if (running.get(path) !== started) return
        if (detached(path)) running.delete(path)
        else running.set(path, { engine: exitedEngine(code), stop: () => {} })
        listeners.get(path)?.({ ok: false, kind: "engineExited", code })
        follow({ kind: "exited", project: path })
      })
      started.engine.subscribeOverview((update) => {
        if (!update.ok && "tag" in update) unauthorized(update.tag)
        listeners.get(path)?.(update)
      })
      started.engine.subscribe((event) => {
        if (running.get(path) !== started) return
        const run = live.find((r) => r.project === path && r.run === event.run)
        follow({ kind: "event", project: path, event })
        options.onRunEvent?.(path, event, run)
      })
      started.engine.subscribeOutput((block) => {
        if (running.get(path) === started) options.onOutput?.(path, block)
      })
      started.engine.subscribeLibrary(() => {
        if (running.get(path) === started) options.onLibraryChange?.(path)
      })
      running.set(path, started)
    },
    stop(path) {
      listeners.delete(path)
      if (hasLiveRun(live, path)) return
      running.get(path)?.stop()
      running.delete(path)
    },
    reload(path) {
      const onUpdate = listeners.get(path)
      if (onUpdate === undefined) return
      running.get(path)?.stop()
      running.delete(path)
      // The old process takes its runs down without a `run.finish` or an exit callback.
      follow({ kind: "exited", project: path })
      engines.start(path, onUpdate)
    },
    reloadAll() {
      for (const path of [...listeners.keys()]) engines.reload(path)
    },
    live: () => live,
    stopRuns() {
      if (!hasLiveRun(live)) return Promise.resolve()
      const none = new Promise<void>((resolve) => settled.push(resolve))
      for (const { project, run } of live)
        void running
          .get(project)
          ?.engine.stopRun(run)
          .catch(() => {})
      return none
    },
    get(path) {
      const found = running.get(path)
      if (!found) throw new Error(`No engine is running for ${path}.`)
      return watched(found.engine)
    }
  }
  return engines
}

/** Calls reject with the tag `engineExited` and the exit code as the message; the renderer words it. */
function exitedEngine(code: number): EngineProcess["engine"] {
  const fail = () => Promise.reject(Object.assign(new Error(String(code)), { _tag: ENGINE_EXITED }))
  return {
    overview: fail,
    refresh: fail,
    pause: fail,
    resume: fail,
    start: fail,
    plan: fail,
    history: fail,
    runs: fail,
    exportRun: fail,
    chipChoices: fail,
    attachments: fail,
    item: fail,
    problems: fail,
    projectFile: fail,
    knowledge: fail,
    knowledgeDocument: fail,
    rules: fail,
    ruleDocument: fail,
    skills: fail,
    skillDocument: fail,
    inclusion: fail,
    setInclusion: fail,
    rolesMap: fail,
    regenerateRolesMap: fail,
    addRolesImport: fail,
    includedItems: fail,
    skillInclusion: fail,
    setSkillInclusion: fail,
    skillAllowlist: fail,
    saveDocument: fail,
    createDocument: fail,
    deleteDocument: fail,
    customizePrompt: fail,
    compareWithDefault: fail,
    revertPrompt: fail,
    saveItem: fail,
    markReady: fail,
    trackerTool: fail,
    publishProposal: fail,
    stopRun: fail,
    stopWorker: fail,
    instruct: fail,
    retry: fail,
    takeOver: fail,
    handBack: fail,
    discardTakeOver: fail,
    subscribeOverview: () => () => {},
    subscribe: () => () => {},
    subscribeOutput: () => () => {},
    subscribeLibrary: () => () => {}
  }
}
