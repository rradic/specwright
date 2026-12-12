/**
 * A run's files under `.specwright/logs/spec-<n>/` (spec #19): `run.lock`, which keeps one run per
 * lane, and the run's folder `<runId>/` with `events.jsonl` and one `<ticket>-<role>.log` per
 * worker role. Writes are synchronous so the file's order is the emit order.
 */
import { appendFileSync } from "node:fs"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { decodeEventLine, encodeEventLine, type RunEvent } from "@specwright/core"

export interface RunLock {
  readonly runId: string
  readonly pid: number
  readonly startedAt: string
}

export const specLogDir = (root: string, spec: number) => join(root, ".specwright", "logs", `spec-${spec}`)
const lockFile = (root: string, spec: number) => join(specLogDir(root, spec), "run.lock")

/** The run's id: its UTC start time to the second, safe in a path: `2026-12-12T10-30-00Z`. */
export const runIdOf = (startedAt: Date) => `${startedAt.toISOString().slice(0, 19).replaceAll(":", "-")}Z`

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}

const readLock = async (root: string, spec: number): Promise<RunLock | undefined> => {
  try {
    const lock = JSON.parse(await readFile(lockFile(root, spec), "utf8")) as RunLock
    return typeof lock === "object" && lock !== null ? lock : undefined
  } catch {
    return undefined
  }
}

/** The lane's lock when its process is still alive; a stale or missing lock is `undefined`. */
export async function liveLock(root: string, spec: number): Promise<RunLock | undefined> {
  const lock = await readLock(root, spec)
  return lock && typeof lock.pid === "number" && alive(lock.pid) ? lock : undefined
}

/** `held`: a live run has the lane. Else the lock is ours, and `took` is the dead run's lock it replaced, if any. */
export type Acquired = { readonly held: RunLock } | { readonly took: RunLock | undefined }

/**
 * Takes the lane's lock atomically (`wx`). A stale lock, whose process died, is replaced after
 * re-reading it and returned as `took`, so the caller can clean up after the dead run; a lost race
 * for the replacement refuses too.
 */
export async function acquireLock(root: string, spec: number, lock: RunLock): Promise<Acquired> {
  await mkdir(specLogDir(root, spec), { recursive: true })
  const file = lockFile(root, spec)
  let took: RunLock | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, JSON.stringify(lock), { flag: "wx" })
      return { took }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    }
    const held = await liveLock(root, spec)
    if (held) return { held }
    const stale = await readLock(root, spec)
    if (stale && typeof stale.runId === "string" && typeof stale.pid === "number") took = stale
    await rm(file, { force: true })
  }
  return { held: (await liveLock(root, spec)) ?? { runId: "unknown", pid: 0, startedAt: lock.startedAt } }
}

/** Removes the lock if it is still this run's. */
export async function releaseLock(root: string, spec: number, runId: string): Promise<void> {
  const lock = await readFile(lockFile(root, spec), "utf8").then(
    (t) => JSON.parse(t) as RunLock,
    () => undefined
  )
  if (lock?.runId === runId) await rm(lockFile(root, spec), { force: true })
}

const IGNORED = ["logs/", "worktrees/"]

/** Makes sure `.specwright/.gitignore` keeps the logs and worktrees out of git. */
export async function ignoreRunFiles(root: string): Promise<void> {
  const file = join(root, ".specwright", ".gitignore")
  const text = await readFile(file, "utf8").catch(() => "")
  const lines = new Set(text.split("\n").map((l) => l.trim()))
  const missing = IGNORED.filter((l) => !lines.has(l))
  if (!missing.length) return
  await mkdir(join(root, ".specwright"), { recursive: true })
  await writeFile(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`)
}

export class RunLog {
  private constructor(readonly dir: string) {}

  static async open(dir: string): Promise<RunLog> {
    await mkdir(dir, { recursive: true })
    return new RunLog(dir)
  }

  event(event: RunEvent): void {
    appendFileSync(join(this.dir, "events.jsonl"), `${encodeEventLine(event)}\n`)
  }

  /** `<ticket>-<role>.log`, or `lane-<role>.log` for output no ticket owns (the preflight and lane-end gates and their fix passes). */
  output(ticket: number | undefined, role: string, chunk: string): void {
    appendFileSync(join(this.dir, `${ticket ?? "lane"}-${role}.log`), chunk)
  }
}

/** The lane commits a run's `worker.merged` events name: the merges that passed their gate. */
export async function mergedCommits(root: string, spec: number, runId: string): Promise<Set<string>> {
  const text = await readFile(join(specLogDir(root, spec), runId, "events.jsonl"), "utf8").catch(() => "")
  const commits = new Set<string>()
  for (const line of text.split("\n").filter(Boolean)) {
    const decoded = decodeEventLine(line)
    if (decoded.ok && decoded.event.kind === "worker.merged") commits.add(decoded.event.commit)
  }
  return commits
}

/**
 * The tickets whose last `worker.*` event over every run of the spec's lane is a merge, each with its
 * merge commit; runs in the order they started (their ids sort by time), a run's events in the order it wrote them.
 */
export async function lastMerges(root: string, spec: number): Promise<Map<number, string>> {
  const dir = specLogDir(root, spec)
  const runs = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name)
  const last = new Map<number, RunEvent>()
  for (const run of runs.sort()) {
    const text = await readFile(join(dir, run, "events.jsonl"), "utf8").catch(() => "")
    for (const line of text.split("\n").filter(Boolean)) {
      const decoded = decodeEventLine(line)
      if (decoded.ok && decoded.event.kind.startsWith("worker.") && "ticket" in decoded.event) last.set(decoded.event.ticket, decoded.event)
    }
  }
  const merges = new Map<number, string>()
  for (const [ticket, event] of last) if (event.kind === "worker.merged") merges.set(ticket, event.commit)
  return merges
}

/**
 * Ends a dead run's `events.jsonl` with the `run.finish` it never wrote (`error`, "process died"),
 * on the lane its `run.start` names. Nothing when the log is missing or already finished.
 */
export async function closeDeadLog(root: string, spec: number, runId: string, lane: string, at: string): Promise<void> {
  const dir = join(specLogDir(root, spec), runId)
  const text = await readFile(join(dir, "events.jsonl"), "utf8").catch(() => undefined)
  if (text === undefined) return
  const events = text
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const decoded = decodeEventLine(line)
      return decoded.ok ? [decoded.event] : []
    })
  if (events.some((e) => e.kind === "run.finish")) return
  const named = events.find((e) => e.kind === "run.start")?.lane ?? lane
  const log = await RunLog.open(dir)
  if (!text.endsWith("\n")) appendFileSync(join(dir, "events.jsonl"), "\n")
  log.event({ kind: "run.finish", run: runId, lane: named, at, reason: "error", message: "process died" })
}
