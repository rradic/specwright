import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ticket } from "@specwright/core"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadProjectConfig } from "../config.js"
import type { Diagnostic } from "../tracker.js"
import { collectProblems, type ProblemTracker, readProjectFile } from "./problems.js"

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "specwright-problems-"))
  await put(".specwright/project.yaml", "source: local\nbase: main\npr: none\n")
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

const ticket = (number: number, spec: number, touches: readonly string[] | undefined, more: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  spec,
  open: true,
  labels: ["ticket"],
  blockedBy: [],
  owner: undefined,
  touches: touches === undefined ? undefined : new Set(touches),
  ...more
})

/** Spec #1 with three tickets (#3 done), spec #2 with one; a malformed file and an orphan as diagnostics. */
function fakeTracker(diagnostics: { specs?: Diagnostic[]; tickets?: Diagnostic[] } = {}): ProblemTracker {
  const tickets = [
    ticket(3, 1, ["engine:chat", "desktop:chat"], { open: false }),
    ticket(4, 1, ["engine:chat", "desktop:chat"]),
    ticket(5, 1, undefined),
    ticket(7, 2, ["desktop:chatt", "engine:chat"])
  ]
  return {
    specs: async () => ({
      value: [
        { number: 1, title: "Spec: Chat", open: true, tickets: 3 },
        { number: 2, title: "Spec: Terminal", open: true, tickets: 1 }
      ],
      diagnostics: diagnostics.specs ?? []
    }),
    tickets: async (spec) => ({ value: tickets.filter((t) => t.spec === spec), diagnostics: diagnostics.tickets ?? [] }),
    done: async (spec) => new Set(spec === 1 ? [3] : [])
  }
}

const events = (lines: readonly object[]) => `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`
const at = (s: number) => `2026-12-01T10:00:${String(s).padStart(2, "0")}.000Z`

