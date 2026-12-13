/**
 * The terminal panel's shells (spec #50, ticket #65), run in the main process: several per project
 * window, each started in the project's root through the `Pty` port. Shells live while the window
 * is open and are never restored after a restart.
 */
import type { PtySize, SpawnPty } from "./pty.js"

/** What a project's window hears of its shells: output, with how much the shell has sent in all, or that it exited. */
export type TerminalEvent =
  | { readonly kind: "output"; readonly shell: string; readonly data: string; readonly end: number }
  | { readonly kind: "exit"; readonly shell: string; readonly code: number }

/** A shell as the panel draws it: its tab number and its recent output, up to `end` characters sent in all. */
export interface ShellView {
  readonly id: string
  readonly number: number
  readonly output: string
  readonly end: number
}

export interface TerminalsOptions {
  readonly spawn: SpawnPty
  /** Sends an event to the project's window. */
  readonly emit: (project: string, event: TerminalEvent) => void
  /** How many characters of each shell's latest output `list` keeps for a panel that mounts again. */
  readonly scrollback?: number
}

export interface Terminals {
  /** Starts a shell in the project's root. */
  open(project: string, size: PtySize): ShellView
  write(shell: string, data: string): void
  resize(shell: string, size: PtySize): void
  /** Ends a shell. */
  close(shell: string): void
  /** Ends every shell of the project (its window closed). */
  closeAll(project: string): void
  /** The project's open shells, in the order they opened. */
  list(project: string): readonly ShellView[]
}

/** About 2,000 lines of 100 columns. */
const SCROLLBACK = 200_000

interface Shell {
  readonly id: string
  readonly project: string
  readonly number: number
  readonly pty: ReturnType<SpawnPty>
  output: string
  end: number
}

export function createTerminals({ spawn, emit, scrollback = SCROLLBACK }: TerminalsOptions): Terminals {
  const shells = new Map<string, Shell>()
  const numbers = new Map<string, number>()
  let next = 0

  const close = (id: string) => {
    const shell = shells.get(id)
    if (shell === undefined) return
    shells.delete(id)
    shell.pty.kill()
  }

  return {
    open(project, size) {
      const id = `shell-${++next}`
      const number = (numbers.get(project) ?? 0) + 1
      numbers.set(project, number)
      const pty = spawn({ cwd: project, cols: size.cols, rows: size.rows })
      const shell: Shell = { id, project, number, pty, output: "", end: 0 }
      shells.set(id, shell)
      pty.onData((data) => {
        if (shells.get(id) !== shell) return
        shell.output = (shell.output + data).slice(-scrollback)
        shell.end += data.length
        emit(project, { kind: "output", shell: id, data, end: shell.end })
      })
      pty.onExit(({ exitCode }) => {
        if (shells.get(id) !== shell) return
        shells.delete(id)
        emit(project, { kind: "exit", shell: id, code: exitCode })
      })
      return { id, number, output: "", end: 0 }
    },
    write: (id, data) => shells.get(id)?.pty.write(data),
    resize: (id, size) => shells.get(id)?.pty.resize(size),
    close,
    closeAll(project) {
      for (const shell of [...shells.values()]) if (shell.project === project) close(shell.id)
      numbers.delete(project)
    },
    list: (project) =>
      [...shells.values()].filter((shell) => shell.project === project).map(({ id, number, output, end }) => ({ id, number, output, end }))
  }
}
