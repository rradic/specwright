/**
 * The terminal panel's shells (spec #50, ticket #65), run in the main process: several per project
 * window, each started in the project's root through the `Pty` port. Shells live while the window
 * is open and are never restored after a restart.
 */
import { createShellCommands, plainText, type ShellCommands } from "./commands.js"
import type { PtySize, SpawnPty } from "./pty.js"

/** What a project's window hears of its shells: output, with how much the shell has sent in all, or that it exited. */
export type TerminalEvent =
  | { readonly kind: "output"; readonly shell: string; readonly data: string; readonly end: number }
  | { readonly kind: "exit"; readonly shell: string; readonly code: number }

/**
 * A shell as the panel draws it: its tab number and its recent output, up to `end` characters sent
 * in all, and the command Specwright typed on its input line when it opened one (#68).
 */
export interface ShellView {
  readonly id: string
  readonly number: number
  readonly output: string
  readonly end: number
  readonly prepared?: string
}

/**
 * What ⌘I attaches of a shell (#66): its last command's output when the shell runs with
 * integration (zsh and bash), else its last 200 lines.
 */
export type ShellOutput =
  | { readonly source: "command"; readonly command: string; readonly exitCode?: number; readonly text: string }
  | { readonly source: "lines"; readonly text: string }

/** How many lines ⌘I takes of a shell without integration. */
export const FALLBACK_LINES = 200

export interface TerminalsOptions {
  readonly spawn: SpawnPty
  /** Sends an event to the project's window. */
  readonly emit: (project: string, event: TerminalEvent) => void
  /** How many characters of each shell's latest output `list` keeps for a panel that mounts again. */
  readonly scrollback?: number
  /** The clock commands are timed by, in milliseconds. */
  readonly now?: () => number
}

export interface Terminals {
  /**
   * Starts a shell in the project's root. A `prepared` command (#68) is typed on its input line
   * once the shell first shows output (its prompt), without a newline: it runs only when the user
   * presses Enter (Actions 2, 3). A command holding a line break is refused, as it would run.
   */
  open(project: string, size: PtySize, prepared?: string): ShellView
  write(shell: string, data: string): void
  resize(shell: string, size: PtySize): void
  /** Ends a shell. */
  close(shell: string): void
  /** Ends every shell of the project (its window closed). */
  closeAll(project: string): void
  /** The project's open shells, in the order they opened. */
  list(project: string): readonly ShellView[]
  /** What ⌘I attaches of the shell; `undefined` when it has shown nothing yet or is not open. */
  lastOutput(shell: string): ShellOutput | undefined
}

/** About 2,000 lines of 100 columns. */
const SCROLLBACK = 200_000

interface Shell {
  readonly id: string
  readonly project: string
  readonly number: number
  readonly pty: ReturnType<SpawnPty>
  readonly commands: ShellCommands
  /** The prepared command: typed at the shell's first output, and dropped at the user's first input. */
  prepared?: string
  /** The prepared command has been typed. */
  typed: boolean
  output: string
  end: number
}

const view = ({ id, number, output, end, prepared }: Shell): ShellView => ({
  id,
  number,
  output,
  end,
  ...(prepared === undefined ? {} : { prepared })
})

export function createTerminals({ spawn, emit, scrollback = SCROLLBACK, now = Date.now }: TerminalsOptions): Terminals {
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
    open(project, size, prepared) {
      if (prepared !== undefined && /[\r\n]/.test(prepared))
        throw new Error("A prepared command can't hold a line break: it would run by itself.")
      const id = `shell-${++next}`
      const number = (numbers.get(project) ?? 0) + 1
      numbers.set(project, number)
      const pty = spawn({ cwd: project, cols: size.cols, rows: size.rows })
      const shell: Shell = {
        id,
        project,
        number,
        pty,
        commands: createShellCommands({ now }),
        ...(prepared === undefined || prepared === "" ? {} : { prepared }),
        typed: false,
        output: "",
        end: 0
      }
      shells.set(id, shell)
      pty.onData((raw) => {
        if (shells.get(id) !== shell) return
        // Typed only once the shell reads its input line: keys sent before it starts could be lost.
        if (!shell.typed && shell.prepared !== undefined) {
          shell.typed = true
          pty.write(shell.prepared)
        }
        // Each command's end gains its duration, so a view that mounts later draws the same blocks.
        const data = shell.commands.feed(raw)
        if (data === "") return
        shell.output = (shell.output + data).slice(-scrollback)
        shell.end += data.length
        emit(project, { kind: "output", shell: id, data, end: shell.end })
      })
      pty.onExit(({ exitCode }) => {
        if (shells.get(id) !== shell) return
        shells.delete(id)
        emit(project, { kind: "exit", shell: id, code: exitCode })
      })
      return view(shell)
    },
    write(id, data) {
      const shell = shells.get(id)
      if (shell === undefined) return
      // The user has taken the input line over: the label no longer describes it.
      delete shell.prepared
      shell.pty.write(data)
    },
    resize: (id, size) => shells.get(id)?.pty.resize(size),
    close,
    closeAll(project) {
      for (const shell of [...shells.values()]) if (shell.project === project) close(shell.id)
      numbers.delete(project)
    },
    list: (project) => [...shells.values()].filter((shell) => shell.project === project).map(view),
    lastOutput(id) {
      const shell = shells.get(id)
      if (shell === undefined) return undefined
      const last = shell.commands.last()
      if (last !== undefined) {
        const { command, exitCode, output } = last
        return { source: "command", command, ...(exitCode === undefined ? {} : { exitCode }), text: output }
      }
      const text = plainText(shell.output).split("\n").slice(-FALLBACK_LINES).join("\n")
      return text === "" ? undefined : { source: "lines", text }
    }
  }
}
