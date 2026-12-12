/**
 * The local tracker's watcher (spec #11, brief §5): a change under the specs folder, or to a local
 * branch, reaches the subscriber at once, so files edited outside the IDE show without a reload.
 */
import { type FSWatcher, watch as fsWatch } from "node:fs"
import { join } from "node:path"
import { simpleGit } from "simple-git"
import type { Change } from "../tracker.js"
import { Unavailable } from "../tracker.js"

/** A burst of events (an editor's save, a commit's ref writes) within this window is one notification. */
const DEBOUNCE_MS = 100

/** A steady stream of events still notifies at least this often, so "at once" holds in a long burst. */
const MAX_WAIT_MS = 500

/** The files in a git dir whose change moves a branch or `HEAD`; the rest (index, logs, locks) are noise. */
const REF_FILES = new Set(["HEAD", "packed-refs"])

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Watches `specsDir` recursively and, in git, `HEAD`, `refs/heads` and `packed-refs`; resolves to a
 * function that closes every watcher. `Unavailable` when a folder can't be watched.
 */
export async function watch(root: string, specsDir: string, onChange: (change: Change) => void): Promise<() => void> {
  // In a linked worktree `HEAD` is the worktree's own, while branches live in the common git dir.
  let gitDir: string
  let commonDir: string
  try {
    const out = await simpleGit(root).raw(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])
    ;[gitDir = "", commonDir = ""] = out.trim().split("\n")
  } catch (e) {
    throw new Unavailable(`Can't find the git folder of ${root}: ${message(e)}`)
  }

  let pending: { files: boolean; refs: boolean } | undefined
  let timer: NodeJS.Timeout | undefined
  let burstStart = 0
  const note = (kind: "files" | "refs") => {
    if (!pending) burstStart = Date.now()
    pending = { files: false, refs: false, ...pending, [kind]: true }
    clearTimeout(timer)
    const wait = Math.min(DEBOUNCE_MS, Math.max(0, burstStart + MAX_WAIT_MS - Date.now()))
    timer = setTimeout(() => {
      const change = pending
      pending = undefined
      if (change) onChange(change)
    }, wait)
  }

  const watchers: FSWatcher[] = []
  const close = () => {
    clearTimeout(timer)
    pending = undefined
    for (const w of watchers.splice(0)) w.close()
  }
  const open = (path: string, recursive: boolean, accept: (name: string | null) => boolean, kind: "files" | "refs") => {
    const w = fsWatch(path, { recursive }, (_event, name) => {
      if (accept(name)) note(kind)
    })
    // An error (the folder deleted under us) ends that watcher. Say so with a change of both kinds,
    // so the subscriber re-reads everything instead of going quietly stale.
    w.on("error", () => {
      w.close()
      note("files")
      note("refs")
    })
    watchers.push(w)
  }

  try {
    open(join(root, specsDir), true, () => true, "files")
    // Git replaces `HEAD` and `packed-refs` by renaming a lock file over them, which a watch on the
    // file itself would lose after the first write; so their folder is watched, filtered by name.
    const refFile = (name: string | null) => name !== null && REF_FILES.has(name)
    open(gitDir, false, refFile, "refs")
    if (commonDir !== gitDir) open(commonDir, false, (name) => name === "packed-refs", "refs")
    open(join(commonDir, "refs", "heads"), true, (name) => name === null || !name.endsWith(".lock"), "refs")
  } catch (e) {
    close()
    throw new Unavailable(`Can't watch ${root} for changes: ${message(e)}`)
  }
  return close
}
