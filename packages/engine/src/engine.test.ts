import { spawn } from "node:child_process"
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { RunOptions } from "@ai-hero/sandcastle"
import { decodeEventLine, LOOP_PART, type RunEvent } from "@specwright/core"
import { simpleGit } from "simple-git"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import { type FakeImages, fakeImages } from "./build/image.fake.js"
import { type FakeAgent, type FakeSandbox, fakeSandbox } from "./build/sandbox.fake.js"
import { type FakeGitHub, fakeGitHub } from "./github/server.fake.js"
import {
  type Credentials,
  createEngine,
  type Engine,
  effectiveImage,
  githubTracker,
  loadProjectConfig,
  localTracker,
  type OverviewUpdate,
  RateLimited,
  type Sandbox,
  type SandcastleRun,
  sandcastleSandbox,
  Unauthorized,
  type WorkerOutput
} from "./index.js"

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
    merge: ["test ! -f red.txt"]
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

/** A reviewer that finds nothing. */
const approves: FakeAgent = async () => '<review>{"findings": []}</review>\n<promise>COMPLETE</promise>'

const COMPLETE = "<promise>COMPLETE</promise>"
const CREDENTIALS: Credentials = { claude: "claude-secret" }
const AT = new Date("2026-12-12T10:30:00.123Z")
const RUN_ID = "2026-12-12T10-30-00Z"

interface Host {
  readonly root: string
  readonly engine: Engine
  readonly sandbox: FakeSandbox
  readonly events: RunEvent[]
  readonly output: WorkerOutput[]
  /** Resolves with the events once `run.finish` arrives. */
  readonly finished: Promise<RunEvent[]>
}

/**
 * The headless test host: an engine over the local tracker, the fake sandbox and a fake image store
 * (by default holding the project's image), collecting both streams.
 */
async function host(
  root: string,
  agents: Parameters<typeof fakeSandbox>[0] = {},
  options: { at?: Date; remote?: string; githubApi?: string; images?: FakeImages; real?: Sandbox; home?: string } = {}
): Promise<Host> {
  const config = await loadProjectConfig(root)
  const tracker = localTracker({ root, specsDir: "specs", base: config.base })
  const at = options.at ?? AT
  const images = options.images ?? fakeImages([(await effectiveImage(root, config)).tag])
  const sandbox = fakeSandbox({ implementer, reviewer: approves, ...agents })
  return hostOver(
    root,
    createEngine({
      root,
      config,
      tracker,
      sandbox: options.real ?? sandbox,
      images,
      clock: () => at,
      ...(options.remote === undefined ? {} : { remote: options.remote }),
      ...(options.githubApi === undefined ? {} : { githubApi: options.githubApi }),
      ...(options.home === undefined ? {} : { home: options.home })
    }),
    sandbox
  )
}

/** Collects an engine's two streams. */
function hostOver(root: string, engine: Engine, sandbox: FakeSandbox): Host {
  const events: RunEvent[] = []
  const output: WorkerOutput[] = []
  const finished = new Promise<RunEvent[]>((resolve) => {
    engine.subscribe((event) => {
      events.push(event)
      if (event.kind === "run.finish") resolve(events)
    })
  })
  engine.subscribeOutput((o) => output.push(o))
  return { root, engine, sandbox, events, output, finished }
}

