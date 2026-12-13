/**
 * Captures the long-lived token `claude setup-token` prints (spec #35, ticket #43), from the output
 * of the terminal it runs in. What is not recognised yields nothing: the paste field stays the way
 * forward, so a changed format never stores a wrong secret.
 */

/** An OAuth token from `claude setup-token`: `sk-ant-oat<version>-` and base64url. */
const TOKEN = /sk-ant-oat\d{2}-[A-Za-z0-9_-]+/
const TOKEN_CHARS = /^[A-Za-z0-9_-]+$/
/** Shorter than this is not a whole token. */
const MIN_LENGTH = 40

/**
 * The output as the lines a person reads: cursor moves along a line (Ink spaces words with them)
 * become a space, other escape sequences and carriage returns go.
 */
function terminalLines(output: string): string[] {
  return (
    output
      // OSC strings (hyperlinks, colour queries), ended by BEL or ST.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences
      .replace(/\x1b\[[0-9;]*[CG]/g, " ")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences
      .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b[ -/]*[0-~]/g, "")
      .replace(/\r/g, "")
      .split("\n")
  )
}

/**
 * The token in `output`, or nothing. A token wrapped across lines is joined; it is taken only once
 * the line after it has ended (more of it could still arrive), or when the command has `ended`.
 */
export function captureSetupToken(output: string, { ended = false }: { readonly ended?: boolean } = {}): string | undefined {
  const lines = terminalLines(output)
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim()
    const match = TOKEN.exec(line)
    if (!match) continue
    let found = match[0]
    let last = i
    // A word longer than the line goes on in the next ones, which then hold nothing else.
    if (line.endsWith(found)) {
      while (last + 1 < lines.length && TOKEN_CHARS.test((lines[last + 1] ?? "").trim())) {
        last++
        found += (lines[last] ?? "").trim()
      }
    }
    const settled = ended || last + 1 < lines.length - 1
    if (!settled) return undefined
    if (found.length >= MIN_LENGTH) return found
  }
  return undefined
}

/** Output kept for the capture: far more than the command prints. */
const KEEP = 64 * 1024

/** Feeds a running command's output to the capture; `onToken` hears the token once. */
export function watchSetupToken(onToken: (token: string) => void): { write(chunk: string): void; end(): void } {
  let output = ""
  let done = false
  const check = (ended: boolean) => {
    if (done) return
    const token = captureSetupToken(output, { ended })
    if (token === undefined) return
    done = true
    onToken(token)
  }
  return {
    write(chunk) {
      output = (output + chunk).slice(-KEEP)
      check(false)
    },
    end: () => check(true)
  }
}

const MARKER = "sk-ant-oat"
/** A token, and the lines after it that hold nothing but more of it (Ink's wrapping). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences
const SHOWN_TOKEN = /sk-ant-oat\d{2}-[A-Za-z0-9_-]*(?:\r*\n(?:\x1b\[[0-9;]*[CG]|[ \t])*[A-Za-z0-9_-]+(?=[ \t]*\r*\n))*/g

/** `output` with every token in it replaced by dots. */
export function maskSetupToken(output: string): string {
  return output.replace(SHOWN_TOKEN, (found) => found.replace(/[A-Za-z0-9_-]/g, "•"))
}

/**
 * Keeps the token out of what is shown: output from the line where a token starts is held back, and
 * given out masked once `release` is called (the capture has run, or the command ended). Output
 * after that is masked as it comes.
 */
export function maskSetupTokenOutput(): { write(chunk: string): string; release(): string } {
  let held = ""
  let holding = false
  let released = false
  return {
    write(chunk) {
      if (holding) {
        held += chunk
        return ""
      }
      const text = held + chunk
      held = ""
      if (released) return maskSetupToken(text)
      const at = text.indexOf(MARKER)
      if (at >= 0) {
        const lineStart = text.lastIndexOf("\n", at) + 1
        held = text.slice(lineStart)
        holding = true
        return text.slice(0, lineStart)
      }
      // The marker may be cut by the end of the chunk: wait for the rest of it.
      for (let n = Math.min(MARKER.length - 1, text.length); n > 0; n--) {
        if (text.endsWith(MARKER.slice(0, n))) {
          held = text.slice(-n)
          return text.slice(0, -n)
        }
      }
      return text
    },
    release() {
      const text = maskSetupToken(held)
      held = ""
      holding = false
      released = true
      return text
    }
  }
}
