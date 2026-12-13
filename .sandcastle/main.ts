// Builds Specwright: runs one spec's GitHub sub-issues through AFK agents, on one lane.
// See docs/agents/sandcastle.md.
//
// Usage:
//   pnpm sandcastle --spec 1                   # build spec #1 on its lane
//   pnpm sandcastle --spec 1 --dry-run         # print touch sets and round 1, touch nothing
//
// Flags: --parallel <n> tickets per round (default 4), --rounds <n> (default 12),
//        --no-push (keep the lane local, open no PR).
//
// TOPOLOGY (docs/agents/issue-tracker.md, ADR 0002):
//
//   origin/main
//    └─● spec-<n>-<slug>   the lane: one spec, forked from origin/main, rebased on it each round
//        ├─● issue-<a>     a worktree per ticket, cut from the lane tip,
//        ├─● issue-<b>     reviewed, rebased onto the lane, merged --no-ff,
//        └─● …             then deleted
//      → a draft PR to main whose body says `Closes #<spec>` once every sub-issue is closed.
//        A ticket closes when it merges into the lane.
//
// The lane's slug comes from the spec's title when the lane is first made; afterwards the lane is
// found by its `spec-<n>-` prefix, so a renamed spec keeps its lane. Two branches with that prefix
// refuse the run.
//
// A blocker counts as done once it is merged into the lane, or closed and not in flight: a closed
// blocker merged only into another lane's branch waits until that lane reaches main.
//
// OWNERSHIP: the assignee is a ticket's owner (docs/agents/issue-tracker.md): the loop skips
// tickets assigned to someone else, assigns you an unassigned ticket it starts, and never
// unassigns. It refuses a spec assigned to someone else, and a lane whose pushed branch someone
// else last wrote. Lanes meet on main: each round rebases the lane on origin/main.
//
// THE FRONTIER is computed, not planned: a sub-issue of the spec is ready when it is open, is
// labelled `ready-for-agent`, is unassigned or assigned to you, and every native blocker is done.
// GitHub's blocking edges are the dependency graph.
//
// THE ROUND is deterministic: the ready tickets by priority (ADR 0005: the longest chain of open
// tickets waiting behind it, then how many it blocks, then its number), greedily taking up to
// --parallel whose `## Touches` sets (`core:<area>`, `engine:<area>`, `desktop:<area>`) are
// disjoint; the lists every feature appends to are never keys (docs/agents/sandcastle.md). A
// ticket with no Touches section, or with `shared`, runs alone. Two tickets on the same key never
// run in one round: the second is cut from a lane that already holds the first.
//
// THE PR: a draft PR to main, updated after every round. At lane end a writer agent writes its
// Summary, Evidence and Merge Danger from the diff (pr-prompt.md); the loop appends the spec link,
// the decisions, the ticket list and `Closes #<spec>` below them, so those stay facts.
//
// GATES: each merge runs `pnpm check`, `pnpm build` and the test files the ticket added or
// changed; the full suite runs once, at lane end, with one fix pass. No gate launches Electron.
//
// CONFLICTS: a rebase or merge that stops goes to one resolver agent (resolve-prompt.md: primary
// sources first, then each hunk, then checks), which finishes the operation itself.
//
// The orchestrator drives all git and GitHub writes. Agents only implement, review, fix and
// resolve conflicts; they never comment on, label or close an issue.

import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { resolve } from "node:path"
import { format, parseArgs, stripVTControlCharacters } from "node:util"
import * as sandcastle from "@ai-hero/sandcastle"
import { docker } from "@ai-hero/sandcastle/sandboxes/docker"
import { Result, Schema } from "effect"

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const { values: flags } = parseArgs({
  options: {
    spec: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    "no-push": { type: "boolean", default: false },
    parallel: { type: "string", default: "4" },
    rounds: { type: "string", default: "12" }
  }
})
/** One spec per lane (ADR 0002). */
const SPEC = Number(flags.spec)
const SPECS = [SPEC]
const DRY_RUN = flags["dry-run"]
const PUSH = !flags["no-push"]
const PARALLEL = Number(flags.parallel)
const MAX_ROUNDS = Number(flags.rounds)

/**
 * This run's logs: one folder per run, so a rerun never appends to an earlier run's files.
 * `console.log` holds everything the loop printed; `<agent>.log` holds each agent run's output.
 */
const LOG_DIR = resolve(".sandcastle/logs", `spec-${SPEC}`, new Date().toISOString().replace(/[:.]/g, "-"))
const CONSOLE_LOG = resolve(LOG_DIR, "console.log")
/**
 * The lane's open decisions, across runs: every review's `decision` findings, keyed by the ticket
 * (or the lane) whose review raised them. A resumed run keeps what an earlier run's reviews found.
 */
const DECISIONS_FILE = resolve(LOG_DIR, "..", "decisions.json")

const MAIN = "main"
const REMOTE_MAIN = `origin/${MAIN}`
// The implementer ends with one of these. Without either, it ran out of iterations.
const DONE = "<promise>COMPLETE</promise>"
const BLOCKED = "<promise>BLOCKED</promise>"
// A test run inside an agent's tool call prints nothing to the stream for minutes; the 10-minute
// default kills agents mid-suite.
const IDLE_SECONDS = 1800
const READY_LABEL = "ready-for-agent"
/** The Touches key that makes a ticket run alone. */
const SHARED = "shared"

/**
 * Model per role. Judgment-heavy roles, where a wrong call costs a whole ticket, get Opus; the
 * resolver weighs two sides' intents, so it is one. The fixer executes a findings list: Sonnet.
 */
const models = {
  implementer: "claude-opus-5-5",
  reviewer: "claude-opus-5-5",
  writer: "claude-opus-5-5",
  fixer: "claude-sonnet-5-5",
  resolver: "claude-opus-5-5"
} as const

