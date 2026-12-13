/**
 * What onboarding reads from a folder before it asks anything (spec #35, docs/brief.md §8): git
 * state, remotes, the base branch, the stack and the knowledge the repo already has.
 */
import { constants } from "node:fs"
import { access, readdir } from "node:fs/promises"
import { delimiter, join, resolve } from "node:path"
import { simpleGit } from "simple-git"
import { CONFIG_FILE } from "../config.js"

export interface Remote {
  readonly name: string
  readonly url: string
}

export interface RepoScan {
  /** The folder, absolute. */
  readonly root: string
  /** Whether the folder is inside a git work tree. */
  readonly git: boolean
  readonly hasCommits: boolean
  /** The effective `user.name` and `user.email`; each absent when unset. */
  readonly identity: { readonly name?: string; readonly email?: string }
  readonly remotes: readonly Remote[]
  /** `owner/name` of the GitHub remote, `origin` first; absent without one. */
  readonly github?: string
  /** The branch `origin/HEAD` points to, without `origin/`. */
  readonly originHead?: string
  /** The checked-out branch, also on a repository with no commits yet. */
  readonly currentBranch?: string
  /** What the repo is built with, e.g. `Node.js`, `pnpm`, `TypeScript`. */
  readonly stack: readonly string[]
  readonly claudeMd: boolean
  /** Skill names, the folders under `.claude/skills/`. */
  readonly skills: readonly string[]
  /** The ADR folder, relative to the root with a trailing slash. */
  readonly adr?: string
  /** The glossary file, relative to the root. */
  readonly glossary?: string
  /** Whether `.specwright/project.yaml` exists. */
  readonly config: boolean
  /** Whether `gh` is on the PATH. */
  readonly gh: boolean
  /** Whether `claude` is on the PATH. */
  readonly claude: boolean
}

/** What a lane needs from git that the folder lacks: a repository, an identity to commit under, a first commit. */
export type Prerequisite = "git" | "identity" | "commits"

/** The prerequisites `scan` found missing, in the order they are met: a repository first, a commit last (it needs the identity). */
export function missingPrerequisites(scan: RepoScan): Prerequisite[] {
  if (!scan.git) return ["git"]
  const missing: Prerequisite[] = []
  if (scan.identity.name === undefined || scan.identity.email === undefined) missing.push("identity")
  if (!scan.hasCommits) missing.push("commits")
  return missing
}

/** What the folder lacks from git before a lane can be cut: one scan and its prerequisites, for the Overview. */
export async function gitPrerequisites(folder: string, options: ScanOptions = {}): Promise<Prerequisite[]> {
  return missingPrerequisites(await scanRepo(folder, options))
}

export interface ScanOptions {
  /** The PATH searched for `gh` and `claude`; `process.env.PATH` by default. */
  readonly path?: string
}

export const ADR_FOLDERS = ["docs/adr/", "docs/adrs/", "docs/decisions/", "doc/adr/", "adr/", "architecture/decisions/"]
export const GLOSSARIES = ["GLOSSARY.md", "docs/GLOSSARY.md", "glossary.md", "docs/glossary.md"]

/** Marker file → the stack hint it gives, in the order hints are listed. */
const STACK: ReadonlyArray<readonly [string, string]> = [
  ["package.json", "Node.js"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "Yarn"],
  ["package-lock.json", "npm"],
  ["tsconfig.json", "TypeScript"],
  ["Cargo.toml", "Rust"],
  ["go.mod", "Go"],
  ["pyproject.toml", "Python"],
  ["requirements.txt", "Python"],
  ["Gemfile", "Ruby"],
  ["pom.xml", "Java"],
  ["build.gradle", "Java"],
  ["build.gradle.kts", "Kotlin"],
  ["Package.swift", "Swift"]
]

