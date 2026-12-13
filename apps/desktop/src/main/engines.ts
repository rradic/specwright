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
}

/**
 * One engine process per open project (spec #35, ticket #38); `spawn` forks the utility process and
 * calls `onExit` if it ends on its own. An engine that exited is reported to its window as the
 * Overview's reason, and every later call is answered with it until the window closes.
 */
export function createProjectEngines(spawn: (path: string, onExit: (code: number) => void) => EngineProcess): ProjectEngines {
  const running = new Map<string, EngineProcess>()
  const listeners = new Map<string, (update: OverviewUpdate) => void>()
  const engines: ProjectEngines = {
    start(path, onUpdate) {
      if (running.has(path)) return
      listeners.set(path, onUpdate)
      const started = spawn(path, (code) => {
        if (running.get(path) !== started) return
        running.set(path, { engine: exitedEngine(code), stop: () => {} })
        onUpdate({ ok: false, kind: "engineExited", code })
      })
      started.engine.subscribeOverview(onUpdate)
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
    get(path) {
      const found = running.get(path)
      if (!found) throw new Error(`No engine is running for ${path}.`)
      return found.engine
    }
  }
  return engines
}

/** Calls reject with the tag `engineExited` and the exit code as the message; the renderer words it. */
function exitedEngine(code: number): EngineProcess["engine"] {
  const fail = () => Promise.reject(Object.assign(new Error(String(code)), { _tag: ENGINE_EXITED }))
  return { overview: fail, refresh: fail, pause: fail, resume: fail, start: fail, subscribeOverview: () => () => {} }
}