/** A model id's display name, as Claude Code writes it in a `Co-Authored-By` trailer: `claude-opus-5-5` → `Claude Opus 5.5`. */
const modelName = (id: string) => {
  const [, family = "", ...version] = id.replace(/-\d{8}$/, "").split("-")
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${version.join(".")}`.trim()
}

/** The easy-to-miss repo rules, shared by the implement and fix prompts (`{{RULES}}`). */
const RULES = readFileSync("./.sandcastle/rules.md", "utf8").trim()

// One pnpm store on the host, shared by every sandbox: without it each worktree fills its own
// store from the registry, and on a slow link the tarball fetches time out.
const STORE_PATH = resolve(homedir(), ".cache/sandcastle/pnpm-store")
const STORE_MOUNT = "/home/agent/.pnpm-store"
mkdirSync(STORE_PATH, { recursive: true })
const INSTALL = `pnpm install --frozen-lockfile --store-dir ${STORE_MOUNT}`
// The orchestrator's own commits (merges, leftovers) run in a
// container with no git config, so they carry the host user's identity.
const gitIdentity = (key: string) => execFileSync("git", ["config", key], { encoding: "utf8" }).trim()
const [GIT_NAME, GIT_EMAIL] = [gitIdentity("user.name"), gitIdentity("user.email")]
const box = () =>
  docker({
    mounts: [{ hostPath: STORE_PATH, sandboxPath: STORE_MOUNT }],
    env: {
      GIT_AUTHOR_NAME: GIT_NAME,
      GIT_AUTHOR_EMAIL: GIT_EMAIL,
      GIT_COMMITTER_NAME: GIT_NAME,
      GIT_COMMITTER_EMAIL: GIT_EMAIL,
      // With no TTY, pnpm aborts (ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY) instead of purging a
      // node_modules it wants rebuilt; CI lets it purge.
      CI: "true",
      // No gate launches Electron (docs/brief.md §2), so the sandbox never downloads its binary.
      ELECTRON_SKIP_BINARY_DOWNLOAD: "1",
      // pnpm's default store is `<workspace>/.pnpm-store`; an agent's `pnpm add` must use the mounted
      // one, or it fills a second store in the worktree and rewrites unrelated lockfile entries.
      npm_config_store_dir: STORE_MOUNT,
      pnpm_config_store_dir: STORE_MOUNT,
      // The worktree is a macOS bind mount: inode/ctime git reads back in the container differ from
      // what it recorded, so a multi-step rebase sees files it just wrote as "local changes" and
      // stops ("would be overwritten by merge"). Compare mtime + size only. Env, not .git/config:
      // that file is shared with the host checkout.
      // `gc --auto` prunes worktrees whose paths are missing, and in here every host one is.
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.checkStat",
      GIT_CONFIG_VALUE_0: "minimal",
      GIT_CONFIG_KEY_1: "gc.worktreePruneExpire",
      GIT_CONFIG_VALUE_1: "never"
    }
  })

// Install first: a merged ticket may have changed the lockfile, and pnpm's own pre-run install
// (no `--store-dir`, no TTY) aborts instead of purging node_modules.
// Format, lint, typecheck (all `pnpm check`) and the build of every package.
const STATIC_GATE = `${INSTALL} && pnpm check && pnpm build`
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
// The merge gate: static checks and the test files the merge added or changed since `base`. The
// full suite runs once, at lane end (`GATE`), so a break another ticket's tests catch is fixed there.
const mergeGate = (base: string) =>
  `${STATIC_GATE} && files=$(git diff --name-only --diff-filter=AM ${base} HEAD -- '*.test.ts' '*.test.tsx') && ` +
  `{ [ -z "$files" ] || pnpm exec vitest run $files; }`
// The lane-end gate: static checks and the full suite.
const GATE = `${STATIC_GATE} && pnpm test`

// Each sandbox gets a clean `pnpm install` against the lockfile (the host's node_modules is a
// symlink farm into a store the container lacks).
const hooks = {
  sandbox: {
    onSandboxReady: [{ command: INSTALL, timeoutMs: 900_000 }]
  }
}

// ---------------------------------------------------------------------------
// Host helpers: git and gh
// ---------------------------------------------------------------------------
// gh goes through the REST API only (`gh api`). The porcelain commands (`gh issue`, `gh pr`,
// `gh project`, `gh repo view`) call GraphQL, which keeps timing out.

function run(cmd: string, args: string[]) {
  // gh listings run to megabytes; the default 1 MB maxBuffer kills them with ENOBUFS.
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 })
}

/** Best-effort: returns stdout, or "" on failure (cleanup and board updates). */
function tryRun(cmd: string, args: string[]) {
  try {
    return run(cmd, args)
  } catch (err) {
    console.error(`  ! ${cmd} ${args.slice(0, 3).join(" ")}… failed: ${(err as Error).message.split("\n")[0]}`)
    return ""
  }
}

const gh = <T>(args: string[]): T => JSON.parse(run("gh", args)) as T
/** A REST write, best-effort: `fields` go as `-f key=value` (string) or `-F key=value` (typed). */
const ghWriteArgs = (method: string, path: string, fields: Record<string, string> = {}, typed: Record<string, string> = {}) => [
  "api",
  "--silent",
  "-X",
  method,
  path,
  ...Object.entries(fields).flatMap(([k, v]) => ["-f", `${k}=${v}`]),
  ...Object.entries(typed).flatMap(([k, v]) => ["-F", `${k}=${v}`])
]
const ghWrite = (...args: Parameters<typeof ghWriteArgs>) => tryRun("gh", ghWriteArgs(...args))

/** A command the run can't go on without: on failure, throw with what it was for. */
function must(what: string, cmd: string, args: string[]) {
  try {
    return run(cmd, args)
  } catch (err) {
    throw new Error(`${what} failed: ${(err as Error).message}`, { cause: err })
  }
}
const REPO = run("gh", ["api", "repos/{owner}/{repo}", "-q", ".full_name"]).trim()
const ME = run("gh", ["api", "user", "-q", ".login"]).trim()

interface GhIssue {
  number: number
  title: string
  body: string | null
  state: "open" | "closed"
  repository_url: string
  labels: { name: string }[]
  assignees: { login: string }[]
  issue_dependencies_summary?: { blocked_by: number }
}

const inThisRepo = (i: GhIssue) => i.repository_url.endsWith(`/repos/${REPO}`)

/** The spec's sub-issues, in map order. */
function subIssues(spec: number) {
  return gh<GhIssue[][]>(["api", "--paginate", "--slurp", `repos/${REPO}/issues/${spec}/sub_issues`]).flat()
}

function blockers(n: number) {
  return gh<GhIssue[]>(["api", `repos/${REPO}/issues/${n}/dependencies/blocked_by`])
}

/** An issue's title, body and comments as one Markdown document, for a prompt. */
function issueText(n: number) {
  const i = gh<{ title: string; body: string | null }>(["api", `repos/${REPO}/issues/${n}`])
  const c = gh<{ user: { login: string }; body: string }[][]>([
    "api",
    "--paginate",
    "--slurp",
    `repos/${REPO}/issues/${n}/comments?per_page=100`
  ]).flat()
  const comments = c.map((c) => `### Comment by ${c.user.login}\n\n${c.body}`).join("\n\n")
  return `# #${n} ${i.title}\n\n${i.body ?? ""}${comments ? `\n\n## Comments\n\n${comments}` : ""}`
}

function comment(n: number, body: string) {
  ghWrite("POST", `repos/${REPO}/issues/${n}/comments`, { body })
}

/** Make you the ticket's owner when it has none yet (an owned ticket is already yours: the frontier skips others'). */
function claim(n: number) {
  ghWrite("POST", `repos/${REPO}/issues/${n}/assignees`, { "assignees[]": ME })
}

/** Say on the ticket why it didn't land. Its owner stays: the assignee is who owns it, not a lock. */
function release(n: number, why: string) {
  comment(n, `Sandcastle could not land this ticket.\n\n${why}`)
}

/**
 * Refuse a lane another dev owns: a spec assigned to someone else, or a lane branch on origin
 * whose last commit someone else wrote (they are running it, or ran it last).
 */
function assertLaneIsMine(lane: Lane) {
  for (const s of lane.specs) {
    if (s.owners.length && !s.owners.includes(ME)) {
      throw new Error(`Spec #${s.number} is assigned to ${s.owners.join(", ")}, not ${ME}. Ask them, or reassign it.`)
    }
  }
  if (!tryRun("git", ["ls-remote", "--heads", "origin", lane.feature]).trim()) return
  tryRun("git", ["fetch", "--quiet", "origin", lane.feature])
  const [email, name] = tryRun("git", ["log", "-1", "--format=%ae%n%an", "FETCH_HEAD"]).trim().split("\n")
  if (email && email !== GIT_EMAIL) {
    throw new Error(`origin/${lane.feature} was last written by ${name} <${email}>. Two runs on one lane would race: leave it to them.`)
  }
}

const refExists = (ref: string) => {
  try {
    run("git", ["rev-parse", "--verify", "--quiet", ref])
    return true
  } catch {
    return false
  }
}

/** Tickets merged into `ref` (the feature branch, or its copy on origin), read from its `--no-ff` merge commits. */
function mergedInto(ref: string) {
  if (!refExists(ref)) return new Set<number>() // no feature branch yet
  const log = tryRun("git", ["log", `${REMOTE_MAIN}..${ref}`, "--merges", "--format=%s"])
  return new Set([...log.matchAll(/Merge issue-(\d+) into/g)].map((m) => Number(m[1])))
}

/**
 * Tickets closed on another lane's branch whose PR hasn't merged yet: merged into some
 * `origin/spec-*` but not into origin/main. A blocker among them isn't on main yet.
 */
