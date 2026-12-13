/**
 * A run's files under `.specwright/logs/spec-<n>/` (spec #19): `run.lock`, which keeps one run per
 * lane, and the run's folder `<runId>/` with `events.jsonl` and one `<ticket>-<role>.jsonl` of
 * worker output blocks per worker role (#51). Writes are synchronous so the file's order is the
 * emit order. The folders are the only record of a lane's runs: no index, never pruned.
 */
import { appendFileSync } from "node:fs"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  decodeEventLine,
  decodeOutputLine,
  encodeEventLine,
  encodeOutputLine,
  type FinishReason,
  type OutputBlock,
  type OutputBody,
  type OutputRole,
  type RunEvent,
  type Step
} from "@specwright/core"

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

/** Where a block comes from: its ticket (absent for lane output), its role and its step. */
export interface OutputSource {
  readonly ticket: number | undefined
  readonly role: OutputRole
  readonly step: Step | undefined
}

export class RunLog {
  private constructor(
    readonly dir: string,
    private seq: number
  ) {}

  /** Opens a run's folder; numbering goes on after the highest `seq` already in it. */
  static async open(dir: string): Promise<RunLog> {
    await mkdir(dir, { recursive: true })
    const { events, blocks } = await readHistory(dir)
    return new RunLog(dir, Math.max(0, ...events.map((e) => e.seq ?? 0), ...blocks.map((b) => b.seq)))
  }

  /** Writes the event with the run's next `seq`, and returns it so numbered. */
  event(event: RunEvent): RunEvent {
    const numbered = { ...event, seq: ++this.seq }
    appendFileSync(join(this.dir, "events.jsonl"), `${encodeEventLine(numbered)}\n`)
    return numbered
  }

  /**
   * Writes a block with the run's next `seq` to `<ticket>-<role>.jsonl`, or `lane-<role>.jsonl` for
   * output no ticket owns (the preflight and lane-end gates and the lane-end fix pass); returns it.
   */
  output(run: string, at: string, source: OutputSource, body: OutputBody): OutputBlock {
    const block = {
      ...body,
      run,
      at,
      seq: ++this.seq,
      ...(source.ticket === undefined ? {} : { ticket: source.ticket }),
      role: source.role,
      ...(source.step === undefined ? {} : { step: source.step })
    } as OutputBlock
    appendFileSync(join(this.dir, `${source.ticket ?? "lane"}-${source.role}.jsonl`), `${encodeOutputLine(block)}\n`)
    return block
  }
}

/** A run's events (in the order written) and its output blocks (in `seq` order). */
export interface RunHistory {
  readonly events: readonly RunEvent[]
  readonly blocks: readonly OutputBlock[]
}

const lines = (text: string) => text.split("\n").filter(Boolean)

/**
 * Reads a run's folder. A line that doesn't decode is skipped: the last one may be half written
 * while the run goes on, and the live stream delivers it whole.
 */
export async function readHistory(dir: string): Promise<RunHistory> {
  const events = lines(await readFile(join(dir, "events.jsonl"), "utf8").catch(() => "")).flatMap((line) => {
    const decoded = decodeEventLine(line)
    return decoded.ok ? [decoded.event] : []
  })
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl") && f !== "events.jsonl")
  const blocks: OutputBlock[] = []
  for (const file of files) {
    for (const line of lines(await readFile(join(dir, file), "utf8").catch(() => ""))) {
      const decoded = decodeOutputLine(line)
      if (decoded.ok) blocks.push(decoded.block)
    }
  }
  return { events, blocks: blocks.sort((a, b) => a.seq - b.seq) }
}

/** The folder of run `run`, on whichever lane it ran; `undefined` when no lane has it. */
export async function findRunDir(root: string, run: string): Promise<string | undefined> {
  if (run === "" || run.includes("/") || run.includes("\\") || run.startsWith(".")) return undefined
  const logs = join(root, ".specwright", "logs")
  const specs = (await readdir(logs, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name)
  for (const spec of specs.sort()) {
    const dir = join(logs, spec, run)
    const found = await readFile(join(dir, "events.jsonl"), "utf8").then(
      () => true,
      () => false
    )
    if (found) return dir
  }
  return undefined
}

/** One of a lane's runs, as its folder tells it (#51). `end` and `reason` are absent while it has no `run.finish`. */
export interface RunSummary {
  readonly run: string
  readonly start: string
  readonly end?: string
  readonly reason?: FinishReason
  readonly message?: string
  /** Tickets whose last `worker.*` event in the run is a merge, in ticket order. */
  readonly merged: readonly number[]
  /** Tickets whose last `worker.*` event in the run is a failure, in ticket order. */
  readonly failed: readonly number[]
}

/** The lane's runs, newest first, read from its log folders; a folder without a `run.start` is skipped. */
export async function listRuns(root: string, spec: number): Promise<RunSummary[]> {
  const dir = specLogDir(root, spec)
  const runs = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name)
  const summaries: RunSummary[] = []
  for (const run of runs.sort().reverse()) {
    const { events } = await readHistory(join(dir, run))
    const start = events.find((e) => e.kind === "run.start")
    if (!start) continue
    const finish = events.find((e) => e.kind === "run.finish")
    const last = new Map<number, RunEvent["kind"]>()
    for (const e of events) if (e.kind === "worker.merged" || e.kind === "worker.failed") last.set(e.ticket, e.kind)
    const having = (kind: RunEvent["kind"]) =>
      [...last]
        .filter(([, k]) => k === kind)
        .map(([t]) => t)
        .sort((a, b) => a - b)
    summaries.push({
      run,
      start: start.at,
      ...(finish ? { end: finish.at, reason: finish.reason, ...(finish.message === undefined ? {} : { message: finish.message }) } : {}),
      merged: having("worker.merged"),
      failed: having("worker.failed")
    })
  }
  return summaries
}

/**
 * The run as one text: every event and block in `seq` order (events without one, written before
 * #51, first, in file order). Each entry starts `#<seq> <at>`; a block's text follows on its own lines.
 */
export function exportText(history: RunHistory): string {
  type Entry = { readonly seq: number; readonly text: string }
  const entries: Entry[] = [
    ...history.events.map((e) => ({ seq: e.seq ?? 0, text: eventText(e) })),
    ...history.blocks.map((b) => ({ seq: b.seq, text: blockText(b) }))
  ]
  return `${entries
    .sort((a, b) => a.seq - b.seq)
    .map((e) => e.text)
    .join("\n")}\n`
}

const eventText = (event: RunEvent) => {
  const { kind, seq, at, run: _run, lane: _lane, ...rest } = event
  const fields = Object.entries(rest)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(" ")
  return `#${seq ?? "-"} ${at} ${kind}${fields ? ` ${fields}` : ""}`
}

const blockText = (block: OutputBlock) => {
  const who = `${block.ticket === undefined ? "lane" : `#${block.ticket}`} ${block.role}${block.step ? ` (${block.step})` : ""}`
  const head = `#${block.seq} ${block.at} ${block.kind} ${who}`
  const body =
    block.kind === "text"
      ? block.text
      : block.kind === "tool-call"
        ? `${block.name} ${block.input}`
        : block.kind === "tool-result"
          ? block.output
          : block.chunk
  return `${head}\n${indent(body)}`
}

const indent = (text: string) =>
  text
    .replace(/\n$/, "")
    .split("\n")
    .map((l) => `    ${l}`)
    .join("\n")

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
