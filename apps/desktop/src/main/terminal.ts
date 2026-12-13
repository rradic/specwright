import { maskSetupTokenOutput, watchSetupToken } from "@specwright/engine"
import { type EventName, type EventPayloadOf, eventChannel, type SaveCredentialResult, type TerminalSize } from "../shared/bridge"

/** What main needs of a node-pty process. */
export interface Pty {
  onData(listener: (data: string) => void): void
  onExit(listener: (event: { exitCode: number }) => void): void
  write(data: string): void
  kill(): void
}

export interface SetupTokenTerminalsDeps {
  /** Runs `claude setup-token` in a pty of this size (node-pty in the app). */
  readonly spawn: (size: TerminalSize) => Pty
  /** Seals and stores the captured token (the engine's `storeClaudeCredential`). */
  readonly store: (token: string) => Promise<SaveCredentialResult>
  /** Sends a bridge event to the project's window. */
  readonly send: (project: string, ipcName: string, payload: unknown) => void
}

export interface SetupTokenTerminals {
  /** Starts `claude setup-token` for the project's window, ending the one it had. */
  start(project: string, size: TerminalSize): void
  input(project: string, data: string): void
  /** Ends the project's command, if any (its window closed). */
  stop(project: string): void
}

/**
 * The embedded terminal of onboarding (spec #35, ticket #43): one `claude setup-token` per project
 * window. Its output goes to the window and through the engine's capture; a captured token is stored
 * at once and the window told what was stored, so the secret never crosses to the renderer: output from the line holding the token is held back and shown masked.
 */
export function createSetupTokenTerminals({ spawn, store, send }: SetupTokenTerminalsDeps): SetupTokenTerminals {
  const running = new Map<string, Pty>()
  const emit = <Name extends EventName>(project: string, name: Name, payload: EventPayloadOf<Name>) =>
    send(project, eventChannel(name), payload)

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
      const watch = watchSetupToken((token) => {
        const shown = mask.release()
        if (shown !== "") emit(project, "terminalOutput", shown)
        void store(token).then((result) => emit(project, "claudeCaptured", result))
      })
      pty.onData((data) => {
        if (running.get(project) !== pty) return
        const shown = mask.write(data)
        if (shown !== "") emit(project, "terminalOutput", shown)
        watch.write(data)
      })
      pty.onExit(({ exitCode }) => {
        if (running.get(project) !== pty) return
        watch.end()
        const rest = mask.release()
        if (rest !== "") emit(project, "terminalOutput", rest)
        running.delete(project)
        emit(project, "terminalExit", exitCode)
      })
    },
    input: (project, data) => running.get(project)?.write(data),
    stop
  }
}
