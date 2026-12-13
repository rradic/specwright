/**
 * A shell's commands as blocks (spec #50, ticket #66), read from the OSC 133 marks shell
 * integration prints: `A` a prompt starts, `B` the command line starts, `C` the command runs (with
 * `cmdline_url=` naming it, from our integration), `D;<exit>` it ended. A shell that never marks a
 * prompt is a plain terminal: no blocks, and its output passes through untouched.
 */

/** A command that ended: what ran, its exit status when the shell said, and how long it ran. */
export interface CommandBlock {
  readonly command: string
  readonly exitCode?: number
  readonly durationMs: number
}

/** The latest command, running or ended (with its exit status when the shell said), and its output as plain text. */
export interface LastCommand {
  readonly command: string
  readonly exitCode?: number
  readonly output: string
}

export interface ShellCommands {
  /**
   * Reads the shell's output and returns it as the panel gets it: unchanged, but for each
   * command's `D` mark, which gains `;duration=<ms>` so a panel drawing the output later (a view
   * that mounts again) shows the same blocks. A mark cut by the chunk's end is held back until whole.
   */
  feed(data: string): string
  /** Whether the shell has marked a prompt or a command, that is, runs with integration. */
  readonly integrated: boolean
  /** The commands that ended, oldest first (the latest `keep`). */
  blocks(): readonly CommandBlock[]
  last(): LastCommand | undefined
}

const OSC_133 = "\x1b]133;"
const BEL = "\x07"
const ST = "\x1b\\"
/** How much of the latest command's output is kept for ⌘I, in characters (its tail). */
const OUTPUT_KEPT = 200_000
/** A mark longer than this is not one we wrote; it is passed through as output. */
const MARK_MAX = 8_192

interface Running {
  command: string
  readonly started: number
  output: string
  exitCode?: number
}

export function createShellCommands({ now, keep = 1_000 }: { now: () => number; keep?: number }): ShellCommands {
  const blocks: CommandBlock[] = []
  let integrated = false
  let pending = ""
  /** What was typed after the prompt (`B`) until the command ran, when the shell does not name it. */
  let typed: string | undefined
  let running: Running | undefined
  let latest: Running | undefined

  const text = (data: string) => {
    if (data === "") return
    if (running !== undefined) running.output = (running.output + data).slice(-OUTPUT_KEPT)
    else if (typed !== undefined) typed = (typed + data).slice(-MARK_MAX)
  }

  const end = (exitCode: number | undefined): number | undefined => {
    if (running === undefined) return undefined
    if (exitCode !== undefined) running.exitCode = exitCode
    const durationMs = Math.max(0, now() - running.started)
    blocks.push({ command: running.command, ...(exitCode === undefined ? {} : { exitCode }), durationMs })
    if (blocks.length > keep) blocks.splice(0, blocks.length - keep)
    running = undefined
    return durationMs
  }

  /** Acts on one mark's body (`D;0`, `C;cmdline_url=…`) and returns the mark to forward. */
  const onMark = (body: string, raw: string): string => {
    integrated = true
    const [kind = "", ...params] = body.split(";")
    switch (kind) {
      case "A":
        end(undefined)
        typed = undefined
        return raw
      case "B":
        typed = ""
        return raw
      case "C": {
        end(undefined)
        const named = params.find((p) => p.startsWith("cmdline_url="))
        const command = named === undefined ? plainText(typed ?? "").trim() : decode(named.slice("cmdline_url=".length))
        typed = undefined
        running = { command, started: now(), output: "" }
        latest = running
        return raw
      }
      case "D": {
        const code = params.find((p) => /^-?\d+$/.test(p))
        const durationMs = end(code === undefined ? undefined : Number(code))
        if (durationMs === undefined) return raw
        return `${OSC_133}${["D", ...params, `duration=${durationMs}`].join(";")}${BEL}`
      }
      default:
        return raw
    }
  }

  return {
    feed(data) {
      let input = pending + data
      pending = ""
      let out = ""
      for (;;) {
        const at = input.indexOf(OSC_133)
        if (at < 0) {
          const cut = partialStart(input)
          text(input.slice(0, cut))
          out += input.slice(0, cut)
          pending = input.slice(cut)
          return out
        }
        text(input.slice(0, at))
        out += input.slice(0, at)
        const rest = input.slice(at + OSC_133.length)
        const bel = rest.indexOf(BEL)
        const st = rest.indexOf(ST)
        const stop = bel < 0 ? st : st < 0 ? bel : Math.min(bel, st)
        if (stop < 0) {
          if (rest.length > MARK_MAX) {
            // Not a mark of ours: let it through as output.
            text(input.slice(at))
            return out + input.slice(at)
          }
          pending = input.slice(at)
          return out
        }
        const length = stop === bel ? BEL.length : ST.length
        out += onMark(rest.slice(0, stop), input.slice(at, at + OSC_133.length + stop + length))
        input = rest.slice(stop + length)
      }
    },
    get integrated() {
      return integrated
    },
    blocks: () => [...blocks],
    last: () =>
      latest === undefined
        ? undefined
        : {
            command: latest.command,
            ...(latest.exitCode === undefined ? {} : { exitCode: latest.exitCode }),
            output: plainText(latest.output)
          }
  }
}

/** Where a trailing start of `OSC 133;` begins in `input` (its length when there is none). */
function partialStart(input: string): number {
  const from = input.lastIndexOf("\x1b")
  if (from < 0) return input.length
  return OSC_133.startsWith(input.slice(from)) ? from : input.length
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Terminal output as the text it shows: escapes (colours, titles, cursor moves) dropped, a carriage
 * return writing over its line from the start, lines joined with `\n`, trailing blank space trimmed.
 */
export function plainText(output: string): string {
  const lines: string[] = []
  let line = ""
  let column = 0
  let i = 0
  const put = (ch: string) => {
    line = line.slice(0, column) + ch + line.slice(column + 1)
    column += 1
  }
  while (i < output.length) {
    const ch = output[i] ?? ""
    const code = ch.charCodeAt(0)
    if (ch === "\x1b") {
      i = escapeEnd(output, i)
      continue
    }
    if (ch === "\n") {
      lines.push(line)
      line = ""
      column = 0
    } else if (ch === "\r") column = 0
    else if (ch === "\t" || (code >= 0x20 && code !== 0x7f)) put(ch)
    i += 1
  }
  lines.push(line)
  return lines.join("\n").trimEnd()
}

/** Where the escape sequence at `start` ends: OSC up to BEL or ST, CSI up to its final byte, else the escape and one character. */
function escapeEnd(text: string, start: number): number {
  const kind = text[start + 1]
  if (kind === "]") {
    for (let i = start + 2; i < text.length; i++) {
      if (text[i] === "\x07") return i + 1
      if (text[i] === "\x1b" && text[i + 1] === "\\") return i + 2
    }
    return text.length
  }
  if (kind === "[") {
    for (let i = start + 2; i < text.length; i++) {
      const code = text.charCodeAt(i)
      if (code >= 0x40 && code <= 0x7e) return i + 1
    }
    return text.length
  }
  return Math.min(text.length, start + 2)
}