describe("the Problems tab's list (#67)", () => {
  it("lists the tracker's diagnostics once each, with the file they're in as the target on the local source", async () => {
    const malformed: Diagnostic = {
      file: "specs/1-chat/4-sidebar.md",
      item: 4,
      level: "error",
      kind: "malformed",
      reason: "Skipped: no title."
    }
    const orphan: Diagnostic = { file: "specs/9-stray.md", item: undefined, level: "warning", kind: "orphan", reason: "No spec has it." }
    const problems = await collectProblems({
      root,
      config: await loadProjectConfig(root),
      tracker: fakeTracker({ specs: [orphan], tickets: [malformed] })
    })

    expect(problems.filter((p) => p.source === "tracker")).toEqual([
      {
        source: "tracker",
        level: "warning",
        kind: "orphan",
        target: { kind: "file", path: "specs/9-stray.md" }
      },
      {
        source: "tracker",
        level: "error",
        kind: "malformed",
        target: { kind: "file", path: "specs/1-chat/4-sidebar.md" }
      }
    ])
  })

  it("on GitHub, targets a diagnostic's issue", async () => {
    await put(".specwright/project.yaml", "source: github\ngithub:\n  repo: acme/shop\nbase: main\npr: github\n")
    const cycle: Diagnostic = { file: "acme/shop#7", item: 7, level: "error", kind: "cycle", reason: "#7 and #4 block each other." }
    const unknown: Diagnostic = { file: "acme/shop#12", item: undefined, level: "error", kind: "unreadable", reason: "Unreadable." }
    const problems = await collectProblems({
      root,
      config: await loadProjectConfig(root),
      tracker: fakeTracker({ tickets: [cycle, unknown] })
    })

    expect(problems.filter((p) => p.source === "tracker").map((p) => p.target)).toEqual([
      { kind: "item", number: 7 },
      { kind: "item", number: 12 }
    ])
  })

  it("lists the Touches warnings of every ticket not done, each targeting its ticket", async () => {
    const problems = await collectProblems({ root, config: await loadProjectConfig(root), tracker: fakeTracker() })

    expect(problems.filter((p) => p.source === "touches")).toEqual([
      {
        source: "touches",
        level: "warning",
        ticket: 5,
        warning: { kind: "runs-alone", key: undefined, suggestion: undefined },
        target: { kind: "item", number: 5 }
      },
      {
        source: "touches",
        level: "warning",
        ticket: 7,
        warning: { kind: "new-key", key: "desktop:chatt", suggestion: "desktop:chat" },
        target: { kind: "item", number: 7 }
      }
    ])
  })

  it("lists each placeholder the project's prompts or rules leave unfilled, targeting the file", async () => {
    await put(".specwright/prompts/implementer.md", "Build {{ISSUE}} on {{BRANCH}}.\n\n{{RULES}}\n\nMind {{STYLE_GUIDE}}.\n")
    await put(".specwright/prompts/reviewer.md", "Review {{ISSUE}}, see {{STYLE_GUIDE}}.\n")
    await put(".specwright/rules.md", "Follow {{GLOSSARY}} and {{HOUSE_RULES}}.\n")
    const problems = await collectProblems({ root, config: await loadProjectConfig(root), tracker: fakeTracker() })

    expect(problems.filter((p) => p.source === "placeholder")).toEqual([
      {
        source: "placeholder",
        level: "warning",
        name: "STYLE_GUIDE",
        target: { kind: "file", path: ".specwright/prompts/implementer.md" }
      },
      { source: "placeholder", level: "warning", name: "HOUSE_RULES", target: { kind: "file", path: ".specwright/rules.md" } },
      { source: "placeholder", level: "warning", name: "STYLE_GUIDE", target: { kind: "file", path: ".specwright/prompts/reviewer.md" } }
    ])
  })

  it("lists a lane's last gate when its latest run left it red, targeting the gate's output in that run", async () => {
    const lane1 = "spec-1-chat"
    // An older run whose lane-end gate was red, then a newer one whose merge gate failed on #4.
    await put(
      ".specwright/logs/spec-1/2026-11-30T09-00-00Z/events.jsonl",
      events([
        { kind: "run.start", run: "2026-11-30T09-00-00Z", lane: lane1, at: at(0), seq: 1, spec: 1 },
        { kind: "gate.result", run: "2026-11-30T09-00-00Z", lane: lane1, at: at(1), seq: 2, gate: "lane-end", passed: false }
      ])
    )
    const run = "2026-12-01T10-00-00Z"
    await put(
      `.specwright/logs/spec-1/${run}/events.jsonl`,
      events([
        { kind: "run.start", run, lane: lane1, at: at(0), seq: 1, spec: 1 },
        { kind: "gate.result", run, lane: lane1, at: at(1), seq: 2, gate: "preflight", passed: true },
        { kind: "gate.result", run, lane: lane1, at: at(5), seq: 5, gate: "merge", passed: false },
        { kind: "run.finish", run, lane: lane1, at: at(6), seq: 6, reason: "done" }
      ])
    )
    await put(
      `.specwright/logs/spec-1/${run}/4-gate.jsonl`,
      events([
        { kind: "gate-output", run, at: at(3), seq: 3, ticket: 4, role: "gate", step: "merge", chunk: "$ pnpm test\n" },
        { kind: "gate-output", run, at: at(4), seq: 4, ticket: 4, role: "gate", step: "merge", chunk: "1 failed\n" }
      ])
    )
    // Spec #2's latest run ended green: nothing to list.
    const green = "2026-12-01T11-00-00Z"
    await put(
      `.specwright/logs/spec-2/${green}/events.jsonl`,
      events([
        { kind: "run.start", run: green, lane: "spec-2-terminal", at: at(0), seq: 1, spec: 2 },
        { kind: "gate.result", run: green, lane: "spec-2-terminal", at: at(1), seq: 2, gate: "preflight", passed: false },
        { kind: "gate.result", run: green, lane: "spec-2-terminal", at: at(2), seq: 3, gate: "preflight", passed: true }
      ])
    )
    const problems = await collectProblems({ root, config: await loadProjectConfig(root), tracker: fakeTracker() })

    expect(problems.filter((p) => p.source === "gate")).toEqual([
      {
        source: "gate",
        level: "error",
        spec: 1,
        lane: lane1,
        gate: "merge",
        at: at(5),
        ticket: 4,
        target: { kind: "gate", spec: 1, run, ticket: 4 }
      }
    ])
  })

  it("lists nothing for a lane whose latest run ran no gate, even when an older run's was red", async () => {
    const older = "2026-12-01T08-00-00Z"
    await put(
      `.specwright/logs/spec-2/${older}/events.jsonl`,
      events([
        { kind: "run.start", run: older, lane: "spec-2-terminal", at: at(0), seq: 1, spec: 2 },
        { kind: "gate.result", run: older, lane: "spec-2-terminal", at: at(1), seq: 2, gate: "preflight", passed: false }
      ])
    )
    const stopped = "2026-12-01T09-00-00Z"
    await put(
      `.specwright/logs/spec-2/${stopped}/events.jsonl`,
      events([{ kind: "run.start", run: stopped, lane: "spec-2-terminal", at: at(0), seq: 1, spec: 2 }])
    )
    const problems = await collectProblems({ root, config: await loadProjectConfig(root), tracker: fakeTracker() })
    expect(problems.filter((p) => p.source === "gate")).toEqual([])
  })

  it("lists a red lane-end gate with no ticket, and nothing for a project with no runs or problems", async () => {
    const run = "2026-12-01T10-00-00Z"
    await put(
      `.specwright/logs/spec-2/${run}/events.jsonl`,
      events([
        { kind: "run.start", run, lane: "spec-2-terminal", at: at(0), seq: 1, spec: 2 },
        { kind: "gate.result", run, lane: "spec-2-terminal", at: at(2), seq: 3, gate: "lane-end", passed: false }
      ])
    )
    await put(
      `.specwright/logs/spec-2/${run}/lane-gate.jsonl`,
      events([{ kind: "gate-output", run, at: at(1), seq: 2, role: "gate", chunk: "$ pnpm e2e\n" }])
    )
    const problems = await collectProblems({ root, config: await loadProjectConfig(root), tracker: fakeTracker() })
    expect(problems.filter((p) => p.source === "gate")).toEqual([
      {
        source: "gate",
        level: "error",
        spec: 2,
        lane: "spec-2-terminal",
        gate: "lane-end",
        at: at(2),
        target: { kind: "gate", spec: 2, run }
      }
    ])
  })
})