const LANE = "spec-1-ticket-graph"
const runDir = (root: string) => join(root, ".specwright", "logs", "spec-1", RUN_ID)
const git = (root: string, args: string[]) => simpleGit(root).raw(args)
/** Whether `ancestor` is in `ref`'s history (simple-git resolves `merge-base --is-ancestor`'s exit 1). */
const contains = async (dir: string, ancestor: string, ref: string) =>
  (await simpleGit(dir).raw(["merge-base", ancestor, ref])) === (await simpleGit(dir).raw(["rev-parse", ancestor]))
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
      "gate.result",
      "round.start",
      "worker.start",
      "step.start:implement",
      "step.finish:implement",
      "step.start:review",
      "step.finish:review",
      "step.start:merge",
      "step.finish:merge",
      "gate.result",
      "worker.merged",
      "round.finish",
      "gate.result",
      "run.finish"
    ])
    expect(events[0]).toMatchObject({ kind: "run.start", run: RUN_ID, lane: LANE, spec: 1 })
    expect(events.filter((e) => e.kind === "gate.result")).toMatchObject([
      { gate: "preflight", passed: true },
      { gate: "merge", passed: true },
      { gate: "lane-end", passed: true }
    ])
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })

    // The same events, in the same order, in events.jsonl.
    const lines = (await readFile(join(runDir(root), "events.jsonl"), "utf8")).trim().split("\n")
    expect(lines.map((l) => decodeEventLine(l))).toEqual(events.map((event) => ({ ok: true, event })))

    // The lane's tip merges issue-2 with --no-ff: two parents, the second the ticket's commit.
    const merge = events.find((e) => e.kind === "worker.merged")
    const parents = (await git(root, ["rev-list", "--parents", "-n", "1", (merge as { commit: string }).commit])).trim().split(" ")
    expect(parents).toHaveLength(3)
    expect(await git(root, ["log", "-1", "--format=%s", parents[2] as string])).toBe("Add hello (#2)\n")
    expect(await contains(root, (merge as { commit: string }).commit, LANE)).toBe(true)

    // The ticket is closed by a commit on the lane, after the merge; main still has it open.
    const close = (await git(root, ["log", "-1", "--format=%s", LANE])).trim()
    expect(close).toBe("Close #2: Read the DAG")
    const onLane = await git(root, ["show", `${LANE}:specs/0001-ticket-graph/tickets/0002-read-the-dag.md`])
    expect(onLane).toContain("status: closed")
    expect(await readFile(join(root, "specs/0001-ticket-graph/tickets/0002-read-the-dag.md"), "utf8")).toContain("status: open")
  })

  test("run.start carries the starter's Notify choice, so notifications can honour it (#54)", async () => {
    const root = await project()
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS, notify: false })
    await h.finished

    expect(h.events[0]).toMatchObject({ kind: "run.start", notify: false })
    expect(await readFile(join(runDir(root), "events.jsonl"), "utf8")).toContain('"notify":false')
  })

  test("worker output goes to its own stream and log file, never to events.jsonl", async () => {
    const root = await project()
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(h.output).toContainEqual(
      expect.objectContaining({ kind: "text", run: RUN_ID, ticket: 2, role: "implementer", text: "writing hello.txt\n" })
    )
    expect(h.output.some((o) => o.role === "gate")).toBe(true)
    expect(await readFile(join(runDir(root), "2-implementer.jsonl"), "utf8")).toContain("writing hello.txt")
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

  describe("gates", () => {
    /** The implementer also leaves `red.txt`, which the merge gate (`test ! -f red.txt`) rejects. */
    const redImplementer: FakeAgent = async ({ exec }) => {
      await exec("echo hello > hello.txt && echo red > red.txt && git add . && git commit -q -m 'Add hello (#2)'")
      return COMPLETE
    }

    test("a red preflight dispatches no ticket and ends the run as error with the gate's output", async () => {
      const root = await project({}, GATES.replace("test ! -f red.txt", "echo lint says no; exit 3"))
      const h = await host(root)
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      expect(events.map((e) => e.kind)).toEqual(["run.start", "gate.result", "run.finish"])
      expect(events[1]).toMatchObject({ gate: "preflight", passed: false })
      expect(events[2]).toMatchObject({ reason: "error", message: expect.stringContaining("lint says no") })
      // Nothing was claimed or built: the lane is main and no ticket branch exists.
      expect(await git(root, ["rev-parse", LANE])).toBe(await git(root, ["rev-parse", "main"]))
      expect(await git(root, ["branch", "--list", "issue-*"])).toBe("")
    })

    test("a merge gate the fix pass turns green keeps the merge", async () => {
      const root = await project()
      const fixer: FakeAgent = async ({ exec, prompt }) => {
        expect(prompt).toContain("red.txt")
        await exec("git rm -q red.txt && git commit -q -m 'Remove red.txt'")
        return "fixed"
      }
      const h = await host(root, { implementer: redImplementer, fixer })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      expect(events.filter((e) => e.kind === "gate.result")).toMatchObject([
        { gate: "preflight", passed: true },
        { gate: "merge", passed: true },
        { gate: "lane-end", passed: true }
      ])
      expect(events.map((e) => e.kind)).toContain("worker.merged")
      const files = await git(root, ["ls-tree", "--name-only", LANE])
      expect(files).toContain("hello.txt")
      expect(files).not.toContain("red.txt")
    })

    test("a merge gate still red after the fix pass reverts the merge and fails the ticket", async () => {
      const root = await project()
      const fixer: FakeAgent = async () => "I could not fix it."
      const h = await host(root, { implementer: redImplementer, fixer })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      const kinds = events.map((e) => e.kind)
      expect(kinds).toContain("worker.failed")
      expect(kinds).not.toContain("worker.merged")
      expect(events.filter((e) => e.kind === "gate.result")).toMatchObject([
        { gate: "preflight", passed: true },
        { gate: "merge", passed: false }
      ])
      // The merge stays in history, followed by its revert and the failure's comment: the lane's code is main's again.
      const subjects = (await git(root, ["log", "--first-parent", "--format=%s", `main..${LANE}`])).trim().split("\n")
      expect(subjects).toEqual(["Log on #2: Read the DAG", "Revert merge of issue-2: the merge gate failed", `Merge issue-2 into ${LANE}`])
      expect(await git(root, ["rev-parse", `${LANE}~1^{tree}`])).toBe(await git(root, ["rev-parse", "main^{tree}"]))
    })

    test("a red lane-end gate gets one fix pass", async () => {
      const root = await project(
        {},
        GATES.replace('merge: ["test ! -f red.txt"]', 'merge: ["true"]\n    lane_end: ["test -f checked.txt"]')
      )
      const fixer: FakeAgent = async ({ exec, say }) => {
        say("adding checked.txt\n")
        await exec("echo ok > checked.txt")
        return "fixed"
      }
      const h = await host(root, { implementer, fixer })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      expect(events.filter((e) => e.kind === "gate.result").at(-1)).toMatchObject({ gate: "lane-end", passed: true })
      // The fixer's uncommitted change is committed on the lane, and its output has no ticket.
      expect(await git(root, ["ls-tree", "--name-only", LANE])).toContain("checked.txt")
      const fixed = h.output.filter((o) => o.role === "fixer")
      expect(fixed.map(({ seq: _, ...o }) => o)).toEqual([
        { kind: "text", run: RUN_ID, at: AT.toISOString(), role: "fixer", step: "fix", text: "adding checked.txt\n" }
      ])
      const lines = (await readFile(join(runDir(root), "lane-fixer.jsonl"), "utf8")).trim().split("\n")
      expect(lines.map((l) => JSON.parse(l))).toEqual(fixed)
    })
  })

  describe("syncing the lane with the base", () => {
    /** An existing lane with one commit of its own, and a main that moved on since. */
    async function drifted(config: string, laneFile = "lane.txt"): Promise<string> {
      const root = await project({}, config)
      await git(root, ["checkout", "-q", "-b", LANE])
      await writeFile(join(root, laneFile), "from the lane\n")
      await git(root, ["add", "."])
      await git(root, ["commit", "-q", "-m", "Lane work"])
      await git(root, ["checkout", "-q", "main"])
      await writeFile(join(root, "main.txt"), "from main\n")
      await writeFile(join(root, laneFile === "lane.txt" ? "other.txt" : laneFile), "from main\n")
      await git(root, ["add", "."])
      await git(root, ["commit", "-q", "-m", "Main work"])
      return root
    }

    test("merge brings the base in with a --no-ff merge commit", async () => {
      const root = await drifted(GATES)
      const laneBefore = (await git(root, ["rev-parse", LANE])).trim()
      const h = await host(root)
      await h.engine.start(1, { credentials: CREDENTIALS })
      await h.finished

      const log = (await git(root, ["log", "--first-parent", "--format=%H %P|%s", `main..${LANE}`])).trim().split("\n")
      const merge = log.find((l) => l.endsWith(`|Merge main into ${LANE}`)) ?? ""
      expect(merge.split("|")[0]?.split(" ").slice(1)).toEqual([laneBefore, (await git(root, ["rev-parse", "main"])).trim()])
    })

    test("rebase replays the lane onto the base and keeps the ticket merges' --no-ff shape", async () => {
      const root = await project({}, GATES.replace("build:", "build:\n  sync: rebase"))
      const first = await host(root)
      await first.engine.start(1, { credentials: CREDENTIALS })
      await first.finished
      await writeFile(join(root, "main.txt"), "from main\n")
      await git(root, ["add", "main.txt"])
      await git(root, ["commit", "-q", "-m", "Main work"])

      const second = await host(root, { implementer }, { at: new Date("2026-12-12T11:00:00Z") })
      await second.engine.start(1, { credentials: CREDENTIALS })
      await second.finished

      expect(await contains(root, "main", LANE)).toBe(true)
      expect(await git(root, ["log", "--merges", "--format=%s", `main..${LANE}`])).toBe(`Merge issue-2 into ${LANE}\n`)
      const merge = (await git(root, ["log", "--merges", "--format=%H", `main..${LANE}`])).trim()
      expect(await git(root, ["log", "-1", "--format=%s", `${merge}^2`])).toBe("Add hello (#2)\n")
      expect(await git(root, ["rev-parse", `${merge}^1`])).toBe(await git(root, ["rev-parse", "main"]))
    })

    test("rebase force-pushes the lane with a lease when the remote has it", async () => {
      const remote = await mkdtemp(join(tmpdir(), "specwright-remote-"))
      await simpleGit(remote).init(["--bare", "-b", "main"])
      const config = GATES.replace("pr: none", "pr: github\ngithub:\n  repo: ada/project").replace("build:", "build:\n  sync: rebase")
      const root = await drifted(config)
      await git(root, ["push", "-q", remote, "main", LANE])
      const fake = await fakeGitHub("ada/project")
      const h = await host(root, { implementer }, { remote, githubApi: fake.url })
      await h.engine.start(1, { credentials: { ...CREDENTIALS, github: "t0ken" } })
      await h.finished
      await fake.close()

      const pushed = (await simpleGit(remote).raw(["rev-parse", LANE])).trim()
      expect(await contains(remote, "main", pushed)).toBe(true)
      expect(await simpleGit(remote).raw(["log", "--format=%s", `main..${pushed}`])).toContain("Lane work\n")
    })

    test.each(["merge", "rebase"])(
      "a base that conflicts with the lane ends the run as lane-conflict, the lane as it was (%s)",
      async (sync) => {
        const root = await drifted(GATES.replace("build:", `build:\n  sync: ${sync}`), "shared.txt")
        const before = await git(root, ["for-each-ref", "refs/heads"])
        const h = await host(root)
        await h.engine.start(1, { credentials: CREDENTIALS })
        const events = await h.finished

        expect(events.map((e) => e.kind)).toEqual(["run.start", "run.finish"])
        expect(events[1]).toMatchObject({ reason: "lane-conflict", message: expect.stringContaining("shared.txt") })
        expect(await git(root, ["for-each-ref", "refs/heads"])).toBe(before)
      }
    )
  })

  describe("a ticket that conflicts with the lane tip", () => {
    test("fails with the files in its comment, keeps its work on issue-<n>-conflict-<runId>, and is rebuilt from the lane tip next run", async () => {
      const root = await project()
      // An earlier attempt left issue-2 with its own hello.txt; main has since written another.
      await git(root, ["checkout", "-q", "-b", "issue-2"])
      await writeFile(join(root, "hello.txt"), "earlier attempt\n")
      await git(root, ["add", "hello.txt"])
      await git(root, ["commit", "-q", "-m", "Earlier attempt (#2)"])
      await git(root, ["checkout", "-q", "main"])
      await writeFile(join(root, "hello.txt"), "main's\n")
      await git(root, ["add", "hello.txt"])
      await git(root, ["commit", "-q", "-m", "Main's hello"])
      const attempt = (await git(root, ["rev-parse", "issue-2"])).trim()

      const first = await host(root)
      await first.engine.start(1, { credentials: CREDENTIALS })
      const events = await first.finished

      expect(events.find((e) => e.kind === "worker.failed")).toMatchObject({ ticket: 2, reason: expect.stringContaining("hello.txt") })
      const ticket = await git(root, ["show", `${LANE}:specs/0001-ticket-graph/tickets/0002-read-the-dag.md`])
      expect(ticket).toMatch(/conflicts with .*hello\.txt/)
      expect(await git(root, ["branch", "--list", "issue-2*", "--format=%(refname:short)"])).toBe(`issue-2-conflict-${RUN_ID}\n`)
      // The work survives: the earlier attempt and this run's commit, nothing rewritten.
      expect(await git(root, ["log", "--format=%s", `main..issue-2-conflict-${RUN_ID}`])).toBe("Add hello (#2)\nEarlier attempt (#2)\n")
      expect(await contains(root, attempt, `issue-2-conflict-${RUN_ID}`)).toBe(true)

      const prompts: string[] = []
      const fresh: FakeAgent = async ({ exec, prompt }) => {
        prompts.push(prompt)
        await exec("echo resolved > hello.txt && git add hello.txt && git commit -q -m 'Add hello (#2)'")
        return COMPLETE
      }
      const second = await host(root, { implementer: fresh }, { at: new Date("2026-12-12T11:00:00Z") })
      await second.engine.start(1, { credentials: CREDENTIALS })
      const again = await second.finished

      expect(prompts[0]).toContain(`issue-2-conflict-${RUN_ID}`)
      expect(again.map((e) => e.kind)).toContain("worker.merged")
      expect(await git(root, ["show", `${LANE}:hello.txt`])).toBe("resolved\n")
    })
  })

  test("two starts on one lane: exactly one gets the lock", async () => {
    const root = await project()
    const h = await host(root)
    const [a, b] = await Promise.all([h.engine.start(1, { credentials: CREDENTIALS }), h.engine.start(1, { credentials: CREDENTIALS })])
    await h.finished
    expect([a.ok, b.ok].sort()).toEqual([false, true])
  })

  describe("review, the fix pass and decisions", () => {
    const review = (...findings: object[]) => `<review>\n${JSON.stringify({ findings })}\n</review>\n<promise>COMPLETE</promise>`
    const HARD = { severity: "hard", where: "hello.txt", finding: "No fix.txt.", source: "ticket: A hello file." }
    const DECISION = { severity: "decision", where: "hello.txt", finding: "Greet in English or Croatian?", source: "spec vs ADR 1" }
    /** The fixer adds the file the hard finding asks for. */
    const fixer: FakeAgent = async ({ exec, prompt }) => {
      expect(prompt).toContain("No fix.txt.")
      await exec("echo fixed > fix.txt && git add fix.txt && git commit -q -m 'Fix review findings (#2)'")
      return "<promise>COMPLETE</promise>"
    }

    test("a hard finding gets one fix pass that lands in the merge; a decision is recorded and raised, never fixed", async () => {
      const root = await project()
      const h = await host(root, { reviewer: async () => review(HARD, DECISION), fixer })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      const steps = events.flatMap((e) => (e.kind === "step.start" ? [e.step] : []))
      expect(steps).toEqual(["implement", "review", "fix", "merge"])
      expect(events.find((e) => e.kind === "decision.raised")).toMatchObject({
        kind: "decision.raised",
        run: RUN_ID,
        lane: LANE,
        at: AT.toISOString(),
        ticket: 2,
        text: "Greet in English or Croatian?"
      })
      expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
      // The fix is in the merged branch: the lane's merge commit's second parent is the fix.
      expect(await git(root, ["log", "-1", "--format=%s", `${LANE}~1^2`])).toBe("Fix review findings (#2)\n")
      expect(await git(root, ["show", `${LANE}:fix.txt`])).toBe("fixed\n")

      const file = JSON.parse(await readFile(join(root, ".specwright/logs/spec-1/decisions.json"), "utf8"))
      expect(file).toEqual([
        { id: 1, raisedBy: 2, text: "Greet in English or Croatian?", where: "hello.txt", source: "spec vs ADR 1", run: RUN_ID }
      ])
      expect(await h.engine.decisions(1)).toEqual(file)
    })

    test("a review with only a decision finding skips the fix pass", async () => {
      const root = await project()
      const h = await host(root, { reviewer: async () => review(DECISION) })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished
      expect(events.flatMap((e) => (e.kind === "step.start" ? [e.step] : []))).toEqual(["implement", "review", "merge"])
    })

    const TICKET_3 = TICKET.replace("id: 2", "id: 3").replace("Read the DAG", "Draw the DAG").replace("`graph`", "`draw`")
    /** Writes and commits `<branch>.txt`, so each ticket's change is its own. */
    const writesOwnFile: FakeAgent = async ({ exec, prompt }) => {
      const branch = /issue-\d+/.exec(prompt)?.[0]
      await exec(`echo hi > ${branch}.txt && touch hello.txt && git add . && git commit -q -m 'Add ${branch}'`)
      return "<promise>COMPLETE</promise>"
    }
    const LATER = new Date("2026-12-13T08:00:00.000Z")

    /**
     * Run 1 merges #2, whose review raises a decision, and fails #3 (its implementer is BLOCKED).
     * Returns the project, ready for a second run that builds #3.
     */
    const firstRun = async () => {
      const root = await project({ "specs/0001-ticket-graph/tickets/0003-draw-the-dag.md": TICKET_3 })
      const h = await host(root, {
        implementer: async (turn) => (turn.prompt.includes("issue-3") ? "<promise>BLOCKED</promise>" : writesOwnFile(turn)),
        reviewer: async () => review(DECISION)
      })
      await h.engine.start(1, { credentials: CREDENTIALS })
      await h.finished
      // The lock goes just after `run.finish`; a second start before then is refused.
      await vi.waitFor(async () => expect(await exists(join(root, ".specwright/logs/spec-1/run.lock"))).toBe(false))
      return root
    }

    /** Run 2, a day later: #3's reviewer reports the decisions it was shown as already raised. */
    const secondRun = async (root: string) => {
      const prompts: string[] = []
      const h = await host(
        root,
        {
          implementer: writesOwnFile,
          reviewer: async ({ prompt }) => {
            prompts.push(prompt)
            return review()
          }
        },
        { at: LATER }
      )
      expect(await h.engine.start(1, { credentials: CREDENTIALS })).toMatchObject({ ok: true })
      const events = await h.finished
      expect(events.some((e) => e.kind === "worker.merged" && e.ticket === 3)).toBe(true)
      return { prompts, decisions: await h.engine.decisions(1) }
    }

    test("a second run keeps the first run's open decisions and shows them to its reviewers", async () => {
      const root = await firstRun()
      const { prompts, decisions } = await secondRun(root)
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toContain("Greet in English or Croatian?")
      expect(decisions).toEqual([
        { id: 1, raisedBy: 2, text: "Greet in English or Croatian?", where: "hello.txt", source: "spec vs ADR 1", run: RUN_ID }
      ])
    })

    test("closeDecision records who, the answer and when; a closed decision is no longer open", async () => {
      const root = await firstRun()
      const closer = await host(root, {}, { at: new Date("2026-12-12T12:00:00.000Z") })
      const closed = await closer.engine.closeDecision(1, 1, "English.")
      const record = { by: "Ada", answer: "English.", at: "2026-12-12T12:00:00.000Z" }
      expect(closed).toMatchObject({ id: 1, closed: record })
      expect(await closer.engine.decisions(1)).toEqual([{ ...closed }])
      await expect(closer.engine.closeDecision(1, 1, "Croatian.")).rejects.toMatchObject({ _tag: "Invalid" })
      await expect(closer.engine.closeDecision(1, 7, "Croatian.")).rejects.toMatchObject({ _tag: "NotFound" })

      const { prompts, decisions } = await secondRun(root)
      expect(prompts[0]).not.toContain("Greet in English or Croatian?")
      expect(decisions).toEqual([{ ...closed }])
    })

    test("a reviewer that never gives a readable <review> is resumed, then fails the ticket with a comment saying why", async () => {
      const root = await project()
      const turns: Array<string | undefined> = []
      const h = await host(root, {
        reviewer: async ({ resume }) => {
          turns.push(resume)
          return turns.length === 1 ? "Looks fine to me. <promise>COMPLETE</promise>" : "<review>{not json}</review>"
        }
      })
      await h.engine.start(1, { credentials: CREDENTIALS })
      const events = await h.finished

      // The first turn starts the session; both retries continue it.
      expect(turns).toHaveLength(3)
      expect(turns[0]).toBeUndefined()
      expect(turns[1]).toBeDefined()
      expect(turns[2]).toBe(turns[1])
      const failed = events.find((e) => e.kind === "worker.failed")
      expect(failed).toMatchObject({
        ticket: 2,
        reason: expect.stringMatching(/no readable review after 2 retries: the <review> block is not JSON/)
      })
      expect(events.map((e) => e.kind)).not.toContain("worker.merged")
      expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
      // The comment is on the ticket, on the lane; the ticket stays open there and its branch is kept.
      const onLane = await git(root, ["show", `${LANE}:specs/0001-ticket-graph/tickets/0002-read-the-dag.md`])
      expect(onLane).toContain("no readable review after 2 retries")
      expect(onLane).toContain("status: open")
      expect(await git(root, ["branch", "--list", "issue-2"])).toContain("issue-2")
    })
  })

  describe("start refuses, with a reason and no side effects", () => {
    const refuses = async (root: string, credentials: Credentials, reason: RegExp, images?: FakeImages) => {
      const before = await git(root, ["for-each-ref"])
      const h = await host(root, { implementer }, images ? { images } : {})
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

    test("the image not built", async () => {
      await refuses(await project(), CREDENTIALS, /image not built.*specwright-/, fakeImages())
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

  describe("the image", () => {
    test("buildImage builds the project's image, streaming its output, and start then goes", async () => {
      const root = await project({ ".specwright/Dockerfile": "FROM scratch\n" })
      const images = fakeImages()
      const h = await host(root, { implementer }, { images })
      const chunks: string[] = []
      const built = await h.engine.buildImage((c) => chunks.push(c))
      const tag = (await effectiveImage(root, {})).tag
      expect(built).toEqual({ ok: true, image: tag })
      expect(tag).toMatch(/:bb57c7da220a$/)
      expect(chunks.join("")).toContain(`building ${tag}`)

      expect(await h.engine.start(1, { credentials: CREDENTIALS })).toEqual({ ok: true, run: RUN_ID })
      await h.finished
      // Every sandbox of the run opens on that image.
      expect(h.sandbox.opened.map((o) => o.image)).toEqual([tag, tag])
    })
  })

  test("the container gets the Claude credential and the git identity, never the GitHub token", async () => {
    const root = await project()
    const handed: RunOptions[] = []
    // Sandcastle's run, recorded: the implementer gives no signal, so the ticket fails before any gate.
    const run: SandcastleRun = async (o) => {
      handed.push(o)
      return { iterations: [], stdout: "", commits: [], branch: "issue-2" }
    }
    const h = await host(root, { implementer }, { real: sandcastleSandbox({ runtime: "docker", run }) })
    await h.engine.start(1, { credentials: { claude: "sk-ant-oat01-claude", github: "ghp_github_secret" } })
    await h.finished

    expect(handed).toHaveLength(1)
    const o = handed[0] as RunOptions
    expect({ ...o.sandbox.env, ...o.agent.env }).toEqual({
      CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-claude",
      GIT_AUTHOR_NAME: "Ada",
      GIT_COMMITTER_NAME: "Ada",
      GIT_AUTHOR_EMAIL: "ada@example.com",
      GIT_COMMITTER_EMAIL: "ada@example.com"
    })
    expect(JSON.stringify(handed)).not.toContain("ghp_github_secret")
  })
})

/** A local ticket of spec #1, ready for an agent, touching `touches`. */
const ticket = (n: number, touches: string) => ({
  [`specs/0001-ticket-graph/tickets/${String(n).padStart(4, "0")}-t${n}.md`]: `---
id: ${n}
title: "T${n}"
parent: 1
status: open
labels: [ticket, ready-for-agent]
blocked_by: []
---

## What to build

File ${n}.

## Touches

- \`${touches}\`
`
})

/** Any gate passes: these tests are about rounds and failures, not gates. */
const GREEN = (more = "") => `source: local\nbase: main\npr: none\nbuild:\n  gates:\n    merge: ["true"]\n${more}`

/** The ticket number the implementer's prompt is about, from its branch `issue-<n>`. */
const numberIn = (prompt: string) => Number(/issue-(\d+)/.exec(prompt)?.[1])

/** Each implementer commits `file-<n>.txt` for its own ticket. */
const perTicket: FakeAgent = async ({ prompt, exec }) => {
  const n = numberIn(prompt)
  await exec(`echo ${n} > file-${n}.txt && git add file-${n}.txt && git commit -q -m 'Add file ${n} (#${n})'`)
  return "<promise>COMPLETE</promise>"
}

/** A second run's start, a minute after the first's. */
const LATER = new Date("2026-12-12T10:31:00Z")

const rounds = (events: RunEvent[]) => events.flatMap((e) => (e.kind === "round.start" ? [e.tickets] : []))
/** The ticket's file as the lane has it, `## Log` included. */
const onLane = (root: string, path: string) => git(root, ["show", `${LANE}:${path}`])

describe("rounds", () => {
  test("disjoint Touches share a round, a shared key waits for the next; then nothing is ready", async () => {
    // #2 and #4 both touch `graph`; #3 touches `ui`.
    const root = await project({ ...ticket(3, "ui"), ...ticket(4, "graph") }, GREEN())
    // #2 and #3 each wait (up to 2 s) for the other to be running too: side by side, they see two.
    let inFlight = 0
    let most = 0
    let arrived = () => {}
    const implementer: FakeAgent = async (turn) => {
      most = Math.max(most, ++inFlight)
      if (inFlight < 2 && numberIn(turn.prompt) !== 4) {
        await new Promise<void>((r) => {
          arrived = r
          setTimeout(r, 2000)
        })
      } else arrived()
      inFlight--
      return perTicket(turn)
    }
    const h = await host(root, { implementer })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    expect(rounds(events)).toEqual([[2, 3], [4]])
    expect(most).toBe(2)
    expect(
      events
        .filter((e) => e.kind === "worker.merged")
        .map((e) => (e as { ticket: number }).ticket)
        .sort()
    ).toEqual([2, 3, 4])
    expect(await git(root, ["ls-tree", "--name-only", LANE])).toMatch(/file-2\.txt[\s\S]*file-3\.txt[\s\S]*file-4\.txt/)
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
  })

  test("the round cap ends the run as round-cap while a ticket is still ready", async () => {
    const root = await project(ticket(4, "graph"), GREEN("  max_rounds: 1\n"))
    const h = await host(root, { implementer: perTicket })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished
    expect(rounds(events)).toEqual([[2]])
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "round-cap" })
  })

  test("the round cap reached with nothing left reads as done", async () => {
    const root = await project({}, GREEN("  max_rounds: 1\n"))
    const h = await host(root, { implementer: perTicket })
    await h.engine.start(1, { credentials: CREDENTIALS })
    expect((await h.finished).at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
  })
})

describe("failures and resume", () => {
  const TICKET_FILE = "specs/0001-ticket-graph/tickets/0002-read-the-dag.md"
  /** Commits a start on `wip.txt`, then gives up with a reason. */
  const blocked: FakeAgent = async ({ exec }) => {
    await exec("echo wip > wip.txt && git add wip.txt && git commit -q -m 'Start (#2)'")
    return "Halfway. <promise>BLOCKED</promise> The ADR and the spec disagree on the lane name."
  }

  test("BLOCKED fails the ticket with the implementer's reason; the branch survives and the next run continues from it", async () => {
    const root = await project({}, GREEN())
    const first = await host(root, { implementer: blocked })
    await first.engine.start(1, { credentials: CREDENTIALS })
    const events = await first.finished

    expect(events.find((e) => e.kind === "worker.failed")).toMatchObject({
      ticket: 2,
      reason: expect.stringContaining("The ADR and the spec disagree on the lane name.")
    })
    // Not dispatched again in the same run: one round, then nothing is ready.
    expect(rounds(events)).toEqual([[2]])
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
    // The comment is on the lane's copy of the ticket, which stays open and ready-for-agent.
    const lane = await onLane(root, TICKET_FILE)
    expect(lane).toContain("The ADR and the spec disagree on the lane name.")
    expect(lane).toContain("status: open")
    expect(lane).toContain("ready-for-agent")
    expect(await git(root, ["log", "-1", "--format=%s", "issue-2"])).toBe("Start (#2)\n")

    // A second run, a minute later, resumes from issue-2: the implementer finds wip.txt there.
    let found = false
    const resumed: FakeAgent = async (turn) => {
      found = await exists(join(turn.worktree, "wip.txt"))
      return implementer(turn)
    }
    const second = await host(root, { implementer: resumed }, { at: LATER })
    await second.engine.start(1, { credentials: CREDENTIALS })
    const again = await second.finished
    expect(found).toBe(true)
    expect(again.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
    expect(await git(root, ["ls-tree", "--name-only", LANE])).toContain("wip.txt")
  })

  test("no commits fails the ticket with a comment saying so", async () => {
    const root = await project({}, GREEN())
    const h = await host(root, { implementer: async () => "<promise>COMPLETE</promise>" })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished
    expect(events.find((e) => e.kind === "worker.failed")).toMatchObject({ reason: expect.stringMatching(/no commits/) })
    expect(await onLane(root, TICKET_FILE)).toMatch(/no commits/)
  })

  test("startOver deletes issue-<n>, and the next run cuts it fresh from the lane tip", async () => {
    const root = await project({}, GREEN())
    const first = await host(root, { implementer: blocked })
    await first.engine.start(1, { credentials: CREDENTIALS })
    await first.finished
    const laneTip = (await git(root, ["rev-parse", LANE])).trim()

    await first.engine.startOver(2)
    expect(await git(root, ["branch", "--list", "issue-2"])).toBe("")

    let base = ""
    let wip = true
    const fresh: FakeAgent = async (turn) => {
      wip = await exists(join(turn.worktree, "wip.txt"))
      base = (await turn.exec("git rev-parse HEAD")).stdout.trim()
      return implementer(turn)
    }
    const second = await host(root, { implementer: fresh }, { at: LATER })
    await second.engine.start(1, { credentials: CREDENTIALS })
    await second.finished
    expect(wip).toBe(false)
    expect(base).toBe(laneTip)
  })

  test("retry puts a failed ticket back in the live run, continuing from its branch", async () => {
    const root = await project({}, GREEN())
    let turns = 0
    let resumed = false
    let h: Host | undefined
    const agent: FakeAgent = async (turn) => {
      turns++
      if (turns === 1) {
        const out = await blocked(turn)
        // Retried while the run is still live: once the failure lands, the next round takes #2 again.
        h?.engine.subscribe((e) => {
          if (e.kind === "worker.failed") void h?.engine.retry(2)
        })
        return out
      }
      resumed = await exists(join(turn.worktree, "wip.txt"))
      return implementer(turn)
    }
    h = await host(root, { implementer: agent })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished
    expect(rounds(events)).toEqual([[2], [2]])
    expect(resumed).toBe(true)
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
  })
})

describe("ownership on the GitHub tracker", () => {
  let fake: FakeGitHub
  beforeEach(async () => {
    fake = await fakeGitHub("acme/widgets")
    fake.login = "ada"
  })
  afterEach(() => fake.close())

  const body = (touches: string) => `## What to build\n\nA file.\n\n## Touches\n\n- \`${touches}\`\n`
  const seed = (specOwner: string[] = []) => {
    fake.add({ number: 1, title: "Spec: Ticket graph", labels: ["spec"], assignees: specOwner, body: "## Problem\n\nNone.\n" })
    // #2 is Grace's; #3 is nobody's.
    fake.add({ number: 2, title: "Theirs", labels: ["ticket", "ready-for-agent"], assignees: ["grace"], parent: 1, body: body("a") })
    fake.add({ number: 3, title: "Unowned", labels: ["ticket", "ready-for-agent"], parent: 1, body: body("b") })
  }
  const githubHost = async (implementer: FakeAgent = perTicket) => {
    // The issues live on the fake server; the repo only holds the code and the lane.
    const root = await project({}, GREEN())
    const config = await loadProjectConfig(root)
    const tracker = githubTracker({ repo: "acme/widgets", token: "t0ken", base: "main", apiUrl: fake.url })
    const images = fakeImages([(await effectiveImage(root, config)).tag])
    const sandbox = fakeSandbox({ implementer, reviewer: approves })
    return hostOver(root, createEngine({ root, config, tracker, sandbox, images, clock: () => AT }), sandbox)
  }

  test("another's ticket is skipped and an unowned one is claimed and built", async () => {
    seed()
    const h = await githubHost()
    expect(await h.engine.start(1, { credentials: CREDENTIALS })).toMatchObject({ ok: true })
    const events = await h.finished

    expect(rounds(events)).toEqual([[3]])
    expect(fake.issue(3).assignees).toEqual(["ada"])
    expect(fake.issue(3).state).toBe("closed")
    expect(fake.issue(2).assignees).toEqual(["grace"])
    expect(fake.issue(2).state).toBe("open")
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
  })

  test("a stopped worker's ticket is released, open and still ready-for-agent", async () => {
    seed()
    let arrived = () => {}
    const reached = new Promise<void>((r) => {
      arrived = r
    })
    const h = await githubHost(async ({ signal }) => {
      arrived()
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await reached
    expect(fake.issue(3).assignees).toEqual(["ada"])
    await h.engine.stopWorker(RUN_ID, 3)
    const events = await h.finished
    expect(events.find((e) => e.kind === "worker.failed")).toMatchObject({ ticket: 3, reason: "stopped by user" })
    expect(fake.issue(3).assignees).toEqual([])
    expect(fake.issue(3).state).toBe("open")
    expect(fake.issue(3).labels).toContain("ready-for-agent")
  })

  test("a spec owned by someone else refuses the run", async () => {
    seed(["grace"])
    const h = await githubHost()
    const started = await h.engine.start(1, { credentials: CREDENTIALS })
    expect(started).toEqual({ ok: false, reason: expect.stringMatching(/owned by grace/) })
    expect(h.events).toEqual([])
    expect(fake.issue(3).assignees).toEqual([])
  })
})

describe("stop, crash and instructions", () => {
  /** Resolves once `count` workers have reached their implementer. */
  const arrivals = (count: number) => {
    let left = count
    let all = () => {}
    const reached = new Promise<void>((r) => {
      all = r
    })
    return {
      reached,
      arrive: () => {
        if (--left === 0) all()
      }
    }
  }
  /** Leaves `half-<n>.txt` uncommitted, says it arrived, then works until it is killed. */
  const halfway =
    (arrive: () => void): FakeAgent =>
    async ({ prompt, exec, signal }) => {
      const n = numberIn(prompt)
      await exec(`echo half > half-${n}.txt`)
      arrive()
      await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
      return COMPLETE
    }
  const failures = (events: RunEvent[]) =>
    events.flatMap((e) => (e.kind === "worker.failed" ? [[e.ticket, e.reason] as const] : [])).sort(([a], [b]) => a - b)
  /** The files `ref`'s last commit added, and its subject. */
  const lastCommit = async (root: string, ref: string) => ({
    subject: (await git(root, ["log", "-1", "--format=%s", ref])).trim(),
    files: (await git(root, ["show", "--name-only", "--format=", ref])).trim().split("\n")
  })

  test("stopRun kills every worker, commits each one's work as WIP on its branch, and ends the run as stopped", async () => {
    const root = await project(ticket(3, "ui"), GREEN())
    const { reached, arrive } = arrivals(2)
    const h = await host(root, { implementer: halfway(arrive) })
    const started = await h.engine.start(1, { credentials: CREDENTIALS })
    await reached
    await h.engine.stopRun(started.ok ? started.run : "")
    const events = await h.finished

    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "stopped" })
    expect(failures(events)).toEqual([
      [2, "stopped by user"],
      [3, "stopped by user"]
    ])
    expect(await lastCommit(root, "issue-2")).toEqual({ subject: expect.stringMatching(/^WIP/), files: ["half-2.txt"] })
    expect(await lastCommit(root, "issue-3")).toEqual({ subject: expect.stringMatching(/^WIP/), files: ["half-3.txt"] })
    expect(await git(root, ["log", "-1", "--format=%b", "issue-2"])).toContain(`Specwright-Run: ${RUN_ID}`)
    expect(rounds(events)).toEqual([[2, 3]])
    expect(await exists(join(root, ".specwright/logs/spec-1/run.lock"))).toBe(false)
  })

  test("stopWorker fails one ticket while the other merges and the run goes on", async () => {
    const root = await project(ticket(3, "ui"), GREEN())
    const { reached, arrive } = arrivals(1)
    const stopping = halfway(arrive)
    const h = await host(root, { implementer: (turn) => (numberIn(turn.prompt) === 3 ? stopping(turn) : perTicket(turn)) })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await reached
    await h.engine.stopWorker(RUN_ID, 3)
    const events = await h.finished

    expect(failures(events)).toEqual([[3, "stopped by user"]])
    expect(events.filter((e) => e.kind === "worker.merged").map((e) => (e as { ticket: number }).ticket)).toEqual([2])
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
    expect(await lastCommit(root, "issue-3")).toEqual({ subject: expect.stringMatching(/^WIP/), files: ["half-3.txt"] })
    expect(await onLane(root, "specs/0001-ticket-graph/tickets/0003-t3.md")).toContain("stopped by user")
  })

  test("a start takes over a dead run's lock, closes its log and resumes its ticket from the branch, WIP included", async () => {
    const root = await project({}, GREEN())
    // The dead run: a lock whose process has exited, a log without run.finish, a worktree with uncommitted work.
    const dead = spawn("true")
    await new Promise((r) => dead.on("exit", r))
    const old = "2026-12-12T09-00-00Z"
    const oldLog = join(root, ".specwright/logs/spec-1", old, "events.jsonl")
    await mkdir(dirname(oldLog), { recursive: true })
    await writeFile(
      join(root, ".specwright/logs/spec-1/run.lock"),
      JSON.stringify({ runId: old, pid: dead.pid, startedAt: "2026-12-12T09:00:00.000Z" })
    )
    await writeFile(oldLog, `{"kind":"run.start","run":"${old}","lane":"${LANE}","at":"2026-12-12T09:00:00.000Z","spec":1}\n`)
    await git(root, ["branch", LANE, "main"])
    await git(root, ["worktree", "add", "-q", "-b", "issue-2", join(root, ".specwright/worktrees/issue-2"), LANE])
    await writeFile(join(root, ".specwright/worktrees/issue-2/wip.txt"), "wip\n")

    let resumed = false
    const h = await host(root, {
      implementer: async (turn) => {
        resumed = await exists(join(turn.worktree, "wip.txt"))
        return implementer(turn)
      }
    })
    expect(await h.engine.start(1, { credentials: CREDENTIALS })).toEqual({ ok: true, run: RUN_ID })
    const events = await h.finished

    const closed = (await readFile(oldLog, "utf8")).trim().split("\n").map(decodeEventLine)
    expect(closed.at(-1)).toEqual({
      ok: true,
      // The dead run's log, written before #51, had no seq; its closing event starts the numbering.
      event: { kind: "run.finish", run: old, lane: LANE, at: AT.toISOString(), reason: "error", message: "process died", seq: 1 }
    })
    expect(events.find((e) => e.kind === "lock.takeover")).toMatchObject({ previous: old, pid: dead.pid })
    expect(resumed).toBe(true)
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
    expect(await git(root, ["ls-tree", "--name-only", LANE])).toMatch(/hello\.txt[\s\S]*wip\.txt/)
    expect(await git(root, ["log", "--format=%s", LANE])).toMatch(/^WIP/m)
  })

  test("a stop that lands while the plan is read dispatches nothing and ends the run as stopped", async () => {
    const root = await project({}, GREEN())
    const config = await loadProjectConfig(root)
    const inner = localTracker({ root, specsDir: "specs", base: config.base })
    let engine: Engine | undefined
    const tracker: typeof inner = {
      ...inner,
      tickets: async (spec) => {
        const read = await inner.tickets(spec)
        await engine?.stopRun(RUN_ID)
        return read
      }
    }
    const sandbox = fakeSandbox({ implementer, reviewer: approves })
    engine = createEngine({
      root,
      config,
      tracker,
      sandbox,
      images: fakeImages([(await effectiveImage(root, config)).tag]),
      clock: () => AT
    })
    const h = hostOver(root, engine, sandbox)
    await engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "stopped" })
    expect(events.some((e) => e.kind === "round.start" || e.kind === "worker.start")).toBe(false)
  })

  test("a rate limit that holds the tracker past the cut-off ends the run as rate-limited, with when it lifts (#55)", async () => {
    const root = await project({}, GREEN())
    const config = await loadProjectConfig(root)
    const inner = localTracker({ root, specsDir: "specs", base: config.base })
    const until = "2026-12-12T11:00:00.000Z"
    const tracker: typeof inner = {
      ...inner,
      tickets: async () => {
        throw new RateLimited(`GitHub's rate limit holds requests until ${until}, more than 15 minutes away.`, until)
      }
    }
    const sandbox = fakeSandbox({ implementer, reviewer: approves })
    const engine = createEngine({
      root,
      config,
      tracker,
      sandbox,
      images: fakeImages([(await effectiveImage(root, config)).tag]),
      clock: () => AT
    })
    const h = hostOver(root, engine, sandbox)
    await engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    expect(events.at(-1)).toMatchObject({
      kind: "run.finish",
      reason: "rate-limited",
      until,
      message: expect.stringContaining("rate limit")
    })
  })

  test("a start reverts an ungated merge a dead run left on the lane", async () => {
    const root = await project({}, GREEN())
    const dead = spawn("true")
    await new Promise((r) => dead.on("exit", r))
    const old = "2026-12-12T09-00-00Z"
    const oldLog = join(root, ".specwright/logs/spec-1", old, "events.jsonl")
    await mkdir(dirname(oldLog), { recursive: true })
    await writeFile(
      join(root, ".specwright/logs/spec-1/run.lock"),
      JSON.stringify({ runId: old, pid: dead.pid, startedAt: "2026-12-12T09:00:00.000Z" })
    )
    await writeFile(oldLog, `{"kind":"run.start","run":"${old}","lane":"${LANE}","at":"2026-12-12T09:00:00.000Z","spec":1}\n`)
    await git(root, ["branch", LANE, "main"])
    // The dead run's lane worktree is left in place, holding its ungated merge of issue-9.
    const laneTree = join(root, ".specwright/worktrees", LANE)
    await git(root, ["worktree", "add", "-q", "--detach", laneTree, LANE])
    await git(laneTree, ["checkout", "-q", "-b", "issue-9"])
    await writeFile(join(laneTree, "ungated.txt"), "x\n")
    await git(laneTree, ["add", "-A"])
    await git(laneTree, ["commit", "-q", "-m", "Add ungated"])
    await git(laneTree, ["checkout", "-q", LANE])
    await git(laneTree, ["merge", "--no-ff", "-m", `Merge issue-9 into ${LANE}`, "-m", `Specwright-Run: ${old}`, "issue-9"])

    const h = await host(root, { implementer })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(await git(root, ["ls-tree", "--name-only", LANE])).not.toContain("ungated.txt")
    expect(await git(root, ["log", "--format=%s", LANE])).toMatch(/Revert ungated merge left by run/)
  })

  test("an instruction reaches the implementer by resuming its session; one sent after the merge is dropped with an event", async () => {
    const root = await project({}, GREEN())
    let h: Host | undefined
    const agent: FakeAgent = async (turn) => {
      if (turn.resume === undefined) {
        await h?.engine.instruct(RUN_ID, 2, "Also write lane.txt.")
        return implementer(turn)
      }
      expect(turn.prompt).toContain("Also write lane.txt.")
      await turn.exec("echo lane > lane.txt && git add lane.txt && git commit -q -m 'Add lane (#2)'")
      return COMPLETE
    }
    h = await host(root, { implementer: agent })
    h.engine.subscribe((e) => {
      if (e.kind === "worker.merged") void h?.engine.instruct(RUN_ID, 2, "Too late.")
    })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    expect(h.sandbox.calls.filter((c) => c.role === "implementer").map((c) => c.resume)).toEqual([undefined, "fake-session-1"])
    expect(await git(root, ["ls-tree", "--name-only", LANE])).toMatch(/hello\.txt[\s\S]*lane\.txt/)
    expect(events.find((e) => e.kind === "instruction.dropped")).toMatchObject({ ticket: 2, text: "Too late." })
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
    // Delivered at the step boundary after the first implement step, before the resumed one starts.
    const delivered = events.findIndex((e) => e.kind === "instruction.delivered")
    expect(events[delivered]).toMatchObject({ ticket: 2, text: "Also write lane.txt.", step: "implement" })
    const implementSteps = events.flatMap((e, i) => (e.kind === "step.start" && e.step === "implement" ? [i] : []))
    expect(implementSteps).toHaveLength(2)
    expect(implementSteps[0]).toBeLessThan(delivered)
    expect(delivered).toBeLessThan(implementSteps[1] as number)
    expect(events.filter((e) => e.kind === "instruction.dropped")).toHaveLength(1)
  })

  test("an instruction queued during a red merge gate reaches the fix pass and is delivered at the merge step", async () => {
    const root = await project()
    let h: Host | undefined
    const redImplementer: FakeAgent = async ({ exec }) => {
      await h?.engine.instruct(RUN_ID, 2, "Keep red.txt out.")
      await exec("echo red > red.txt && git add red.txt && git commit -q -m 'Add red (#2)'")
      return COMPLETE
    }
    const fixer: FakeAgent = async ({ exec, prompt }) => {
      expect(prompt).toContain("Keep red.txt out.")
      await exec("git rm -q red.txt")
      return COMPLETE
    }
    // The implementer has no session to resume here, so the instruction waits for the merge gate's fix pass.
    const noResume: Sandbox = {
      async open(o) {
        const s = await (h as Host).sandbox.open(o)
        return { ...s, agent: async (req) => ({ ...(await s.agent(req)), session: undefined }) }
      }
    }
    h = await host(root, { implementer: redImplementer, fixer }, { real: noResume })
    await h.engine.start(1, { credentials: CREDENTIALS })
    const events = await h.finished

    expect(events.find((e) => e.kind === "instruction.delivered")).toMatchObject({ ticket: 2, text: "Keep red.txt out.", step: "merge" })
    expect(events.some((e) => e.kind === "instruction.dropped")).toBe(false)
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "done" })
  })
})

describe("taking a ticket over (#64)", () => {
  const HARD = { severity: "hard", where: "hello.txt", finding: "No fix.txt.", source: "ticket: A hello file." }
  const TREE = (root: string) => join(root, ".specwright/worktrees/takeover-2")

  /** #2's implementer commits hello.txt, its review asks for fix.txt, and its fixer leaves half of it, then is taken over. */
  async function takenOver() {
    const root = await project({}, GREEN())
    let arrived = () => {}
    const fixing = new Promise<void>((r) => {
      arrived = r
    })
    const h = await host(root, {
      // The real agent's answer streams as text blocks; the fake's must say it.
      reviewer: async ({ say }) => {
        const answer = `<review>\n${JSON.stringify({ findings: [HARD] })}\n</review>\n${COMPLETE}`
        say(answer)
        return answer
      },
      fixer: async ({ exec, say, signal }) => {
        say("adding fix.txt\n")
        await exec("echo half > fix.txt")
        arrived()
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
        return COMPLETE
      }
    })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await fixing
    const taken = await h.engine.takeOver(1, RUN_ID, 2)
    const events = await h.finished
    return { root, h, taken, events }
  }

  test("stops the worker, fails the ticket as taken over, and opens its branch in a take-over worktree with its context", async () => {
    const { root, h, taken, events } = await takenOver()

    expect(events.flatMap((e) => (e.kind === "worker.failed" ? [[e.ticket, e.reason]] : []))).toEqual([[2, "taken over"]])
    expect(events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
    expect(taken).toMatchObject({ ticket: 2, branch: "issue-2", worktree: TREE(root) })
    expect((await git(TREE(root), ["branch", "--show-current"])).trim()).toBe("issue-2")
    // The fixer's half-done work came along as the WIP commit on issue-2.
    expect(await readFile(join(TREE(root), "fix.txt"), "utf8")).toBe("half\n")
    expect(await git(root, ["log", "-1", "--format=%s", "issue-2"])).toMatch(/^WIP: taken over/)
    // The ticket, the spec, the branch's diff against the lane, the worker's last blocks and the review's finding.
    expect(taken.context).toContain("A hello file.")
    expect(taken.context).toContain("Nothing reads the graph.")
    expect(taken.context).toMatch(/\+hello/)
    expect(taken.context).toContain("adding fix.txt")
    expect(taken.context).toContain("No fix.txt.")

    const plan = await h.engine.plan(1)
    expect(plan.goes).toEqual([])
    expect(plan.waiting?.map((w) => [w.ticket.number, w.reasons])).toEqual([
      [2, [{ kind: "taken-over", sentence: "taken over in a session" }]]
    ])
  })

  test("refuses a ticket with no live worker and opens nothing", async () => {
    const { root, h } = await takenOver()
    await h.engine.discardTakeOver(2)
    await expect(h.engine.takeOver(1, RUN_ID, 2)).rejects.toMatchObject({ _tag: "Invalid" })
    expect(await exists(TREE(root))).toBe(false)
  })

  test("Hand back commits the take-over's changes on the branch with the confirmed message and removes the worktree", async () => {
    const { root, h } = await takenOver()
    await writeFile(join(TREE(root), "fix.txt"), "fixed by hand\n")

    await h.engine.handBack(2, "Finish fix.txt by hand (#2)")

    expect(await git(root, ["log", "-1", "--format=%s", "issue-2"])).toBe("Finish fix.txt by hand (#2)\n")
    expect(await git(root, ["show", "issue-2:fix.txt"])).toBe("fixed by hand\n")
    expect(await exists(TREE(root))).toBe(false)
    expect((await h.engine.plan(1)).goes.map((g) => g.ticket.number)).toEqual([2])
  })

  test("Discard take-over removes the worktree and leaves the branch as it was", async () => {
    const { root, h } = await takenOver()
    const before = await git(root, ["rev-parse", "issue-2"])
    await writeFile(join(TREE(root), "fix.txt"), "thrown away\n")

    await h.engine.discardTakeOver(2)

    expect(await git(root, ["rev-parse", "issue-2"])).toBe(before)
    expect(await exists(TREE(root))).toBe(false)
    expect((await h.engine.plan(1)).waiting).toEqual([])
  })
})

describe("worker output, seq and the run's history (#51)", () => {
  /** An implementer that speaks, calls a tool and reads its result before committing. */
  const talker: FakeAgent = async (turn) => {
    turn.say("Reading the ticket.")
    turn.tool("Bash", "echo hello > hello.txt")
    turn.result("(no output)")
    return implementer(turn)
  }

  test("the agent's stream comes out as typed blocks in <ticket>-<role>.jsonl and on the subscription", async () => {
    const root = await project({}, GREEN())
    const h = await host(root, { implementer: talker })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    const at = AT.toISOString()
    const said = h.output.filter((o) => o.role === "implementer")
    expect(said.map(({ seq: _, ...o }) => o)).toEqual([
      { kind: "text", run: RUN_ID, at, ticket: 2, role: "implementer", step: "implement", text: "Reading the ticket." },
      {
        kind: "tool-call",
        run: RUN_ID,
        at,
        ticket: 2,
        role: "implementer",
        step: "implement",
        name: "Bash",
        input: "echo hello > hello.txt"
      },
      { kind: "tool-result", run: RUN_ID, at, ticket: 2, role: "implementer", step: "implement", output: "(no output)" },
      { kind: "text", run: RUN_ID, at, ticket: 2, role: "implementer", step: "implement", text: "writing hello.txt\n" }
    ])
    const file = (name: string) =>
      readFile(join(runDir(root), name), "utf8").then((t) =>
        t
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as WorkerOutput)
      )
    expect(await file("2-implementer.jsonl")).toEqual(said)
    // The preflight and lane-end gates' output has no ticket and no step; the merge gate's is the ticket's, in its merge step.
    const laneGate = await file("lane-gate.jsonl")
    expect(laneGate.length).toBeGreaterThan(0)
    expect(laneGate.every((b) => b.kind === "gate-output" && b.ticket === undefined && b.step === undefined)).toBe(true)
    const ticketGate = await file("2-gate.jsonl")
    expect(ticketGate.every((b) => b.kind === "gate-output" && b.ticket === 2 && b.step === "merge")).toBe(true)
    expect(ticketGate.map((b) => (b.kind === "gate-output" ? b.chunk : "")).join("")).toContain("$ true")
    expect(await exists(join(runDir(root), "2-implementer.log"))).toBe(false)
    expect(await readFile(join(runDir(root), "events.jsonl"), "utf8")).not.toContain("Reading the ticket.")
  })

  test("events and blocks share one seq, increasing from 1 with no gap", async () => {
    const root = await project({}, GREEN())
    const h = await host(root, { implementer: talker })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    const seqs = [...h.events.map((e) => e.seq), ...h.output.map((o) => o.seq)].sort((a, b) => (a ?? 0) - (b ?? 0))
    expect(seqs).toEqual(seqs.map((_, i) => i + 1))
    expect(h.events[0]).toMatchObject({ kind: "run.start", seq: 1 })
    const eventSeqs = h.events.map((e) => e.seq ?? 0)
    expect(eventSeqs).toEqual([...eventSeqs].sort((a, b) => a - b))
  })

  test("a subscriber that joins midway, merged with history(run) by seq, sees every event and block exactly once", async () => {
    const root = await project({}, GREEN())
    let release = () => {}
    const paused = new Promise<void>((r) => {
      release = r
    })
    let reached = () => {}
    const midway = new Promise<void>((r) => {
      reached = r
    })
    const waits: FakeAgent = async (turn) => {
      turn.say("Before the pause.")
      reached()
      await paused
      turn.say("After the pause.")
      return implementer(turn)
    }
    const h = await host(root, { implementer: waits })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await midway

    // The screen subscribes first, then reads the history, then follows the live streams.
    const live: (RunEvent | WorkerOutput)[] = []
    h.engine.subscribe((e) => live.push(e))
    h.engine.subscribeOutput((o) => live.push(o))
    const past = await h.engine.history(1, RUN_ID)
    expect(past.events[0]).toMatchObject({ kind: "run.start" })
    expect(past.blocks).toContainEqual(expect.objectContaining({ kind: "text", text: "Before the pause." }))
    release()
    await h.finished

    const seen = new Map<number, unknown>()
    for (const item of [...past.events, ...past.blocks]) seen.set(item.seq as number, item)
    for (const item of live) if (!seen.has(item.seq as number)) seen.set(item.seq as number, item)
    const everything = [...h.events, ...h.output]
    expect([...seen.keys()].sort((a, b) => a - b)).toEqual(everything.map((x) => x.seq).sort((a, b) => (a ?? 0) - (b ?? 0)))
    for (const item of everything) expect(seen.get(item.seq as number)).toEqual(item)
    // And the history after the end is the whole run.
    const after = await h.engine.history(1, RUN_ID)
    expect(after.events).toEqual(h.events)
    expect([...after.blocks].sort((a, b) => a.seq - b.seq)).toEqual([...h.output].sort((a, b) => a.seq - b.seq))
  })

  test("history of an unknown run is NotFound", async () => {
    const root = await project()
    const h = await host(root)
    await expect(h.engine.history(1, "2020-01-01T00-00-00Z")).rejects.toMatchObject({ _tag: "NotFound" })
  })

  test("a run id is only found on its own lane: another spec's lane with no such run is NotFound", async () => {
    const root = await project({}, GREEN())
    const h = await host(root)
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished
    await expect(h.engine.history(2, RUN_ID)).rejects.toMatchObject({ _tag: "NotFound" })
    await expect(h.engine.exportRun(2, RUN_ID, join(root, "x.log"))).rejects.toMatchObject({ _tag: "NotFound" })
  })

  test("exportRun writes every event and block of the run as one text file, in seq order", async () => {
    const root = await project({}, GREEN())
    const h = await host(root, { implementer: talker })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished
    const out = join(await mkdtemp(join(tmpdir(), "specwright-export-")), "run.log")
    await h.engine.exportRun(1, RUN_ID, out)

    const text = await readFile(out, "utf8")
    const all = [...h.events, ...h.output].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    const lines = text.trimEnd().split("\n")
    // One entry per item, each starting with its seq, in seq order.
    const numbered = lines.filter((l) => /^#\d+ /.test(l)).map((l) => Number(l.slice(1, l.indexOf(" "))))
    expect(numbered).toEqual(all.map((x) => x.seq))
    expect(text).toContain("run.start")
    expect(text).toContain("Reading the ticket.")
    expect(text).toContain("Bash")
    expect(text).toContain("(no output)")
    expect(text).toContain("$ true")
    expect(text).toContain("run.finish")
  })
})

describe("the lane's runs (#51)", () => {
  const ev = (run: string, at: string, body: Record<string, unknown>) => JSON.stringify({ run, lane: LANE, at, ...body })

  test("listed from the log folders, newest first: start, end, finish reason, merged and failed tickets; a dead run closed", async () => {
    const root = await project()
    const logs = join(root, ".specwright/logs/spec-1")
    const done = "2026-12-10T08-00-00Z"
    const died = "2026-12-11T09-00-00Z"
    await mkdir(join(logs, done), { recursive: true })
    await mkdir(join(logs, died), { recursive: true })
    await writeFile(
      join(logs, done, "events.jsonl"),
      `${[
        ev(done, "2026-12-10T08:00:00.000Z", { kind: "run.start", spec: 1 }),
        ev(done, "2026-12-10T08:01:00.000Z", { kind: "worker.failed", ticket: 3, reason: "blocked" }),
        ev(done, "2026-12-10T08:02:00.000Z", { kind: "worker.merged", ticket: 2, commit: "abc1234" }),
        ev(done, "2026-12-10T08:03:00.000Z", { kind: "worker.failed", ticket: 4, reason: "red" }),
        ev(done, "2026-12-10T08:04:00.000Z", { kind: "worker.merged", ticket: 4, commit: "def5678" }),
        ev(done, "2026-12-10T08:05:00.000Z", { kind: "run.finish", reason: "nothing-ready" })
      ].join("\n")}\n`
    )
    await writeFile(
      join(logs, died, "events.jsonl"),
      `${[
        ev(died, "2026-12-11T09:00:00.000Z", { kind: "run.start", spec: 1 }),
        ev(died, "2026-12-11T09:01:00.000Z", { kind: "worker.failed", ticket: 5, reason: "stopped by user" })
      ].join("\n")}\n`
    )
    // A folder without events (not a run) is skipped.
    await mkdir(join(logs, "stray"), { recursive: true })
    // The run `died` has a lock whose process exited: the next start takes it over and closes its log.
    const dead = spawn("true")
    await new Promise((r) => dead.on("exit", r))
    await writeFile(join(logs, "run.lock"), JSON.stringify({ runId: died, pid: dead.pid, startedAt: "2026-12-11T09:00:00.000Z" }))
    await git(root, ["branch", LANE, "main"])

    const h = await host(root, { implementer })
    expect(await h.engine.start(1, { credentials: CREDENTIALS })).toEqual({ ok: true, run: RUN_ID })
    await h.finished
    const listed = await h.engine.runs(1)
    expect(listed.map((r) => r.run)).toEqual([RUN_ID, died, done])
    expect(listed.slice(1)).toEqual([
      {
        run: died,
        start: "2026-12-11T09:00:00.000Z",
        end: AT.toISOString(),
        reason: "error",
        message: "process died",
        merged: [],
        failed: [5]
      },
      {
        run: done,
        start: "2026-12-10T08:00:00.000Z",
        end: "2026-12-10T08:05:00.000Z",
        reason: "nothing-ready",
        merged: [2, 4],
        failed: [3]
      }
    ])
  })

  test("a live run has no end yet; a lane that never ran has no runs", async () => {
    const root = await project()
    let release = () => {}
    const paused = new Promise<void>((r) => {
      release = r
    })
    const h = await host(root, {
      implementer: async (turn) => {
        await paused
        return implementer(turn)
      }
    })
    expect(await h.engine.runs(1)).toEqual([])
    await h.engine.start(1, { credentials: CREDENTIALS })
    expect(await h.engine.runs(1)).toEqual([{ run: RUN_ID, start: AT.toISOString(), merged: [], failed: [] }])
    release()
    await h.finished
    expect(await h.engine.runs(1)).toMatchObject([{ run: RUN_ID, end: AT.toISOString(), reason: "done", merged: [2], failed: [] }])
  })
})

describe("publishing the lane", () => {
  let fake: FakeGitHub
  beforeEach(async () => {
    fake = await fakeGitHub("acme/widgets")
    fake.login = "ada"
  })
  afterEach(() => fake.close())

  const TOKEN = "ghp_publish_secret"
  const WITH_GITHUB: Credentials = { ...CREDENTIALS, github: TOKEN }
  const PUBLISH = (pr: "github" | "none") =>
    `source: github\nbase: main\npr: ${pr}\ngithub:\n  repo: acme/widgets\nbuild:\n  gates:\n    merge: ["true"]\n`
  const body = (touches: string) => `## What to build\n\nA file.\n\n## Touches\n\n- \`${touches}\`\n`
  /** Spec #1 with #3 (ready) and #4 (Grace's, so skipped until she lets it go). */
  const seed = () => {
    fake.add({ number: 1, title: "Spec: Ticket graph", labels: ["spec"], body: "## Problem\n\nNone.\n" })
    fake.add({ number: 3, title: "Unowned", labels: ["ticket", "ready-for-agent"], parent: 1, body: body("a") })
    fake.add({ number: 4, title: "Hers", labels: ["ticket", "ready-for-agent"], assignees: ["grace"], parent: 1, body: body("b") })
  }
  /** Commits its file with an Unverified note. */
  const noting: FakeAgent = async ({ prompt, exec }) => {
    const n = numberIn(prompt)
    await exec(
      `echo ${n} > file-${n}.txt && git add . && git commit -q -m 'Add file ${n} (#${n})' -m 'Unverified: GitHub keeps ETags per URL'`
    )
    return COMPLETE
  }
  /** A repo whose main is on a local bare remote, the issues on the fake server. */
  const publishing = async (pr: "github" | "none", at = AT) => {
    const root = await project({}, PUBLISH(pr))
    const remote = await mkdtemp(join(tmpdir(), "specwright-remote-"))
    await simpleGit(remote).init(["--bare", "-b", "main"])
    await git(root, ["push", "-q", remote, "main"])
    return { root, remote, start: (when = at) => startOn(root, remote, when) }
  }
  const startOn = async (root: string, remote: string, at: Date) => {
    const config = await loadProjectConfig(root)
    const tracker = githubTracker({ repo: "acme/widgets", token: TOKEN, base: "main", apiUrl: fake.url })
    const images = fakeImages([(await effectiveImage(root, config)).tag])
    const sandbox = fakeSandbox({ implementer: noting, reviewer: approves })
    const engine = createEngine({ root, config, tracker, sandbox, images, clock: () => at, remote, githubApi: fake.url })
    const h = hostOver(root, engine, sandbox)
    expect(await h.engine.start(1, { credentials: WITH_GITHUB })).toMatchObject({ ok: true })
    return { ...h, events: await h.finished }
  }
  const pullWrites = () => fake.requests.filter((r) => r.path.includes("/pulls") && r.method !== "GET").map((r) => r.method)

  test("start refuses pr: github without a GitHub account", async () => {
    seed()
    const { root } = await publishing("github")
    const h = await host(root)
    expect(await h.engine.start(1, { credentials: CREDENTIALS })).toEqual({ ok: false, reason: expect.stringMatching(/No GitHub account/) })
  })

  test("the issue closes only after the lane's push succeeds; a failed push ends the run as error and the next run pushes and closes it", async () => {
    seed()
    const { root, remote, start } = await publishing("github")
    // The remote's lane has a commit this lane lacks, so a plain push is refused.
    const theirs = (await git(root, ["commit-tree", "-p", "main", "-m", "Theirs", "main^{tree}"])).trim()
    await git(root, ["push", "-q", remote, `${theirs}:refs/heads/${LANE}`])

    const first = await start()
    expect(first.events.at(-1)).toMatchObject({
      kind: "run.finish",
      reason: "error",
      message: expect.stringMatching(/Pushing spec-1-ticket-graph failed/)
    })
    expect(fake.issue(3).state).toBe("open")
    expect(fake.issue(3).comments).toEqual([])
    expect(await git(root, ["log", "--format=%s", "-1", LANE])).toBe(`Merge issue-3 into ${LANE}\n`)
    expect(fake.pulls).toEqual([])

    await simpleGit(remote).raw(["update-ref", "-d", `refs/heads/${LANE}`])
    const second = await start(LATER)
    expect(second.events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
    // Not rebuilt: closed from the first run's gated merge, once that is on the remote.
    expect(second.sandbox.opened).toHaveLength(1)
    expect(await contains(remote, (await git(root, ["rev-parse", `${LANE}`])).trim(), LANE)).toBe(true)
    expect(await simpleGit(remote).raw(["log", "--format=%s", LANE])).toContain(`Merge issue-3 into ${LANE}`)
    expect(fake.issue(3).state).toBe("closed")
    expect(fake.issue(3).comments).toEqual([
      expect.stringMatching(/merged this ticket into `spec-1-ticket-graph` \([0-9a-f]{7}\) and pushed it/)
    ])
  })

  test("the token stays out of .git/config and every sandbox", async () => {
    seed()
    const { root, start } = await publishing("github")
    const h = await start()
    expect(h.events.at(-1)).toMatchObject({ kind: "run.finish", reason: "nothing-ready" })
    expect(fake.issue(3).state).toBe("closed")
    expect(await readFile(join(root, ".git", "config"), "utf8")).not.toContain(TOKEN)
    expect(h.sandbox.opened.length).toBeGreaterThan(0)
    expect(JSON.stringify(h.sandbox.opened)).not.toContain(TOKEN)
  })

  test("one draft PR, updated in place: a person's text above the loop's part is kept, Closes only once every ticket is closed", async () => {
    seed()
    const { start } = await publishing("github")
    const h0 = await start()
    expect(fake.pulls).toHaveLength(1)
    const pull = fake.pulls[0]
    expect(pull).toMatchObject({ head: LANE, base: "main", title: "Spec: Ticket graph", draft: true })
    expect(pull?.body).toContain("- #3 Unowned")
    expect(pull?.body).toContain("GitHub keeps ETags per URL")
    expect(pull?.body).not.toContain("Closes #1")
    // The run's end links the lane's PR, for the Build screen's banner (#55).
    expect(h0.events.at(-1)).toMatchObject({ kind: "run.finish", pr: `https://github.com/acme/widgets/pull/${pull?.number}` })

    if (pull) pull.body = `My summary.\n\n${pull.body}`
    fake.issue(4).assignees = []
    await start(LATER)

    expect(pullWrites()).toEqual(["POST", "PATCH", "PATCH", "PATCH"])
    expect(fake.pulls).toHaveLength(1)
    expect(pull?.body?.startsWith(`My summary.\n\n${LOOP_PART}`)).toBe(true)
    expect(pull?.body).toContain("- #3 Unowned\n- #4 Hers")
    expect(pull?.body?.trimEnd().endsWith("Closes #1")).toBe(true)
  })

  test("pr: none writes the same body to pr-body.md and makes no GitHub call for it", async () => {
    seed()
    fake.issue(4).assignees = []
    const { root, start } = await publishing("none")
    await start()
    const written = await readFile(join(runDir(root), "pr-body.md"), "utf8")
    const commits = (await git(root, ["log", "--no-merges", "--format=%h", `main..${LANE}`])).trim().split("\n")
    const [four, three] = commits
    expect(written).toBe(
      [
        LOOP_PART,
        "",
        "Part of #1 (Spec: Ticket graph).",
        "",
        "**Merged tickets**",
        "",
        "- #3 Unowned",
        "- #4 Hers",
        "",
        "**Unverified** (assumptions an agent could not check against a source; confirm before merging)",
        "",
        `- \`${four}\` Add file 4 (#4)\n  - GitHub keeps ETags per URL`,
        `- \`${three}\` Add file 3 (#3)\n  - GitHub keeps ETags per URL`,
        "",
        "Merge with a merge commit, so the ticket merges stay visible.",
        "",
        "Closes #1",
        ""
      ].join("\n")
    )
    expect(fake.requests.filter((r) => r.path.includes("/pulls"))).toEqual([])
    expect(fake.issue(3).comments).toEqual([])
  })
})

describe("the project's overview (#38)", () => {
  test("source, base and every spec with its ticket count", async () => {
    const { engine } = await host(await project())
    expect(await engine.overview()).toEqual({
      source: "local",
      base: "main",
      specs: [{ number: 1, title: "Ticket graph", open: true, tickets: 1, lane: LANE }]
    })
  })

  test("a spec whose lane already exists names that branch, even after its title changed (#47)", async () => {
    const root = await project({ "specs/0001-ticket-graph/spec.md": SPEC.replace('"Ticket graph"', '"Ticket DAG"') })
    await git(root, ["branch", LANE])
    const { engine } = await host(root)
    expect((await engine.overview()).specs.map((s) => s.lane)).toEqual([LANE])
  })

  test("a spec edited on disk reaches overview subscribers as the fresh list", async () => {
    const root = await project()
    const { engine } = await host(root)
    const updates: OverviewUpdate[] = []
    const off = engine.subscribeOverview((u) => updates.push(u))
    try {
      // Rewritten on each attempt, so an edit made before the watcher is up is not the only one.
      await vi.waitFor(
        async () => {
          await writeFile(join(root, "specs/0001-ticket-graph/spec.md"), SPEC.replace('"Ticket graph"', '"Ticket DAG"'))
          expect(updates.at(-1)).toEqual({
            ok: true,
            overview: {
              source: "local",
              base: "main",
              specs: [{ number: 1, title: "Ticket DAG", open: true, tickets: 1, lane: "spec-1-ticket-dag" }]
            }
          })
        },
        { timeout: 5000, interval: 200 }
      )
    } finally {
      off()
    }
  })

  test("a token GitHub refused reaches subscribers tagged Unauthorized, so the host marks the account", async () => {
    const root = await project()
    const config = await loadProjectConfig(root)
    const tracker = localTracker({ root, specsDir: "specs", base: "main" })
    const engine = createEngine({
      root,
      config,
      tracker: { ...tracker, subscribe: () => Promise.reject(new Unauthorized("GitHub refused the token (401).")) },
      sandbox: fakeSandbox({}),
      images: fakeImages([])
    })
    const updates: OverviewUpdate[] = []
    const off = engine.subscribeOverview((u) => updates.push(u))
    try {
      await vi.waitFor(() => expect(updates[0]).toEqual({ ok: false, reason: "GitHub refused the token (401).", tag: "Unauthorized" }))
    } finally {
      off()
    }
  })

  test("a source that can't be read reaches subscribers as its reason", async () => {
    const root = await project()
    const config = await loadProjectConfig(root)
    const engine = createEngine({
      root,
      config,
      tracker: localTracker({ root, specsDir: "nowhere", base: "main" }),
      sandbox: fakeSandbox({}),
      images: fakeImages([])
    })
    const updates: OverviewUpdate[] = []
    const off = engine.subscribeOverview((u) => updates.push(u))
    try {
      await vi.waitFor(() => expect(updates[0]).toMatchObject({ ok: false, reason: expect.stringContaining("nowhere") }))
    } finally {
      off()
    }
  })
})

describe("knowledge in build prompts (#76, ADR 0008)", () => {
  const UI_RULE = "# How we build UI\n\nUse the design tokens.\n"
  const ADR = "# Use SQLite\n\nWe store runs in SQLite.\n"
  /** A reviewer with a hard finding, so the fixer runs too. */
  const finds = async () =>
    `<review>\n${JSON.stringify({ findings: [{ severity: "hard", where: "hello.txt", finding: "No test.", source: "ticket" }] })}\n</review>\n${COMPLETE}`
  const fixes: FakeAgent = async () => COMPLETE

  /** A project with a UI rule and an ADR, `knowledge` appended to its project.yaml, and an empty home folder. */
  async function knowing(knowledge: string, files: Record<string, string> = {}) {
    const root = await project(
      { ".specwright/agent-rules/ui.md": UI_RULE, "docs/adr/0014-use-sqlite.md": ADR, ...files },
      knowledge === "" ? GATES : `${GATES}knowledge:\n${knowledge}`
    )
    const home = await mkdtemp(join(tmpdir(), "specwright-home-"))
    return { root, home }
  }
  const promptOf = (h: Host, role: string) => h.sandbox.calls.find((c) => c.role === role)?.prompt ?? ""

  test("an always rule for the implementer reaches the implementer's prompt and not the reviewer's or fixer's", async () => {
    const { root, home } = await knowing("  .specwright/agent-rules/ui.md: { include: always, roles: [implementer] }\n")
    const h = await host(root, { reviewer: finds, fixer: fixes }, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(promptOf(h, "implementer")).toContain("How we build UI")
    expect(promptOf(h, "implementer")).toContain(".specwright/agent-rules/ui.md")
    expect(promptOf(h, "implementer")).toContain("Use the design tokens.")
    expect(promptOf(h, "reviewer")).not.toContain("Use the design tokens.")
    expect(promptOf(h, "fixer")).not.toContain("Use the design tokens.")
    for (const role of ["implementer", "reviewer", "fixer"]) expect(promptOf(h, role)).not.toContain("{{KNOWLEDGE}}")
  })

  test("a mentioned ADR reaches a prompt only when the ticket or spec names it", async () => {
    const unnamed = await knowing("  docs/adr/0014-use-sqlite.md: { include: mentioned, roles: [implementer, reviewer] }\n")
    const h1 = await host(unnamed.root, {}, { home: unnamed.home })
    await h1.engine.start(1, { credentials: CREDENTIALS })
    await h1.finished
    expect(promptOf(h1, "implementer")).not.toContain("We store runs in SQLite.")

    const named = await knowing("  docs/adr/0014-use-sqlite.md: { include: mentioned, roles: [implementer, reviewer] }\n", {
      "specs/0001-ticket-graph/spec.md": SPEC.replace("Nothing reads the graph.", "Nothing reads the graph (see ADR-0014).")
    })
    const h2 = await host(named.root, {}, { home: named.home })
    await h2.engine.start(1, { credentials: CREDENTIALS })
    await h2.finished
    expect(promptOf(h2, "implementer")).toContain("We store runs in SQLite.")
    expect(promptOf(h2, "reviewer")).toContain("We store runs in SQLite.")
  })

  test("a mentioned ADR reaches a prompt when the ticket's body names it", async () => {
    const named = await knowing("  docs/adr/0014-use-sqlite.md: { include: mentioned, roles: [implementer, reviewer] }\n", {
      "specs/0001-ticket-graph/tickets/0002-read-the-dag.md": TICKET.replace("A hello file.", "A hello file, per ADR 0014.")
    })
    const h = await host(named.root, {}, { home: named.home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished
    expect(promptOf(h, "implementer")).toContain("We store runs in SQLite.")
    expect(promptOf(h, "reviewer")).toContain("We store runs in SQLite.")
  })

  test("a global item from local.yaml arrives", async () => {
    const { root, home } = await knowing("")
    await mkdir(join(home, ".specwright/knowledge"), { recursive: true })
    await writeFile(join(home, ".specwright/knowledge/billing.md"), "# Billing domain\n\nInvoices are immutable.\n")
    await writeFile(join(root, ".specwright/local.yaml"), "knowledge:\n  knowledge/billing.md: { include: always, roles: [reviewer] }\n")
    const h = await host(root, {}, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(promptOf(h, "reviewer")).toContain("Invoices are immutable.")
    expect(promptOf(h, "reviewer")).toContain("Billing domain")
    expect(promptOf(h, "implementer")).not.toContain("Invoices are immutable.")
  })

  test("an inclusion changed in the working tree but not committed applies to the next step", async () => {
    const { root, home } = await knowing("")
    /** While the implementer works, the developer sets the UI rule to Always for the reviewer in the Library. */
    const changes: FakeAgent = async (turn) => {
      const yaml = await readFile(join(root, ".specwright/project.yaml"), "utf8")
      await writeFile(
        join(root, ".specwright/project.yaml"),
        `${yaml}knowledge:\n  .specwright/agent-rules/ui.md: { include: always, roles: [reviewer] }\n`
      )
      return implementer(turn)
    }
    const h = await host(root, { implementer: changes }, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(promptOf(h, "implementer")).not.toContain("Use the design tokens.")
    expect(promptOf(h, "reviewer")).toContain("Use the design tokens.")
  })

  test("an item matched twice, Always and mentioned, appears once", async () => {
    const { root, home } = await knowing("  docs/adr/0014-use-sqlite.md: { include: always, roles: [implementer] }\n", {
      "specs/0001-ticket-graph/spec.md": SPEC.replace("Nothing reads the graph.", "Per ADR 0014, nothing reads the graph.")
    })
    const h = await host(root, {}, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(promptOf(h, "implementer").split("We store runs in SQLite.")).toHaveLength(2)
  })
})

describe("skills in build sandboxes (#78)", () => {
  test("a global skill included for the implementer is made available to the implementer's sandbox and not to the reviewer's", async () => {
    const root = await project({}, GATES)
    const home = await mkdtemp(join(tmpdir(), "specwright-home-"))
    await mkdir(join(home, ".claude/skills/tdd"), { recursive: true })
    await writeFile(join(home, ".claude/skills/tdd/SKILL.md"), "---\nname: tdd\n---\nTest first.\n")
    await writeFile(join(root, ".specwright/local.yaml"), "skills:\n  global:\n    tdd: { include: always, roles: [chat, implementer] }\n")
    const h = await host(root, {}, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    const skillsOf = (role: string) => h.sandbox.calls.filter((c) => c.role === role).map((c) => c.skills)
    expect(skillsOf("implementer")).toEqual([[{ host: join(home, ".claude/skills/tdd"), path: ".claude/skills/tdd" }]])
    expect(skillsOf("reviewer")).toEqual([[]])
  })

  test("a global skill left at its default reaches no build role", async () => {
    const root = await project({}, GATES)
    const home = await mkdtemp(join(tmpdir(), "specwright-home-"))
    await mkdir(join(home, ".claude/skills/tdd"), { recursive: true })
    await writeFile(join(home, ".claude/skills/tdd/SKILL.md"), "---\nname: tdd\n---\nTest first.\n")
    const h = await host(root, {}, { home })
    await h.engine.start(1, { credentials: CREDENTIALS })
    await h.finished

    expect(h.sandbox.calls.map((c) => c.skills)).toEqual(h.sandbox.calls.map(() => []))
  })
})
