import { ENGINE_EXITED, type OverviewUpdate } from "../shared/bridge"
import type { ProjectEngine } from "./handlers"
import type { ProjectEngineHost } from "./windows"

/** A project's engine process as main holds it: the engine over its IPC adapter, and a way to end it. */
export interface EngineProcess {
  readonly engine: ProjectEngine & { subscribeOverview(onUpdate: (update: OverviewUpdate) => void): () => void }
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
}

export interface ProjectEnginesOptions {
  /** GitHub answered 401 to an engine's token (the engine's `Unauthorized`): main marks the account. */
  readonly onUnauthorized?: () => void
}

/** The tag the engine's GitHub client fails a 401 with. */
const UNAUTHORIZED = "Unauthorized"

/**
 * One engine process per open project (spec #35, ticket #38); `spawn` forks the utility process and
 * calls `onExit` if it ends on its own. An engine that exited is reported to its window as the
 * Overview's reason, and every later call is answered with it until the window closes.
 */
export function createProjectEngines(
  spawn: (path: string, onExit: (code: number) => void) => EngineProcess,
  options: ProjectEnginesOptions = {}
): ProjectEngines {
  const running = new Map<string, EngineProcess>()
  const listeners = new Map<string, (update: OverviewUpdate) => void>()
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
      start: watch((spec: number, o: Parameters<ProjectEngine["start"]>[1]) => engine.start(spec, o))
    }
  }
  const engines: ProjectEngines = {
    start(path, onUpdate) {
      if (running.has(path)) return
      listeners.set(path, onUpdate)
      const started = spawn(path, (code) => {
        if (running.get(path) !== started) return
        running.set(path, { engine: exitedEngine(code), stop: () => {} })
        onUpdate({ ok: false, kind: "engineExited", code })
      })
      started.engine.subscribeOverview((update) => {
        if (!update.ok && "tag" in update) unauthorized(update.tag)
        onUpdate(update)
      })
      running.set(path, started)
    },
    stop(path) {
      running.get(path)?.stop()
      running.delete(path)
      listeners.delete(path)
    },
    reload(path) {
      const onUpdate = listeners.get(path)
      if (onUpdate === undefined) return
      running.get(path)?.stop()
      running.delete(path)
      engines.start(path, onUpdate)
    },
    reloadAll() {
      for (const path of [...listeners.keys()]) engines.reload(path)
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
  return { overview: fail, refresh: fail, pause: fail, resume: fail, start: fail, subscribeOverview: () => () => {} }
}
