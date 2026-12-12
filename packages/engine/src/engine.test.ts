import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { decodeEventLine, type RunEvent } from "@specwright/core"
import { simpleGit } from "simple-git"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { type FakeAgent, fakeSandbox } from "./build/sandbox.fake.js"
import { type Credentials, createEngine, type Engine, loadProjectConfig, localTracker, type WorkerOutput } from "./index.js"

const SPEC = `---
id: 1
title: "Ticket graph"
status: open
labels: [spec]
blocked_by: []
---

## Problem

Nothing reads the graph.
`

const TICKET = `---
id: 2
title: "Read the DAG"
parent: 1
status: open
labels: [ticket, ready-for-agent]
blocked_by: []
---

## What to build

A hello file.

## Touches

- \`graph\`
`

const GATES = `source: local
base: main
pr: none
build:
  gates:
    merge: ["test -f hello.txt"]
`

/** A tmpdir repo on `main`, committed by Ada: one local spec (#1, "Ticket graph") with one ready ticket (#2). */
async function project(files: Record<string, string> = {}, config = GATES): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "specwright-engine-"))
  const git = simpleGit(root)
  await git.init(["-b", "main"])
  await git.addConfig("user.name", "Ada").addConfig("user.email", "ada@example.com")
  const all: Record<string, string> = {
    "README.md": "# Project\n",
    ".specwright/project.yaml": config,
    "specs/0001-ticket-graph/spec.md": SPEC,
    "specs/0001-ticket-graph/tickets/0002-read-the-dag.md": TICKET,
    ...files
  }
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  await git.add(".").commit("Seed")
  return root
}

/** The implementer writes and commits `hello.txt`, saying what it does on the way. */
const implementer: FakeAgent = async ({ exec, say }) => {
  say("writing hello.txt\n")
  await exec("echo hello > hello.txt && git add hello.txt && git commit -q -m 'Add hello (#2)'")
  return "Done. <promise>COMPLETE</promise>"
}

const CREDENTIALS: Credentials = { claude: "claude-secret" }
const AT = new Date("2026-12-12T10:30:00.123Z")
const RUN_ID = "2026-12-12T10-30-00Z"

interface Host {
  readonly root: string
  readonly engine: Engine
  readonly events: RunEvent[]
  readonly output: WorkerOutput[]
  /** Resolves with the events once `run.finish` arrives. */
  readonly finished: Promise<RunEvent[]>
}

/** The headless test host: an engine over the local tracker and the fake sandbox, collecting both streams. */
async function host(root: string, agents: Parameters<typeof fakeSandbox>[0] = { implementer }): Promise<Host> {
  const config = await loadProjectConfig(root)
  const tracker = localTracker({ root, specsDir: "specs", base: config.base })
  const engine = createEngine({ root, config, tracker, sandbox: fakeSandbox(agents), clock: () => AT })
  const events: RunEvent[] = []
  const output: WorkerOutput[] = []
  const finished = new Promise<RunEvent[]>((resolve) => {
    engine.subscribe((event) => {
      events.push(event)
      if (event.kind === "run.finish") resolve(events)
    })
  })
  engine.subscribeOutput((o) => output.push(o))
  return { root, engine, events, output, finished }
}

const LANE = "spec-1-ticket-graph"
const runDir = (root: string) => join(root, ".specwright", "logs", "spec-1", RUN_ID)
const git = (root: string, args: string[]) => simpleGit(root).raw(args)
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

/** A host whose identity is in git config: identity variables in this process's env would override it. */
const IDENTITY_ENV = ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]
const saved = Object.fromEntries(IDENTITY_ENV.map((k) => [k, process.env[k]]))
beforeAll(() => {
  for (const k of IDENTITY_ENV) delete process.env[k]
})
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v
})