export async function scanRepo(folder: string, options: ScanOptions = {}): Promise<RepoScan> {
  const root = resolve(folder)
  const path = options.path ?? process.env.PATH ?? ""
  const [gitState, stack, claudeMd, skills, adr, glossary, config, gh, claude] = await Promise.all([
    scanGit(root),
    stackHints(root),
    exists(join(root, "CLAUDE.md")),
    subfolders(join(root, ".claude", "skills")),
    firstExisting(root, ADR_FOLDERS),
    firstExisting(root, GLOSSARIES),
    exists(join(root, CONFIG_FILE)),
    onPath("gh", path),
    onPath("claude", path)
  ])
  return {
    root,
    ...gitState,
    stack,
    claudeMd,
    skills,
    ...(adr === undefined ? {} : { adr }),
    ...(glossary === undefined ? {} : { glossary }),
    config,
    gh,
    claude
  }
}

type GitState = Pick<RepoScan, "git" | "hasCommits" | "identity" | "remotes" | "github" | "originHead" | "currentBranch">

async function scanGit(root: string): Promise<GitState> {
  const git = simpleGit(root)
  const run = (args: string[]): Promise<string | undefined> =>
    git.raw(args).then(
      (out) => out.trim() || undefined,
      () => undefined
    )
  if ((await run(["rev-parse", "--is-inside-work-tree"])) !== "true") {
    return { git: false, hasCommits: false, identity: {}, remotes: [] }
  }
  const [head, name, email, remoteList, originHead, currentBranch] = await Promise.all([
    run(["rev-parse", "--verify", "-q", "HEAD"]),
    run(["config", "user.name"]),
    run(["config", "user.email"]),
    run(["remote", "-v"]),
    run(["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]),
    run(["symbolic-ref", "-q", "--short", "HEAD"])
  ])
  const remotes = parseRemotes(remoteList ?? "")
  const ordered = [...remotes.filter((r) => r.name === "origin"), ...remotes.filter((r) => r.name !== "origin")]
  const github = ordered.map((r) => githubRepo(r.url)).find((repo) => repo !== undefined)
  return {
    git: true,
    hasCommits: head !== undefined,
    identity: { ...(name === undefined ? {} : { name }), ...(email === undefined ? {} : { email }) },
    remotes,
    ...(github === undefined ? {} : { github }),
    ...(originHead === undefined ? {} : { originHead: originHead.replace(/^origin\//, "") }),
    ...(currentBranch === undefined ? {} : { currentBranch })
  }
}

/** `git remote -v` lists each remote twice (fetch and push); one entry per name, its fetch URL. */
function parseRemotes(listing: string): Remote[] {
  const remotes = new Map<string, string>()
  for (const line of listing.split("\n")) {
    const [name, url] = line.split(/\s+/)
    if (name && url && !remotes.has(name)) remotes.set(name, url)
  }
  return [...remotes].map(([name, url]) => ({ name, url }))
}

/** `owner/name` from `git@github.com:o/n.git`, `ssh://git@github.com/o/n` or `https://github.com/o/n.git`. */
export function githubRepo(url: string): string | undefined {
  const match =
    /^(?:git@github\.com:|(?:ssh:\/\/)?git@github\.com\/|https?:\/\/(?:[^@/]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  return match ? `${match[1]}/${match[2]}` : undefined
}

async function stackHints(root: string): Promise<string[]> {
  const found = await Promise.all(STACK.map(async ([file, hint]) => ((await exists(join(root, file))) ? hint : undefined)))
  return [...new Set(found.filter((hint) => hint !== undefined))]
}

async function subfolders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
}

export async function firstExisting(root: string, candidates: readonly string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (await exists(join(root, candidate))) return candidate
  }
  return undefined
}

/** Whether `command` is an executable in a folder of `path` (`process.env.PATH` by default). */
export async function onPath(command: string, path: string = process.env.PATH ?? ""): Promise<boolean> {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    if (await exists(join(dir, command), constants.X_OK)) return true
  }
  return false
}

async function exists(path: string, mode: number = constants.F_OK): Promise<boolean> {
  return access(path, mode).then(
    () => true,
    () => false
  )
}