describe("inclusion problems (#75)", () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "specwright-home-"))
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })
  const empty: ProblemTracker = {
    specs: async () => ({ value: [], diagnostics: [] }),
    tickets: async () => ({ value: [], diagnostics: [] }),
    done: async () => new Set()
  }

  it("lists a global item local.yaml names but this machine lacks, opening local.yaml", async () => {
    await mkdir(join(home, ".specwright/knowledge"), { recursive: true })
    await writeFile(join(home, ".specwright/knowledge/billing.md"), "# Billing\n")
    await put(
      ".specwright/local.yaml",
      "knowledge:\n  knowledge/billing.md: { include: always }\n  agent-rules/solid.md: { include: never }\n"
    )

    const problems = await collectProblems({ root, home, config: await loadProjectConfig(root), tracker: empty })

    expect(problems).toEqual([
      {
        source: "inclusion",
        level: "warning",
        kind: "missing-global",
        name: "agent-rules/solid.md",
        target: { kind: "file", path: ".specwright/local.yaml" }
      }
    ])
  })

  it("reports a local.yaml that is not valid YAML, opening the file", async () => {
    await put(".specwright/project.yaml", "source: local\nbase: main\npr: none\n")
    await put(".specwright/local.yaml", "knowledge: [unclosed\n")

    const problems = await collectProblems({ root, home, config: await loadProjectConfig(root), tracker: empty })

    expect(problems).toEqual([
      {
        source: "inclusion",
        level: "warning",
        kind: "invalid-yaml",
        target: { kind: "file", path: ".specwright/local.yaml" }
      }
    ])
  })

  it("warns about a role whose Always items come to more than 20k tokens, opening the Library", async () => {
    await put("docs/big.md", "x".repeat(80_004))
    await put(
      ".specwright/project.yaml",
      "source: local\nbase: main\npr: none\nknowledge:\n  docs/big.md: { include: always, roles: [reviewer] }\n"
    )

    const problems = await collectProblems({ root, home, config: await loadProjectConfig(root), tracker: empty })

    expect(problems).toEqual([
      { source: "inclusion", level: "warning", kind: "tokens", role: "reviewer", tokens: 20_001, target: { kind: "library" } }
    ])
  })
})

describe("a problem's file, read for the artifact panel (#67)", () => {
  it("reads a file under the project's root and refuses one outside it", async () => {
    await put(".specwright/rules.md", "Follow {{HOUSE_RULES}}.\n")
    expect(await readProjectFile(root, ".specwright/rules.md")).toEqual({
      path: ".specwright/rules.md",
      content: "Follow {{HOUSE_RULES}}.\n"
    })
    await expect(readProjectFile(root, "../elsewhere.md")).rejects.toMatchObject({ _tag: "Invalid" })
    await expect(readProjectFile(root, "/etc/hosts")).rejects.toMatchObject({ _tag: "Invalid" })
  })
})