describe("the engine", () => {
  test("plan returns the round plan and writes nothing", async () => {
    const root = await project()
    const { engine } = await host(root)
    const plan = await engine.plan(1)
    expect(plan.goes.map((g) => g.ticket.number)).toEqual([2])
    expect(await git(root, ["branch", "--list", "spec-*"])).toBe("")
    expect(await exists(join(root, ".specwright", "logs"))).toBe(false)
  })

  test("builds one ticket end to end: events in order, a --no-ff merge on the lane, the ticket closed there", async () => {
    const root = await project()
    const h = await host(root)
    const started = await h.engine.start(1, { credentials: CREDENTIALS })
    expect(started).toEqual({ ok: true, run: RUN_ID })
    const events = await h.finished

    const kinds = events.map((e) => (e.kind === "step.start" || e.kind === "step.finish" ? `${e.kind}:${e.step}` : e.kind))
    expect(kinds).toEqual([
      "run.start",
      "round.start",
      "worker.start",
      "step.start:implement",
      "step.finish:implement",
      "step.start:merge",
      "step.finish:merge",
      "gate.result",
      "worker.merged",
      "round.finish",
      "run.finish"
    ])
    expect(events[0]).toMatchObject({ kind: "run.start", run: RUN_ID, lane: LANE, spec: 1 })
    expect(events.find((e) => e.kind === "gate.result")).toMatchObject({ gate: "merge", passed: true })
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })

    // The same events, in the same order, in events.jsonl.
    const lines = (await readFile(join(runDir(root), "events.jsonl"), "utf8")).trim().split("\n")
    expect(lines.map((l) => decodeEventLine(l))).toEqual(events.map((event) => ({ ok: true, event })))

    // The lane's tip merges issue-2 with --no-ff: two parents, the second the ticket's commit.
    const merge = events.find((e) => e.kind === "worker.merged")
    const parents = (await git(root, ["rev-list", "--parents", "-n", "1", (merge as { commit: string }).commit])).trim().split(" ")
    expect(parents).toHaveLength(3)
    expect(await git(root, ["log", "-1", "--format=%s", parents[2] as string])).toBe("Add hello (#2)\n")
    expect(await git(root, ["merge-base", "--is-ancestor", (merge as { commit: string }).commit, LANE])).toBe("")

    // The ticket is closed by a commit on the lane, after the merge; main still has it open.
    const close = (await git(root, ["log", "-1", "--format=%s", LANE])).trim()
    expect(close).toBe("Close #2: Read the DAG")
    const onLane = await git(root, ["show", `${LANE}:specs/0001-ticket-graph/tickets/0002-read-the-dag.md`])
    expect(onLane).toContain("status: closed")
    expect(await readFile(join(root, "specs/0001-ticket-graph/tickets/0002-read-the-dag.md"), "utf8")).toContain("status: open")
  })

  test("worker output goes to its own stream and log file, never to events.jsonl", async () => {
    const root = await project()
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(h.output).toContainEqual({ run: RUN_ID, ticket: 2, role: "implementer", chunk: "writing hello.txt\n" })
    expect(h.output.some((o) => o.role === "gate")).toBe(true)
    expect(await readFile(join(runDir(root), "2-implementer.log"), "utf8")).toContain("writing hello.txt")
    expect(await readFile(join(runDir(root), "events.jsonl"), "utf8")).not.toContain("writing hello.txt")
  })

  test("engine commits carry the host's identity and a Specwright-Run trailer", async () => {
    const root = await project()
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    const log = await git(root, [
      "log",
      "--first-parent",
      "--format=%an <%ae>|%cn|%(trailers:key=Specwright-Run,valueonly)",
      `main..${LANE}`
    ])
    const commits = log.trim().split("\n").filter(Boolean)
    expect(commits).toEqual([`Ada <ada@example.com>|Ada|${RUN_ID}`, `Ada <ada@example.com>|Ada|${RUN_ID}`])
    // The agent's commit carries the same identity, handed into the sandbox.
    expect(await git(root, ["log", "-1", "--format=%an <%ae>", `${LANE}~1^2`])).toBe("Ada <ada@example.com>\n")
  })

  test("logs and worktrees live under .specwright/ and git ignores them", async () => {
    const root = await project()
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(await exists(join(runDir(root), "events.jsonl"))).toBe(true)
    expect(await git(root, ["check-ignore", ".specwright/logs/x", ".specwright/worktrees/x"])).toBe(
      ".specwright/logs/x\n.specwright/worktrees/x\n"
    )
  })

  test("a red merge gate reverts the merge on the lane and fails the ticket", async () => {
    const root = await project({}, GATES.replace("test -f hello.txt", "false"))
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    const kinds = events.map((e) => e.kind)
    expect(kinds).toContain("worker.failed")
    expect(kinds).not.toContain("worker.merged")
    // The merge stays in history, followed by its revert: hello.txt is gone from the lane's tip.
    const subjects = (await git(root, ["log", "--first-parent", "--format=%s", `main..${LANE}`])).trim().split("\n")
    expect(subjects[0]).toMatch(/^Revert "?Merge issue-2|^Revert merge of issue-2/)
    expect(subjects.some((s) => s.startsWith("Merge issue-2"))).toBe(true)
    expect(await git(root, ["ls-tree", "--name-only", LANE])).not.toContain("hello.txt")
  })

  test("two starts on one lane: exactly one gets the lock", async () => {
    const root = await project()
    const h = await host(root)
    const [a, b] = await Promise.all([h.engine.start(1, { credentials: CREDENTIALS }), h.engine.start(1, { credentials: CREDENTIALS })])
    await h.finished
    expect([a.ok, b.ok].sort()).toEqual([false, true])
  })

  describe("start refuses, with a reason and no side effects", () => {
    const refuses = async (root: string, credentials: Credentials, reason: RegExp) => {
      const before = await git(root, ["for-each-ref"])
      const h = await host(root)
      const started = await h.engine.start(1, { credentials })
      expect(started).toEqual({ ok: false, reason: expect.stringMatching(reason) })
      expect(h.events).toEqual([])
      expect(await git(root, ["for-each-ref"])).toBe(before)
      expect(await git(root, ["status", "--porcelain", "--untracked-files=all"])).toBe("")
    }

    test("a live run on the lane", async () => {
      const lock = JSON.stringify({ runId: "2026-12-12T09-00-00Z", pid: process.pid, startedAt: "2026-12-12T09:00:00.000Z" })
      const root = await project()
      await mkdir(join(root, ".specwright/logs/spec-1"), { recursive: true })
      await writeFile(join(root, ".specwright/logs/spec-1/run.lock"), lock)
      // The lock itself is gitignored on a real project; here only the lane and the tree matter.
      await writeFile(join(root, ".git/info/exclude"), ".specwright/logs/\n")
      await refuses(root, CREDENTIALS, /already running.*2026-12-12T09-00-00Z/)
      expect(await readFile(join(root, ".specwright/logs/spec-1/run.lock"), "utf8")).toBe(lock)
    })

    test("no Claude credential", async () => {
      await refuses(await project(), {}, /Claude credential/)
    })

    test("no gates configured", async () => {
      await refuses(await project({}, "source: local\nbase: main\npr: none\n"), CREDENTIALS, /no gates configured/)
    })

    test("no git user.name", async () => {
      const root = await project()
      await simpleGit(root).raw(["config", "--unset", "user.name"])
      // Keep the global user.name out of the way: simple-git drops GIT_CONFIG_GLOBAL from git's env, so move HOME.
      const home = process.env.HOME
      process.env.HOME = await mkdtemp(join(tmpdir(), "specwright-home-"))
      try {
        await refuses(root, CREDENTIALS, /user\.name/)
      } finally {
        process.env.HOME = home
      }
    })
  })
})
