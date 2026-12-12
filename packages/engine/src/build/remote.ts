/**
 * The engine's talks with the lane's remote (spec #19): over HTTPS to `github.repo`, the GitHub
 * token handed to the one git command through `GIT_ASKPASS` and its environment, never written to
 * `.git/config`, a file or an argument. Plain `child_process`, not simple-git, whose safety checks
 * refuse a custom askpass.
 */
import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

/** The remote a `github.repo` such as `owner/name` is fetched from and pushed to. */
export const githubRemote = (repo: string) => `https://github.com/${repo}.git`

/** A script that answers git's username prompt with `x-access-token` and its password prompt with the token from its env. */
const askpassScript = async () => {
  const dir = await mkdtemp(join(tmpdir(), "specwright-askpass-"))
  const file = join(dir, "askpass.sh")
  await writeFile(file, '#!/bin/sh\ncase "$1" in\n  Username*) echo x-access-token ;;\n  *) echo "$SPECWRIGHT_GIT_TOKEN" ;;\nesac\n', {
    mode: 0o700
  })
  return file
}

export interface Remote {
  readonly url: string
  readonly token: string | undefined
}

async function remoteGit(cwd: string, remote: Remote, args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  const script = remote.token === undefined ? undefined : await askpassScript()
  if (script !== undefined) Object.assign(env, { GIT_ASKPASS: script, SPECWRIGHT_GIT_TOKEN: remote.token })
  return await new Promise<string>((resolve, reject) => {
    // Hooks (the repo's, which agents can write) must not inherit the token.
    const child = spawn("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, env })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString()
    })
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString()
    })
    child.on("error", reject)
    child.on("close", (code) =>
      code === 0 ? resolve(stdout) : reject(new Error(`git ${args[0]} failed: ${stderr.trim() || `exit ${code}`}`))
    )
  }).finally(() => (script ? rm(dirname(script), { recursive: true, force: true }) : undefined))
}

/** Fetches the remote's `branch` and returns its commit. */
export async function fetchBranch(cwd: string, remote: Remote, branch: string): Promise<string> {
  await remoteGit(cwd, remote, ["fetch", "--quiet", "--no-tags", remote.url, `refs/heads/${branch}`])
  return (await remoteGit(cwd, remote, ["rev-parse", "FETCH_HEAD"])).trim()
}

/** The remote's commit for `branch`, `undefined` when the remote has no such branch. */
export async function remoteHead(cwd: string, remote: Remote, branch: string): Promise<string | undefined> {
  const out = await remoteGit(cwd, remote, ["ls-remote", remote.url, `refs/heads/${branch}`])
  return out.split(/\s/)[0] || undefined
}

/** Pushes `branch`, replacing the remote's only while it is still `expected`: a lost lease throws. */
export async function pushWithLease(cwd: string, remote: Remote, branch: string, expected: string): Promise<void> {
  const ref = `refs/heads/${branch}`
  await remoteGit(cwd, remote, ["push", "--quiet", `--force-with-lease=${ref}:${expected}`, remote.url, `${branch}:${ref}`])
}

/** Pushes `branch` without force: a remote branch with commits this one lacks refuses, and that throws. */
export async function push(cwd: string, remote: Remote, branch: string): Promise<void> {
  await remoteGit(cwd, remote, ["push", "--quiet", remote.url, `${branch}:refs/heads/${branch}`])
}
