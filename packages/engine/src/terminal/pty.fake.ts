/** Stand-in ptys a test drives by hand: each records how it was started, what was written, its sizes and whether it was killed. */
import type { PtyOptions, PtySize, SpawnPty } from "./pty.js"

export interface FakePty {
  readonly options: PtyOptions
  readonly written: string[]
  readonly sizes: PtySize[]
  readonly killed: boolean
  /** Plays output from the shell. */
  data(data: string): void
  /** Plays the shell exiting. */
  exit(code: number): void
}

export function fakePtys(): { readonly spawn: SpawnPty; readonly made: FakePty[] } {
  const made: FakePty[] = []
  const spawn: SpawnPty = (options) => {
    const onData: ((data: string) => void)[] = []
    const onExit: ((event: { exitCode: number }) => void)[] = []
    const state = { killed: false }
    const pty: FakePty = {
      options,
      written: [],
      sizes: [],
      get killed() {
        return state.killed
      },
      data: (data) => {
        for (const listener of onData) listener(data)
      },
      exit: (exitCode) => {
        for (const listener of onExit) listener({ exitCode })
      }
    }
    made.push(pty)
    return {
      onData: (listener) => void onData.push(listener),
      onExit: (listener) => void onExit.push(listener),
      write: (data) => void pty.written.push(data),
      resize: (size) => void pty.sizes.push(size),
      kill: () => {
        state.killed = true
      }
    }
  }
  return { spawn, made }
}
