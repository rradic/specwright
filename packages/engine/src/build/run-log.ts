/**
 * A run's files under `.specwright/logs/spec-<n>/` (spec #19): `run.lock`, which keeps one run per
 * lane, and the run's folder `<runId>/` with `events.jsonl` and one `<ticket>-<role>.log` per
 * worker role. Writes are synchronous so the file's order is the emit order.
 */
import { appendFileSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { encodeEventLine, type RunEvent } from "@specwright/core"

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

/** The lane's lock when its process is still alive; a stale or missing lock is `undefined`. */
export async function liveLock(root: string, spec: number): Promise<RunLock | undefined> {
  let lock: RunLock
  try {
    lock = JSON.parse(await readFile(lockFile(root, spec), "utf8")) as RunLock
  } catch {
    return undefined
  }
  return typeof lock.pid === "number" && alive(lock.pid) ? lock : undefined
}

/**
 * Takes the lane's lock atomically (`wx`): `undefined` when it is ours, else the live lock that won.
 * A stale lock is replaced after re-reading it; a lost race for the replacement refuses too.
 */
export async function acquireLock(root: string, spec: number, lock: RunLock): Promise<RunLock | undefined> {
  await mkdir(specLogDir(root, spec), { recursive: true })
  const file = lockFile(root, spec)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, JSON.stringify(lock), { flag: "wx" })
      return undefined
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    }
    const held = await liveLock(root, spec)
    if (held) return held
    await rm(file, { force: true })
  }
  return (await liveLock(root, spec)) ?? { runId: "unknown", pid: 0, startedAt: lock.startedAt }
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
