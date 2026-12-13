/**
 * The git prerequisites a lane needs, each one call so onboarding and the Overview offer them as
 * buttons (ADR 0003): a repository, an identity to commit under, and a first commit to branch from.
 */
import { simpleGit } from "simple-git"

/** `git init` with HEAD on the chosen base branch; refuses a folder already in a repository or a base that is no branch name. */
export async function initializeGit(root: string, base: string): Promise<void> {
  const git = simpleGit(root)
  const branch = await git.raw(["check-ref-format", "--branch", base]).then(
    (out) => out.trim(),
    () => undefined
  )
  if (branch === undefined || branch !== base) throw new Error(`Not a branch name: ${base}`)
  if (await insideWorkTree(root)) throw new Error(`${root} is already in a git repository`)
  await git.init()
  // `git init -b` needs git 2.28; pointing the unborn HEAD at the branch works on any version.
  await git.raw(["symbolic-ref", "HEAD", `refs/heads/${base}`])
}

/** Sets `user.name` and `user.email` in the repository's own config; refuses a blank one, writing nothing. */
export async function setGitIdentity(root: string, identity: { readonly name: string; readonly email: string }): Promise<void> {
  const name = identity.name.trim()
  const email = identity.email.trim()
  if (name === "" || email === "") throw new Error("Both a name and an email are needed")
  const git = simpleGit(root)
  await git.addConfig("user.name", name, false, "local")
  await git.addConfig("user.email", email, false, "local")
}

/**
 * The repository's first commit, of everything not ignored: the onboarding files and the code
 * they describe, so a lane's worktree has both. Refuses a repository that already has commits.
 */
export async function createInitialCommit(root: string): Promise<void> {
  const git = simpleGit(root)
  const head = await git.raw(["rev-parse", "--verify", "-q", "HEAD"]).then(
    (out) => out.trim(),
    () => ""
  )
  if (head !== "") throw new Error("The repository already has commits")
  await git.add(["-A"])
  await git.commit("Initial commit")
}

async function insideWorkTree(root: string): Promise<boolean> {
  return simpleGit(root)
    .raw(["rev-parse", "--is-inside-work-tree"])
    .then(
      (out) => out.trim() === "true",
      () => false
    )
}
