import { execFile } from "node:child_process"

const MARK = "__SPECWRIGHT_PATH__"

/**
 * The PATH the user's login shell sets up (spec #35, ticket #43). An app opened from the Finder gets
 * launchd's bare PATH, without `~/.local/bin` or Homebrew, so `claude` and `gh` would look missing;
 * main adopts this PATH at launch. Nothing when the shell fails or takes over 5 s.
 */
export function loginShellPath(shell: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`], { timeout: 5000 }, (error, stdout) => {
      const found = error ? undefined : new RegExp(`${MARK}(.*)${MARK}`).exec(stdout)?.[1]
      resolve(found || undefined)
    })
  })
}
