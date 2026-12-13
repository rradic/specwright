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
