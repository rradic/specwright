import { maskSetupTokenOutput, watchSetupToken } from "../claude-auth/setup-token.js"
import type { Pty, PtySize } from "./pty.js"

/** What a project's window is told about its `claude setup-token` command. */
export type SetupTokenEvent<Result> =
  | { readonly type: "output"; readonly data: string }
  | { readonly type: "captured"; readonly result: Result }
  | { readonly type: "exit"; readonly code: number }

export interface SetupTokenTerminalsOptions<Result> {
  /** Runs `claude setup-token` in a pty of this size (node-pty in the app). */
  readonly spawn: (size: PtySize) => Pty
  /** Seals and stores the captured token (the engine's `storeClaudeCredential`). */
  readonly store: (token: string) => Promise<Result>
  /** Tells the project's window. */
  readonly emit: (project: string, event: SetupTokenEvent<Result>) => void
}

export interface SetupTokenTerminals {
  /** Starts `claude setup-token` for the project's window, ending the one it had. */
  start(project: string, size: PtySize): void
  input(project: string, data: string): void
  /** Ends the project's command, if any (its window closed). */
  stop(project: string): void
}

/**
 * The embedded terminal of onboarding (spec #35, ticket #43): one `claude setup-token` per project
 * window, over the same `Pty` port as the panel's shells. Its output goes to the window and through
 * the capture; a captured token is stored at once and the window told what was stored, so the secret
 * never crosses to the renderer: output from the line holding the token is held back and shown masked.
 */
export function createSetupTokenTerminals<Result>({ spawn, store, emit }: SetupTokenTerminalsOptions<Result>): SetupTokenTerminals {
  const running = new Map<string, Pty>()

  const stop = (project: string) => {
    running.get(project)?.kill()
    running.delete(project)
  }

  return {
    start(project, size) {
      stop(project)
      const pty = spawn(size)
      running.set(project, pty)
      const mask = maskSetupTokenOutput()
      const show = (data: string) => {
        if (data !== "") emit(project, { type: "output", data })
      }
      const watch = watchSetupToken((token) => {
        show(mask.release())
        void store(token).then((result) => emit(project, { type: "captured", result }))
      })
      pty.onData((data) => {
        if (running.get(project) !== pty) return
        show(mask.write(data))
        watch.write(data)
      })
      pty.onExit(({ exitCode }) => {
        if (running.get(project) !== pty) return
        watch.end()
        show(mask.release())
        running.delete(project)
        emit(project, { type: "exit", code: exitCode })
      })
    },
    input: (project, data) => running.get(project)?.write(data),
    stop
  }
}
