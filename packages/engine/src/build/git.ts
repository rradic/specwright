/** The engine's git on the host (spec #19): lanes, worktrees under `.specwright/worktrees/`, the host's identity. */
import { rm } from "node:fs/promises"
import { simpleGit } from "simple-git"

export class Git {
  constructor(private readonly dir: string) {}
  raw(args: readonly string[]): Promise<string> {
    return simpleGit(this.dir).raw([...args])
  }
  async hasBranch(branch: string): Promise<boolean> {
    return (await this.raw(["branch", "--list", branch])).trim() !== ""
  }
}

/** `Ticket graph: read-only DAG` → `ticket-graph-read-only-dag`, at most 40 characters (main.ts's slug). */
const slug = (title: string) =>
  title
    .replace(/^Spec:\s*/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")

/** A new lane's name (ADR 0002): `spec-<n>-<slug>` from the spec's title. */
export const laneName = (spec: number, title: string) => `spec-${spec}-${slug(title) || "spec"}`

/** The host's git identity, which every commit carries; `env` hands it to the sandbox's agents. */
export async function gitIdentity(root: string): Promise<{ name: string | undefined; env: Record<string, string> }> {
  // `git config --get`, not simple-git's `getConfig`, which reads every config file and ignores `GIT_CONFIG_GLOBAL`.
  const read = (key: string) =>
    simpleGit(root)
      .raw(["config", "--get", key])
      .then(
        (v) => v.trim() || undefined,
        () => undefined
      )
  const name = await read("user.name")
  const email = await read("user.email")
  const env: Record<string, string> = {}
  if (name) Object.assign(env, { GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name })
  if (email) Object.assign(env, { GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email })
  return { name, env }
}

/**
 * Checks `branch` out at `path`, cutting it from `from` when it doesn't exist. `--force` because a
 * worktree removed by `removeWorktree` stays registered until git prunes it.
 */
export async function addWorktree(root: string, path: string, branch: string, from?: string): Promise<void> {
  const git = new Git(root)
  const cut = from !== undefined && !(await git.hasBranch(branch))
  await git.raw(["worktree", "add", "--force", ...(cut ? ["-b", branch, path, from] : [path, branch])])
}

/**
 * Frees the worktree's branch and deletes its folder. Not `git worktree remove`: a sandbox sharing
 * `.git` with its host refuses it, and git prunes the stale entry itself.
 */
export async function removeWorktree(path: string): Promise<void> {
  await new Git(path).raw(["checkout", "--detach"])
  await rm(path, { recursive: true, force: true })
}