function inFlight(feature: string) {
  tryRun("git", ["fetch", "--quiet", "--prune", "origin", "+refs/heads/spec-*:refs/remotes/origin/spec-*"])
  const lanes = tryRun("git", ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/spec-*"])
    .split("\n")
    .filter((r) => r && r !== `origin/${feature}`)
  return new Set(lanes.flatMap((r) => [...mergedInto(r)]))
}

/** Close a ticket merged into the lane: the lane's PR carries it to main. */
function closeMerged(n: number, feature: string, sha: string) {
  comment(n, `Merged into \`${feature}\` at ${sha}. Reaches ${MAIN} with the lane's PR.`)
  ghWrite("PATCH", `repos/${REPO}/issues/${n}`, { state: "closed", state_reason: "completed" })
}

/**
 * Remove a worktree only when it holds no uncommitted work. `sandbox.close()` already removes a
 * clean one and keeps a dirty one; a dirty one stays, logged, for a person to look at.
 */
function removeWorktree(wt: string) {
  if (!existsSync(wt)) return
  const dirty = tryRun("git", ["-C", wt, "status", "--porcelain"]).trim()
  if (dirty) {
    console.error(`  ! kept ${wt}: it has uncommitted changes:\n${indent(dirty.split("\n").slice(0, 20).join("\n"))}`)
    return
  }
  tryRun("git", ["worktree", "remove", "--force", wt])
}

/**
 * Recover from this lane's earlier runs, cancelled or not. Each worktree on the lane's feature
 * branch or one of its tickets' branches goes if clean; a dirty one is reused by the next sandbox
 * on its branch. A lane's ticket branch already merged into the lane goes (a cancel between the
 * merge and the branch's deletion leaves it); any other is its ticket's resume point. Other
 * lanes' worktrees and branches are left alone: a lane running alongside from this checkout has
 * its sandboxes' working directories in them, and removing one kills that run.
 */
function cleanupStaleTickets(lane: Lane) {
  const own = new Set([lane.feature, ...lane.specs.flatMap((s) => subIssues(s.number).map((i) => `issue-${i.number}`))])
  tryRun("git", ["worktree", "prune"])
  for (const entry of tryRun("git", ["worktree", "list", "--porcelain"]).split("\n\n")) {
    const wt = /^worktree (.+)$/m.exec(entry)?.[1]
    if (!wt?.includes("/.sandcastle/worktrees/")) continue
    const branch = /^branch refs\/heads\/(.+)$/m.exec(entry)?.[1]
    if (branch && own.has(branch)) removeWorktree(wt)
  }
  const merged = mergedInto(lane.feature)
  const branches = tryRun("git", ["branch", "--list", "issue-*", "--format=%(refname:short)"])
    .split("\n")
    .filter((b) => own.has(b))
  for (const b of branches.filter((b) => merged.has(Number(b.slice("issue-".length))))) {
    console.log(`  ↺ deleting ${b}: already merged into ${lane.feature}.`)
    tryRun("git", ["branch", "-D", b])
  }
  const resumable = branches.filter((b) => !merged.has(Number(b.slice("issue-".length))))
  if (resumable.length) console.log(`Resumable ticket branches: ${resumable.join(", ")}`)
}

/**
 * Drop whatever a cancelled run left uncommitted on the feature (a fixer's half-edit, a
 * regeneration, a gate's litter). Only committed work counts there: the steps that left it re-run.
 */
async function discardLeftovers(b: Runner, label: string) {
  const dirty = (await git(b, "status --porcelain")).stdout.trim()
  if (!dirty) return
  console.error(`  ↺ ${label}: dropping what a cancelled run left uncommitted:\n${indent(dirty.split("\n").slice(0, 20).join("\n"))}`)
  await gitOrThrow(b, "reset -q --hard HEAD", "drop leftovers")
  await git(b, "clean -fdq")
}

const indent = (s: string, pad = "      ") =>
  s
    .split("\n")
    .map((l) => pad + l)
    .join("\n")

// ---------------------------------------------------------------------------
// Touch sets and the round plan
// ---------------------------------------------------------------------------

interface Ticket {
  number: number
  title: string
  spec: number
  /** The `## Touches` keys; undefined when the body has no such section (the ticket runs alone). */
  touches: Set<string> | undefined
  /** What building it first opens up (ADR 0005); set once the whole spec's graph is read. */
  priority: Priority
}

/**
 * `chain`: the longest run of open tickets waiting behind this one, one after another.
 * `unblocks`: every open ticket waiting behind it, directly or transitively.
 */
interface Priority {
  chain: number
  unblocks: number
}

/** Each ticket's priority, from the open blocking edges among the spec's tickets (ticket → its blockers). */
function priorities(blockedBy: Map<number, number[]>) {
  const dependents = new Map<number, number[]>()
  for (const [t, bs] of blockedBy) for (const b of bs) dependents.set(b, [...(dependents.get(b) ?? []), t])
  const chains = new Map<number, number>()
  const chain = (n: number, path: Set<number>): number => {
    const known = chains.get(n)
    if (known !== undefined) return known
    if (path.has(n)) return 0 // GitHub refuses cycles; never loop on one anyway
    path.add(n)
    const c = Math.max(0, ...(dependents.get(n) ?? []).map((d) => 1 + chain(d, path)))
    path.delete(n)
    chains.set(n, c)
    return c
  }
  const reach = (n: number) => {
    const seen = new Set<number>()
    const todo = [...(dependents.get(n) ?? [])]
    while (todo.length) {
      const d = todo.pop()!
      if (seen.has(d)) continue
      seen.add(d)
      todo.push(...(dependents.get(d) ?? []))
    }
    seen.delete(n)
    return seen.size
  }
  return (n: number): Priority => ({ chain: chain(n, new Set()), unblocks: reach(n) })
}

/** Critical path first, then the widest unblock, then the oldest ticket. */
const byPriority = (a: Ticket, b: Ticket) =>
  b.priority.chain - a.priority.chain || b.priority.unblocks - a.priority.unblocks || a.number - b.number

const priorityNote = (t: Ticket) =>
  t.priority.unblocks ? `unblocks ${t.priority.unblocks}, chain of ${t.priority.chain}` : "unblocks nothing"

/**
 * The keys under a `## Touches` heading, up to the next heading. Each bullet names keys in
 * backticks (`creatives`, `table:creative_batches`, `shared`); a bullet without backticks
 * counts its first word. Prose lines without backticks are ignored. Keys are lowercased.
 */
function parseTouches(body: string | null): Set<string> | undefined {
  const lines = (body ?? "").split(/\r?\n/)
  const start = lines.findIndex((l) => /^#{2,3}\s+touches\s*$/i.test(l.trim()))
  if (start < 0) return undefined
  const keys = new Set<string>()
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break
    const quoted = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
    const bullet = /^\s*[-*+]\s+(\S+)/.exec(line)?.[1]
    for (const raw of quoted.length ? quoted : bullet ? [bullet] : []) {
      const key = raw
        .trim()
        .toLowerCase()
        .replace(/[,.;]$/, "")
      if (/^[a-z0-9][a-z0-9_:./-]*$/.test(key)) keys.add(key)
    }
  }
  return keys.size ? keys : undefined
}

const runsAlone = (t: Ticket) => t.touches === undefined || t.touches.has(SHARED)
const touchList = (t: Ticket) => (t.touches ? [...t.touches].sort().join(", ") : "(no Touches: runs alone)")

/**
 * One round: the ready tickets by priority (`byPriority`), greedily taking up to `max` whose touch
 * sets are disjoint from those already taken. A ticket that runs alone is taken only first,
 * and then nothing joins it.
 */
function planRound(ready: Ticket[], max: number) {
  const batch: Ticket[] = []
  const deferred: { t: Ticket; why: string }[] = []
  const held = new Map<string, number>()
  for (const t of [...ready].sort(byPriority)) {
    if (batch.length > 0 && runsAlone(batch[0]!)) deferred.push({ t, why: `#${batch[0]!.number} runs alone` })
    else if (batch.length >= max) deferred.push({ t, why: `--parallel ${max} reached` })
    else if (runsAlone(t) && batch.length > 0) deferred.push({ t, why: "runs alone (no Touches, or `shared`)" })
    else {
      const clash = t.touches ? [...t.touches].filter((k) => held.has(k)) : []
      if (clash.length) {
        deferred.push({ t, why: `touches ${clash.map((k) => `${k} (#${held.get(k)})`).join(", ")}` })
        continue
      }
      batch.push(t)
      for (const k of t.touches ?? []) held.set(k, t.number)
    }
  }
  return { batch, deferred }
}

// ---------------------------------------------------------------------------
// The frontier
// ---------------------------------------------------------------------------

function frontier(specs: number[], feature: string, merged: Set<number>, skip: Set<number>) {
  const ready: Ticket[] = []
  const waiting: (Ticket & { why: string })[] = []
  const elsewhere = inFlight(feature)
  // The open blocking edges among this repo's tickets, for priority (ADR 0005).
  const blockedBy = new Map<number, number[]>()
  for (const [spec, i] of specs.flatMap((spec) => subIssues(spec).map((i) => [spec, i] as const))) {
    if (!inThisRepo(i) || i.state !== "open" || merged.has(i.number) || skip.has(i.number)) continue
    const t: Ticket = { number: i.number, title: i.title, spec, touches: parseTouches(i.body), priority: { chain: 0, unblocks: 0 } }
    const why = []
    if (!i.labels.some((l) => l.name === READY_LABEL)) why.push(`not ${READY_LABEL}`)
    const others = i.assignees.map((a) => a.login).filter((a) => a !== ME)
    if (others.length) why.push(`assigned to ${others.join(", ")}`)
    if ((i.issue_dependencies_summary?.blocked_by ?? 0) > 0) {
      const open = blockers(i.number).filter((b) =>
        inThisRepo(b) ? !merged.has(b.number) && (b.state === "open" || elsewhere.has(b.number)) : b.state === "open"
      )
      blockedBy.set(
        i.number,
        open.filter(inThisRepo).map((b) => b.number)
      )
      if (open.length) {
        why.push(
          `blocked by ${open.map((b) => (inThisRepo(b) ? `#${b.number}` : `${b.repository_url.split("/").pop()}#${b.number}`)).join(", ")}`
        )
      }
    }
    if (why.length) waiting.push({ ...t, why: why.join("; ") })
    else ready.push(t)
  }
  const priorityOf = priorities(blockedBy)
  for (const t of [...ready, ...waiting]) t.priority = priorityOf(t.number)
  return { ready, waiting }
}

// ---------------------------------------------------------------------------
// Git in a sandbox (deterministic, orchestrator-driven)
// ---------------------------------------------------------------------------

type Runner = Pick<sandcastle.Sandbox, "exec" | "run">

/** An agent's log file in this run's folder. */
const agentLog = (name: string) => ({ type: "file" as const, path: resolve(LOG_DIR, `${name.replace(/[^\w.-]+/g, "-")}.log`) })

/**
 * The log names only some tool calls (sandcastle drops Read, Write and Edit). The session
 * transcript on the host has every one, so name it in the console log.
 */
function noteTranscripts(name: string, res: sandcastle.SandboxRunResult) {
  const files = res.iterations.flatMap((i) => i.sessionFilePath ?? [])
  if (files.length) console.log(`  ⋯ ${name} transcript(s): ${files.join(", ")}`)
}

/** Run an agent in a sandbox, logged to this run's folder. */
async function agentRun(b: Runner, opts: sandcastle.SandboxRunOptions & { name: string }) {
  const res = await b.run({ idleTimeoutSeconds: IDLE_SECONDS, logging: agentLog(opts.name), ...opts })
  noteTranscripts(opts.name, res)
  return res
}

/** Continue an agent's last session for one iteration, logged to the same file. */
async function agentResume(res: sandcastle.SandboxRunResult, name: string, prompt: string) {
  const resume = res.resume
  if (!resume) throw new Error(`${name}: the session can't be resumed`)
  // promptArgs: {} — sandcastle 0.12 carries the first run's promptArgs into resume, then rejects
  // them because the resume prompt is inline.
  const next = await resume(prompt, { name, promptArgs: {}, idleTimeoutSeconds: IDLE_SECONDS, logging: agentLog(name) })
  noteTranscripts(name, next)
  return next
}

const git = (b: Runner, args: string) => b.exec(`git ${args}`)
const lines = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)

async function gitOrThrow(b: Runner, args: string, what: string) {
  const res = await git(b, args)
  if (res.exitCode !== 0) throw new Error(`${what} failed (git ${args}):\n${res.stderr || res.stdout}`)
  return res
}

// Throws when git can't run (a dead container prints its error on stdout), rather than reading
// the error as file names and sending a resolver after them.
const unmerged = async (b: Runner) => lines((await gitOrThrow(b, "diff --name-only --diff-filter=U", "list unmerged files")).stdout)

/** The git operation a worktree is stopped in, if any. */
async function inProgress(b: Runner): Promise<"rebase" | "merge" | undefined> {
  const res = await b.exec(
    `if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then echo rebase; elif git rev-parse -q --verify MERGE_HEAD >/dev/null; then echo merge; fi`
  )
  const op = res.stdout.trim()
  return op === "rebase" || op === "merge" ? op : undefined
}

/**
 * Commit whatever an agent left in the tree. An agent can signal it is done while its last
 * edits are still uncommitted (waiting on a background check), and the next rebase then
 * refuses the dirty tree. Skipped mid-rebase or mid-merge, where a commit would land wrong.
 */
async function commitLeftovers(b: Runner, label: string, model?: string) {
  if ((await git(b, "status --porcelain")).stdout.trim() === "") return
  if (await inProgress(b)) {
    console.error(`  ! ${label}: uncommitted changes in a stopped rebase or merge; left in place.`)
    return
  }
  console.log(`  ⚠ ${label}: left uncommitted changes, committing them.`)
  await gitOrThrow(b, "add -A", `stage what ${label} left`)
  // The work is the agent's: credit the model that wrote it, as the agent's own commits do.
  const credit = model ? ` -m ${shq(`Co-Authored-By: ${modelName(model)} <noreply@anthropic.com>`)}` : ""
  await gitOrThrow(b, `commit -q -m "chore(sandcastle): what ${label} left uncommitted"${credit}`, `commit what ${label} left`)
}

/**
 * Run a git operation that may stop on conflicts. A stopped one goes to the resolver agent
 * (resolve-prompt.md), which traces each side to its primary sources (`sources`: the ticket or
 * spec behind the change, plus both sides' commits), resolves every hunk, runs the checks and
 * finishes the operation. Done when nothing is unmerged and no operation is in progress; anything
 * else is aborted, here, so the branch is left as it was.
 */
async function withResolve(b: Runner, op: { args: string; label: string; what: string; abort: string; sources: string }) {
  const res = await git(b, op.args)
  if (res.exitCode === 0) return true
  const conflicted = await unmerged(b)
  const stopped = await inProgress(b)
  if (conflicted.length === 0 && !stopped) {
    console.error(`  ✗ ${op.label}: ${op.what} failed:\n${res.stderr}`)
    return false
  }
  console.log(`  ⚠ ${op.label}: conflict during ${op.what} (${conflicted.join(", ")}), resolving…`)
  await agentRun(b, {
    name: `conflict-resolver:${op.label}`,
    maxIterations: 3,
    agent: sandcastle.claudeCode(models.resolver),
    promptFile: "./.sandcastle/resolve-prompt.md",
    promptArgs: {
      OPERATION: op.what,
      CONTINUE: stopped === "merge" ? "git commit --no-edit" : "GIT_EDITOR=true git rebase --continue",
      SOURCES: op.sources
    }
  })
  const left = await unmerged(b)
  if (left.length === 0 && !(await inProgress(b))) return true
  console.error(`  ✗ ${op.label}: the resolver left the ${op.what} unfinished${left.length ? ` (${left.join(", ")} unmerged)` : ""}.`)
  await git(b, op.abort)
  return false
}

const rebaseOnto = (b: Runner, onto: string, label: string, sources: string) =>
  withResolve(b, { args: `rebase ${onto}`, label, what: `rebase onto ${onto}`, abort: "rebase --abort", sources })

const mergeNoFf = (into: Runner, source: string, target: string, sources: string) =>
  withResolve(into, {
    args: `merge --no-ff -m "Merge ${source} into ${target}" ${source}`,
    label: source,
    what: `merge of ${source}`,
    abort: "merge --abort",
    sources
  })

/**
 * Keep the lane on top of origin/main without flattening its `--no-ff` merges:
 * a no-op when main is already an ancestor, otherwise `--rebase-merges`.
 */
async function rebaseFeatureOntoMain(b: Runner, feature: string, sources: string): Promise<"current" | "rebased" | "failed"> {
  tryRun("git", ["fetch", "--quiet", "origin", MAIN])
  if ((await git(b, `merge-base --is-ancestor ${REMOTE_MAIN} HEAD`)).exitCode === 0) return "current"
  const ok = await withResolve(b, {
    args: `rebase --rebase-merges ${REMOTE_MAIN}`,
    label: feature,
    what: `rebase onto ${REMOTE_MAIN}`,
    abort: "rebase --abort",
    sources
  })
  return ok ? "rebased" : "failed"
}

/** Return the integration tree to `rev`, dropping whatever a failed step left (not ignored files). */
async function resetTo(b: Runner, rev: string) {
  await git(b, "merge --abort")
  await git(b, "rebase --abort")
  await gitOrThrow(b, `reset -q --hard ${rev}`, "reset the feature")
  await git(b, "clean -fdq")
}

/**
 * Before round 1, and after every rebase onto main that brought something in: run the static
 * checks, so a rebase's conflict resolution is typechecked
 * before the next merge gate would blame a ticket for it. Tests wait for the lane-end gate. A red
 * check stops the run before any ticket is claimed.
 */
async function preflight(integ: Runner, feature: string, why: string) {
  console.log(`Checking ${feature} is green (${why})…`)
  const check = await integ.exec(STATIC_GATE)
  if (check.exitCode !== 0)
    throw new Error(`${feature} is red after ${why} (\`${STATIC_GATE}\`); no ticket was dispatched. Fix it, then re-run.\n${tail(check)}`)
}

// ---------------------------------------------------------------------------
// Review + fix (report-only review, separate fix pass)
// ---------------------------------------------------------------------------

const Finding = Schema.Struct({
  severity: Schema.Literals(["hard", "judgement", "decision"]),
  where: Schema.String,
  finding: Schema.String,
  source: Schema.String
})
type Finding = typeof Finding.Type
const decodeReview = Schema.decodeUnknownResult(Schema.Struct({ findings: Schema.Array(Finding) }))

/** Resumes of a review session whose `<review>` block is missing or malformed. */
const REVIEW_RETRIES = 2

/** The findings in a review's last `<review>` block (a corrected block follows the first), or why it has none. */
function parseReview(stdout: string): { findings: readonly Finding[] } | { error: string } {
  const raw = [...stdout.matchAll(/<review>\s*([\s\S]*?)\s*<\/review>/g)].at(-1)?.[1]
  if (raw === undefined) return { error: "your last message has no <review> block" }
  let json: unknown
  try {
    json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""))
  } catch (err) {
    return { error: `the <review> block is not JSON: ${(err as Error).message}` }
  }
  const res = decodeReview(json)
  return Result.isFailure(res) ? { error: `the <review> block does not match the schema: ${String(res.failure)}` } : res.success
}

/**
 * The review: one agent, on both the Standards and the Spec checklist. A missing or malformed
 * `<review>` block resumes the session with the error, up to REVIEW_RETRIES times, then throws: a
 * review that can't be read fails its ticket rather than passing it unreviewed.
 */
async function review(b: Runner, args: { BASE: string; SPEC: string; ISSUE: string; label: string }) {
  const name = `reviewer:${args.label}`
  let res = await agentRun(b, {
    name,
    maxIterations: 1,
    agent: sandcastle.claudeCode(models.reviewer),
    promptFile: "./.sandcastle/review-prompt.md",
    promptArgs: { BASE: args.BASE, SPEC: args.SPEC, ISSUE: args.ISSUE, DECISIONS: knownDecisions(args.label) }
  })
  for (let retry = 1; ; retry++) {
    const parsed = parseReview(res.stdout)
    if ("findings" in parsed) return parsed.findings
    if (retry > REVIEW_RETRIES || !res.resume) {
      throw new Error(`${name} gave no readable review${res.resume ? ` after ${REVIEW_RETRIES} retries` : ""}: ${parsed.error}`)
    }
    console.error(`  ! ${name}: ${parsed.error}; asking again (${retry}/${REVIEW_RETRIES})…`)
    res = await agentResume(
      res,
      name,
      `The orchestrator could not read your review: ${parsed.error}. Change no file. Re-emit only the <review> block the prompt describes, then <promise>COMPLETE</promise>.`
    )
  }
}

const renderFinding = (f: Finding) => `- **${f.severity}** \`${f.where}\`: ${f.finding}\n  Source: ${f.source}`

/**
 * A decision finding and the review that raised it: a ticket number, or the lane's branch. `settled`
 * names what a later ticket on the lane did that settles it (`recheckDecisions`).
 */
type Decision = Finding & { label: string; settled?: string }

function readDecisions(): Decision[] {
  if (!existsSync(DECISIONS_FILE)) return []
  try {
    return JSON.parse(readFileSync(DECISIONS_FILE, "utf8")) as Decision[]
  } catch {
    return []
  }
}

/** A review's decisions replace that label's earlier ones, so a re-review never stacks copies. */
function recordDecisions(label: string, found: readonly Finding[]) {
  const rest = readDecisions().filter((d) => d.label !== label)
  writeFileSync(DECISIONS_FILE, JSON.stringify([...rest, ...found.map((f) => ({ ...f, label }))], null, 2))
}

/** The decisions other reviews raised, for a reviewer to leave alone (`{{DECISIONS}}`). */
const knownDecisions = (label: string) =>
  readDecisions()
    .filter((d) => d.label !== label && !d.settled)
    .map(renderFinding)
    .join("\n") || "None yet."

/** The lane's open decisions for the PR body, the merged tickets', by ticket; and the settled ones, a line each. */
function laneDecisions(merged: Set<number>) {
  const labels = [...merged].sort((a, b) => a - b).map(String)
  const all = readDecisions().filter((d) => labels.includes(d.label))
  const open = labels
    .flatMap((label) => {
      const found = all.filter((d) => d.label === label && !d.settled)
      if (!found.length) return []
      return [`#${label}:\n\n${found.map(renderFinding).join("\n")}`]
    })
    .join("\n\n")
  const settled = all
    .filter((d) => d.settled)
    .map((d) => `- #${d.label} \`${d.where}\`: ${d.settled}`)
    .join("\n")
  return { open, settled }
}

const decodeRecheck = Schema.decodeUnknownResult(
  Schema.Struct({ settled: Schema.Array(Schema.Struct({ index: Schema.Number, by: Schema.String })) })
)

/**
 * Lane end, before the PR body: one read-only agent (`recheck-prompt.md`) checks every open decision
 * against the lane as it is now, since a later ticket often settles what an earlier review raised.
 * The settled ones leave "Needs your decision" for a one-line list. Best-effort: an unreadable answer
 * keeps every decision open.
 */
async function recheckDecisions(b: Runner, feature: string, merged: Set<number>) {
  const all = readDecisions()
  const open = all.flatMap((d, index) => (!d.settled && merged.has(Number(d.label)) ? [{ d, index }] : []))
  if (!open.length) return
  const listed = open.map(({ d, index }) => `${index}. (#${d.label}) ${renderFinding(d).slice(2)}`).join("\n")
  const res = await agentRun(b, {
    name: `rechecker:${feature}`,
    maxIterations: 1,
    agent: sandcastle.claudeCode(models.reviewer),
    promptFile: "./.sandcastle/recheck-prompt.md",
    promptArgs: { BRANCH: feature, BASE: REMOTE_MAIN, DECISIONS: listed }
  })
  if ((await git(b, "status --porcelain")).stdout.trim()) {
    await git(b, "reset -q --hard HEAD")
    await git(b, "clean -fdq")
  }
  const raw = [...res.stdout.matchAll(/<recheck>\s*([\s\S]*?)\s*<\/recheck>/g)].at(-1)?.[1]
  let json: unknown
  try {
    json = JSON.parse((raw ?? "").replace(/^```(?:json)?\s*|\s*```$/g, ""))
  } catch {
    console.error(`  ! rechecker:${feature} gave no readable <recheck>; every decision stays open.`)
    return
  }
  const checked = decodeRecheck(json)
  if (Result.isFailure(checked)) {
    console.error(`  ! rechecker:${feature}: <recheck> does not match the schema; every decision stays open.`)
    return
  }
  const asked = new Set(open.map((o) => o.index))
  const settled = checked.success.settled.filter((s) => asked.has(s.index))
  for (const s of settled) all[s.index] = { ...all[s.index]!, settled: s.by }
  writeFileSync(DECISIONS_FILE, JSON.stringify(all, null, 2))
  console.log(`  ✓ recheck: ${settled.length} of ${open.length} decision(s) settled later on the lane.`)
}

/**
 * Review, then one fix pass when any finding is hard or judgement (the fixer applies a judgement one only where it is
 * clearly better). Records the decisions
 * (findings no pass can settle: sources disagree, or an earlier pass declined them on purpose)
 * in DECISIONS_FILE, for the PR body, instead of fixing them one way and then the other.
 */
async function reviewAndFix(b: Runner, args: { BRANCH: string; BASE: string; SPEC: string; ISSUE: string; label: string }) {
  const findings = await review(b, args)
  const count = (s: Finding["severity"]) => findings.filter((f) => f.severity === s).length
  console.log(`  · review:${args.label}: ${count("hard")} hard, ${count("judgement")} judgement, ${count("decision")} decision.`)
  const found = findings.filter((f) => f.severity === "decision")
  recordDecisions(args.label, found)
  if (found.length) {
    console.log(`  ? review:${args.label}: needs your decision (listed in the PR):\n${found.map(renderFinding).join("\n")}`)
  }
  const actionable = count("hard") + count("judgement")
  if (actionable === 0) {
    console.log(`  ✓ review:${args.label}: no actionable findings.`)
    return
  }
  console.log(`  ⟳ review:${args.label}: ${count("hard")} hard, ${count("judgement")} judgement finding(s), fixing…`)
  const report = findings.map(renderFinding).join("\n")
  await agentRun(b, {
    name: `fixer:${args.label}`,
    maxIterations: 30,
    agent: sandcastle.claudeCode(models.fixer),
    promptFile: "./.sandcastle/fix-prompt.md",
    promptArgs: { BRANCH: args.BRANCH, BASE: args.BASE, ISSUE: args.ISSUE, SPEC: args.SPEC, RULES, FINDINGS: report }
  })
  await commitLeftovers(b, `fixer:${args.label}`, models.fixer)
}

const tail = (check: { stdout?: string; stderr?: string }) =>
  `--- stdout ---\n${(check.stdout ?? "").slice(-4000)}\n--- stderr ---\n${(check.stderr ?? "").slice(-4000)}`

/** `{{ISSUE}}` for a fixer that makes a failing gate green, not a ticket. */
const NO_TICKET = "(none: this pass makes a failing gate green, not a ticket)"

/**
 * Run a gate (`cmd`); when it fails, one fix pass and the gate again, so a red gate is fixed
 * before anything is reverted.
 */
async function gateWithFix(
  b: Runner,
  cmd: string,
  args: { label: string; what: string; BRANCH: string; BASE: string; ISSUE: string; SPEC: string }
) {
  let check = await b.exec(cmd)
  if (check.exitCode === 0) return check
  console.error(`  ✗ ${args.what} failing, one fix pass…\n${tail(check)}`)
  await agentRun(b, {
    name: `fixer:${args.label}`,
    maxIterations: 30,
    agent: sandcastle.claudeCode(models.fixer),
    promptFile: "./.sandcastle/fix-prompt.md",
    promptArgs: {
      BRANCH: args.BRANCH,
      BASE: args.BASE,
      ISSUE: args.ISSUE,
      SPEC: args.SPEC,
      RULES,
      FINDINGS: `The ${args.what} (\`${cmd}\`) fails:\n\n${tail(check)}`
    }
  })
  await commitLeftovers(b, `fixer:${args.label}`, models.fixer)
  check = await b.exec(cmd)
  if (check.exitCode !== 0) console.error(`  ✗ ${args.what} still failing after the fix pass:\n${tail(check)}`)
  return check
}

// ---------------------------------------------------------------------------
// The feature PR
// ---------------------------------------------------------------------------

/**
 * The `Unverified:` sections of the lane's commit bodies (`rules.md`, Outside facts), one bullet per
 * commit with its assumptions under it. The section runs to a blank line or the next `Key:` line.
 */
function unverifiedNotes(feature: string) {
  const log = tryRun("git", ["log", "--no-merges", "--format=%h %s%x1f%B%x1e", `${REMOTE_MAIN}..${feature}`])
  const notes: string[] = []
  for (const entry of log.split("\x1e")) {
    const [head, body] = entry.trim().split("\x1f")
    const lines = (body ?? "").split("\n").map((l) => l.trim())
    const at = lines.findIndex((l) => /^Unverified:/i.test(l))
    if (!head || at < 0) continue
    const items = [lines[at]!.replace(/^Unverified:\s*/i, "")]
    for (const l of lines.slice(at + 1)) {
      if (!l || /^[A-Z][\w-]*(?: [a-z]+)?:\s/.test(l)) break
      items.push(l)
    }
    const listed = items
      .filter(Boolean)
      .map((i) => `  - ${i.replace(/^[-*]\s*/, "")}`)
      .join("\n")
    if (listed) notes.push(`- \`${head}\`\n${listed}`)
  }
  return notes.join("\n")
}

/** Everything below this line in a lane PR's body is the loop's; everything above it, the writer's. */
const LOOP_PART = "<!-- sandcastle: the loop writes everything below this line -->"

/**
 * Push the feature and create or update its draft PR. `written` is the writer's body (lane end);
 * without it, an existing PR keeps the part above `LOOP_PART` that an earlier lane end wrote.
 */
function updatePr(lane: Lane, merged: Set<number>, written?: string) {
  const feature = lane.feature
  if (!PUSH || merged.size === 0) return
  // Loud, not best-effort: a lane that can't publish stops and says why. Its commits stay on the
  // local feature branch, and a re-run pushes them (and gates any merge the push would have vouched for).
  must(`Pushing ${feature}`, "git", ["push", "--quiet", "--force-with-lease", "origin", feature])
  const tickets = [...merged]
    .sort((a, b) => a - b)
    .map((n) => `#${n}`)
    .join(", ")
  // A spec closes with the PR only when nothing under it is left open.
  const done = lane.specs.filter((s) => subIssues(s.number).every((i) => !inThisRepo(i) || i.state === "closed" || merged.has(i.number)))
  const closes = [`Tickets: ${tickets}.`, ...done.map((s) => `Closes #${s.number}`)].join("\n")
  const checks = "Each ticket merge passed `pnpm check`, `pnpm build` and the tests it touched; the lane ran the full `pnpm test`."
  const decisions = laneDecisions(merged)
  const decide =
    (decisions.open
      ? `**Needs your decision** (from every review on the lane; no fix pass acted on these):\n\n${decisions.open}\n\n`
      : "") +
    (decisions.settled ? `**Settled later on the lane** (raised by a review, settled by a later ticket):\n\n${decisions.settled}\n\n` : "")
  const notes = unverifiedNotes(feature)
  const unverified = notes
    ? `**Unverified** (assumptions an agent could not check against a source; confirm before merging):\n\n${notes}\n\n`
    : ""
  const loopPart = `${LOOP_PART}\n\n${decide}${unverified}Part of ${lane.specs.map((s) => `#${s.number} (${s.title})`).join(", ")}. Built by sandcastle (\`.sandcastle/main.ts\`).\n\n${checks}\n\nMerge with a merge commit, so the ticket merges stay visible.\n\n${closes}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`
  const owner = REPO.split("/")[0]
  const existing = must(`Finding ${feature}'s PR`, "gh", [
    "api",
    "-X",
    "GET",
    `repos/${REPO}/pulls`,
    "-f",
    `head=${owner}:${feature}`,
    "-f",
    "state=open",
    "-q",
    ".[0].number // empty"
  ]).trim()
  let top = written
  if (top === undefined && existing) {
    const current = must(`Reading PR #${existing}`, "gh", ["api", `repos/${REPO}/pulls/${existing}`, "-q", ".body // empty"])
    top = current.includes(LOOP_PART) ? current.slice(0, current.indexOf(LOOP_PART)).trim() : ""
  }
  const body = top ? `${top}\n\n${loopPart}` : loopPart
  if (existing) must(`Updating PR #${existing}`, "gh", ghWriteArgs("PATCH", `repos/${REPO}/pulls/${existing}`, { body }))
  else
    must(
      `Opening ${feature}'s PR`,
      "gh",
      ghWriteArgs("POST", `repos/${REPO}/pulls`, { title: lane.title, head: feature, base: MAIN, body }, { draft: "true" })
    )
}

/**
 * The writer's PR body (Summary, Evidence, Merge Danger; `pr-prompt.md`), once per lane, after its last
 * round. Read-only: whatever it leaves in the tree is dropped. Also saved under
 * this run's log folder, so a `--no-push` run (or a failed PR update) shows it. "" when it gives none.
 */
async function writePrBody(b: Runner, lane: Lane, merged: Set<number>) {
  const tickets = [...merged]
    .sort((a, c) => a - c)
    .map((n) => `- #${n} ${gh<{ title: string }>(["api", `repos/${REPO}/issues/${n}`]).title}`)
    .join("\n")
  const res = await agentRun(b, {
    name: `pr-writer:${lane.feature}`,
    maxIterations: 1,
    agent: sandcastle.claudeCode(models.writer),
    promptFile: "./.sandcastle/pr-prompt.md",
    promptArgs: {
      BRANCH: lane.feature,
      BASE: REMOTE_MAIN,
      SPEC: lane.specs.map((s) => s.text).join("\n\n---\n\n"),
      TICKETS: tickets
    }
  })
  if ((await git(b, "status --porcelain")).stdout.trim()) {
    console.error(`  ! pr-writer:${lane.feature} changed the tree; dropped.`)
    await git(b, "reset -q --hard HEAD")
    await git(b, "clean -fdq")
  }
  // The last block: an agent that quotes the template first still ends with its own body.
  // The loop adds the one 🤖 footer, below its own part; drop any the writer added.
  const written = ([...res.stdout.matchAll(/<pr-body>\s*([\s\S]*?)\s*<\/pr-body>/g)].at(-1)?.[1] ?? "")
    .replace(/^.*🤖 Generated with .*$/gm, "")
    .trim()
  if (!written) {
    console.error(`  ! pr-writer:${lane.feature} gave no <pr-body>; the PR keeps the loop's body only.`)
    return ""
  }
  const file = resolve(LOG_DIR, "pr-body.md")
  writeFileSync(file, `${written}\n`)
  console.log(`  ✎ PR body written (${file}).`)
  return written
}

// ---------------------------------------------------------------------------
// One lane, end to end
// ---------------------------------------------------------------------------

interface Lane {
  feature: string
  title: string
  specs: { number: number; title: string; text: string; owners: string[] }[]
}

function makeLane(numbers: number[]): Lane {
  const specs = numbers.map((n) => {
    const i = gh<GhIssue>(["api", `repos/${REPO}/issues/${n}`])
    return {
      number: n,
      title: i.title.replace(/^Spec:\s*/, ""),
      text: issueText(n),
      owners: i.assignees.map((a) => a.login)
    }
  })
  return {
    feature: laneBranch(specs[0]!.number, specs[0]!.title),
    title: specs.map((s) => `Spec #${s.number}: ${s.title}`).join(" + "),
    specs
  }
}

/** `Ticket graph: read-only DAG` → `ticket-graph-read-only-dag`, at most 40 characters. */
const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")

/**
 * The spec's lane (ADR 0002): the one branch, local or on origin, named `spec-<n>-…`; a new
 * `spec-<n>-<slug>` from the spec's title when there is none. Two of them refuse the run.
 */
function laneBranch(n: number, title: string) {
  const prefix = `spec-${n}-`
  const local = tryRun("git", ["branch", "--list", `${prefix}*`, "--format=%(refname:short)"])
  const remote = tryRun("git", ["ls-remote", "--heads", "origin", `${prefix}*`])
    .split("\n")
    .map((l) => l.split("\t")[1]?.replace("refs/heads/", "") ?? "")
  const found = [...new Set([...local.split("\n"), ...remote].map((b) => b.trim()).filter((b) => b.startsWith(prefix)))]
  if (found.length > 1) throw new Error(`Spec #${n} has ${found.length} lanes (${found.join(", ")}). Delete all but one, then re-run.`)
  return found[0] ?? `${prefix}${slug(title) || "spec"}`
}

function printPlan(ready: Ticket[], waiting: (Ticket & { why: string })[]) {
  const all = [...ready, ...waiting].sort((a, b) => a.number - b.number)
  console.log(`Touch sets:\n${all.map((t) => `  #${t.number} ${t.title}\n      ${touchList(t)}`).join("\n") || "  (no open tickets)"}`)
  const { batch, deferred } = planRound(ready, PARALLEL)
  console.log(
    `Round 1 would run:\n${batch.map((t) => `  ▸ #${t.number} ${t.title}  [${touchList(t)}] (${priorityNote(t)})`).join("\n") || "  (none)"}`
  )
  console.log(
    `Ready, deferred to a later round:\n${deferred.map(({ t, why }) => `  · #${t.number} ${t.title} (${why})`).join("\n") || "  (none)"}`
  )
  console.log(`Waiting:\n${waiting.map((t) => `  · #${t.number} ${t.title} (${t.why})`).join("\n") || "  (none)"}`)
  const missing = all.filter((t) => t.touches === undefined)
  console.log(`Missing ## Touches (each runs alone): ${missing.map((t) => `#${t.number}`).join(", ") || "none"}`)
}

async function runLane(lane: Lane) {
  const { feature } = lane
  const numbers = lane.specs.map((s) => s.number)
  const specText = (n: number) => lane.specs.find((s) => s.number === n)!.text
  console.log(`\n########## ${lane.title}  (${feature}) ##########`)

  if (DRY_RUN) {
    const { ready, waiting } = frontier(numbers, feature, mergedInto(feature), new Set())
    printPlan(ready, waiting)
    return
  }

  // The primary sources a conflict on the lane is resolved against.
  const laneSpec = lane.specs.map((s) => s.text).join("\n\n---\n\n")
  const integ = await sandcastle.createSandbox({ branch: feature, baseBranch: REMOTE_MAIN, sandbox: box(), hooks })
  // A ticket released this run (BLOCKED, failed, red gate) is never dispatched again this run.
  const failed = new Set<number>()
  try {
    await discardLeftovers(integ, feature)
    // A red base fails every ticket's merge gate and releases them all. Check it before claiming.
    const startSync = await rebaseFeatureOntoMain(integ, feature, laneSpec)
    if (startSync === "failed") throw new Error(`Could not rebase ${feature} onto ${REMOTE_MAIN}`)
    // An install failure is the registry or the network, not red code: say so.
    const install = await integ.exec(INSTALL)
    if (install.exitCode !== 0) throw new Error(`\`${INSTALL}\` failed in the sandbox (registry or network). Re-run.\n${tail(install)}`)
    await preflight(integ, feature, "the lane's start")

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const synced = await rebaseFeatureOntoMain(integ, feature, laneSpec)
      if (synced === "failed") throw new Error(`Could not rebase ${feature} onto ${REMOTE_MAIN}`)
      if (synced === "rebased" && round > 1) await preflight(integ, feature, `the rebase onto ${REMOTE_MAIN}`)

      const merged = mergedInto(feature)
      const { ready, waiting } = frontier(numbers, feature, merged, failed)
      const { batch, deferred } = planRound(ready, PARALLEL)
      console.log(`\n=== ${feature} · round ${round}/${MAX_ROUNDS} ===`)
      if (batch.length === 0) {
        console.log(`Nothing ready.${waiting.length ? `\n${waiting.map((t) => `  · #${t.number} ${t.title} (${t.why})`).join("\n")}` : ""}`)
        break
      }
      console.log(batch.map((t) => `  ▸ #${t.number} ${t.title}  [${touchList(t)}] (${priorityNote(t)})`).join("\n"))
      if (deferred.length) console.log(deferred.map(({ t, why }) => `  · #${t.number} next round: ${why}`).join("\n"))

      // Execute in parallel: one worktree per ticket, cut from the feature tip.
      const executed = await Promise.allSettled(
        batch.map(async (t) => {
          claim(t.number)
          const branch = `issue-${t.number}`
          const kept = " Its commits stay on the branch, and the next run continues from them."
          const ISSUE = issueText(t.number)
          const SPEC = specText(t.spec)
          const sb = await sandcastle.createSandbox({ branch, baseBranch: feature, sandbox: box(), hooks })
          try {
            // A cancelled run's uncommitted work on the ticket: keep it, for the implementer to check.
            await commitLeftovers(sb, `an earlier run of #${t.number}`)
            const impl = await agentRun(sb, {
              name: `implementer:${t.number}`,
              maxIterations: 8,
              completionSignal: [DONE, BLOCKED],
              agent: sandcastle.claudeCode(models.implementer),
              promptFile: "./.sandcastle/implement-prompt.md",
              promptArgs: { ISSUE, SPEC, BRANCH: branch, BASE: feature, RULES }
            })
            await commitLeftovers(sb, `implementer:${t.number}`, models.implementer)
            // Count the branch's commits past the feature, not this run's: a resumed ticket may
            // already be done, and its implementer rightly adds nothing.
            const ahead = Number((await git(sb, `rev-list --count ${feature}..HEAD`)).stdout.trim()) || 0
            const why =
              impl.completionSignal === BLOCKED
                ? `The implementer stopped and said why:\n\n${
                    impl.stdout
                      .slice(impl.stdout.lastIndexOf(BLOCKED) + BLOCKED.length)
                      .trim()
                      .slice(0, 2000) || "(no reason given)"
                  }\n\n${ahead ? kept : ""}`
                : impl.completionSignal !== DONE
                  ? `The implementer did not finish in its iterations.${ahead ? kept : ""}`
                  : ahead === 0
                    ? `The implementer made no commits. If the ticket needs a decision, add it under **Questions**.\n\nThe implementer's last words:\n\n${impl.stdout.slice(-1500)}`
                    : ""
            if (why) {
              const wt = sb.worktreePath
              await sb.close().catch(() => {})
              removeWorktree(wt)
              return { t, branch, sb: null, why }
            }
            await reviewAndFix(sb, { BRANCH: branch, BASE: feature, SPEC, ISSUE, label: String(t.number) })
            return { t, branch, sb, why: "" }
          } catch (err) {
            await commitLeftovers(sb, `ticket #${t.number}`).catch(() => {})
            const wt = sb.worktreePath
            await sb.close().catch(() => {})
            removeWorktree(wt)
            throw err
          }
        })
      )

      // Integrate one at a time: rebase onto the current lane tip, merge --no-ff, gate, and revert
      // the merge if anything fails.
      let mergedThisRound = 0
      for (const [i, outcome] of executed.entries()) {
        const t = batch[i]!
        if (outcome.status === "rejected") {
          failed.add(t.number)
          release(t.number, `The implement or review step failed:\n\n\`\`\`\n${String(outcome.reason).slice(0, 1500)}\n\`\`\``)
          console.error(`  ✗ #${t.number}: ${outcome.reason}`)
          continue
        }
        const { branch, sb } = outcome.value
        if (!sb) {
          failed.add(t.number)
          release(t.number, outcome.value.why)
          console.log(`  – #${t.number}:\n${indent(outcome.value.why)}`)
          continue
        }
        const ISSUE = issueText(t.number)
        let why = ""
        // Every failure below returns the feature to this commit.
        const before = (await git(integ, "rev-parse HEAD")).stdout.trim()
        try {
          if (!(await rebaseOnto(sb, feature, branch, ISSUE))) why = `Rebasing onto \`${feature}\` failed.`
          else {
            if (!(await mergeNoFf(integ, branch, feature, ISSUE))) why = `Merging into \`${feature}\` failed.`
            else {
              const check = await gateWithFix(integ, mergeGate(before), {
                label: `${t.number}-gate`,
                what: `merge gate for #${t.number}`,
                BRANCH: feature,
                BASE: before,
                ISSUE,
                SPEC: specText(t.spec)
              })
              if (check.exitCode !== 0) {
                console.error(`  ✗ #${t.number}: gate failed after merge and its fix pass, reverting.`)
                why = `The merge gate failed (\`${mergeGate(before)}\`), and its fix pass didn't turn it green:\n\n\`\`\`\n${(check.stderr || check.stdout).slice(-1500)}\n\`\`\``
              }
            }
          }
        } catch (err) {
          why = `Integrating it failed:\n\n\`\`\`\n${String(err).slice(0, 1500)}\n\`\`\``
        } finally {
          // Leave the feature clean for the next ticket: no half-done merge, rebase or regeneration.
          if (why) await resetTo(integ, before)
          if (!(await inProgress(sb))) await commitLeftovers(sb, `ticket #${t.number}`).catch(() => {})
          const wt = sb.worktreePath
          await sb.close().catch(() => {})
          removeWorktree(wt)
          // A merged branch is contained in the feature; a failed one stays for inspection
          // until the next run's cleanup.
          if (!why) tryRun("git", ["branch", "-D", branch])
        }
        if (why) {
          failed.add(t.number)
          release(t.number, `${why}\n\nThe branch \`${branch}\` is kept: the next run continues on it. Delete it to start the ticket over.`)
          console.log(`  – #${t.number}:\n${indent(why)}`)
          continue
        }
        const sha = (await git(integ, "rev-parse --short HEAD")).stdout.trim()
        closeMerged(t.number, feature, sha)
        mergedThisRound++
        console.log(`  ✓ #${t.number}: merged into ${feature}.`)
      }

      // A round that merges nothing still shrinks the frontier (its tickets join `failed`), so the
      // next round tries the ready tickets that didn't fit in this batch.
      if (mergedThisRound > 0) updatePr(lane, mergedInto(feature))
    }

    const merged = mergedInto(feature)
    if (merged.size === 0) return

    console.log(`\n=== ${feature}: final gate (full suite) ===`)
    const laneBase = (await git(integ, `merge-base ${REMOTE_MAIN} HEAD`)).stdout.trim()
    const final = await gateWithFix(integ, GATE, {
      label: `${feature}-gate`,
      what: "lane-end gate",
      BRANCH: feature,
      BASE: laneBase,
      ISSUE: NO_TICKET,
      SPEC: laneSpec
    })
    const red = final.exitCode === 0 ? "" : `> ⚠ The full suite fails on this lane after its fix pass. See the run's log folder.\n\n`
    if (red) console.error(`  ✗ lane-end gate still failing; the PR says so.`)

    console.log(`\n=== ${feature}: recheck decisions ===`)
    await recheckDecisions(integ, feature, merged).catch((err) => {
      console.error(`  ! rechecker failed: ${String(err).split("\n")[0]}; every decision stays open.`)
    })

    console.log(`\n=== ${feature}: PR body ===`)
    const written = await writePrBody(integ, lane, merged).catch((err) => {
      console.error(`  ! pr-writer failed: ${String(err).split("\n")[0]}`)
      return ""
    })
    updatePr(lane, merged, red + written || undefined)
    // Name what didn't land, so a green lane never reads as a finished spec.
    const left = frontier(numbers, feature, merged, failed).waiting
    const unfinished = [
      ...[...failed].map((n) => `  ✗ #${n} failed (its ticket comment says why)`),
      ...left.filter((t) => !failed.has(t.number)).map((t) => `  · #${t.number} ${t.title} (${t.why})`)
    ]
    console.log(
      `\n${feature}: ${merged.size} ticket(s) merged.${PUSH ? " The draft PR is up to date." : ""}${
        unfinished.length ? `\nNOT DONE: ${unfinished.length} ticket(s) didn't land:\n${unfinished.join("\n")}` : ""
      }`
    )
  } finally {
    // Only the gate's untracked litter goes; tracked changes keep the worktree (logged).
    if (!(await inProgress(integ).catch(() => undefined))) await git(integ, "clean -fdq").catch(() => {})
    const wt = integ.worktreePath
    await integ.close().catch(() => {})
    removeWorktree(wt)
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

if (!Number.isInteger(SPEC) || SPEC <= 0) {
  console.error("Usage: pnpm sandcastle --spec <issue number> [--dry-run] [--parallel 4] [--rounds 12] [--no-push]")
  process.exit(1)
}
/** Copy everything the loop prints to `file`, timestamped and without colours. */
function teeConsole(file: string) {
  for (const level of ["log", "warn", "error"] as const) {
    const print = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      print(...args)
      try {
        appendFileSync(file, `[${new Date().toISOString().slice(11, 19)}] ${stripVTControlCharacters(format(...args))}\n`)
      } catch {}
    }
  }
}

const lane = makeLane(SPECS)
if (DRY_RUN) {
  try {
    assertLaneIsMine(lane)
  } catch (err) {
    console.warn(`! A real run would refuse this lane: ${(err as Error).message}`)
  }
  await runLane(lane)
} else {
  mkdirSync(LOG_DIR, { recursive: true })
  teeConsole(CONSOLE_LOG)
  console.log(`Logs: ${LOG_DIR}`)
  try {
    assertLaneIsMine(lane)
    cleanupStaleTickets(lane)
    await runLane(lane)
  } catch (err) {
    console.error(`\n✗ The run stopped: ${err instanceof Error ? err.message : String(err)}\n  Logs: ${LOG_DIR}`)
    process.exitCode = 1
  }
}
