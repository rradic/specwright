/**
 * The Problems tab's list (spec #50, ticket #67): what needs fixing in the project before or after
 * a build, collected in one list, each with where it came from (`source`) and what a click opens
 * (`target`). Tracker diagnostics (spec #11), the Touches warnings of every ticket not done, the
 * placeholders the project's prompts or rules leave unfilled (ADR 0004), each lane's last gate
 * when its latest run left it red, and inclusion's (#75): a global item `local.yaml` names that
 * this machine lacks, a role whose Always items come to more than 20k tokens, and a roles map
 * that differs from what the settings render (#79). Never the
 * project's compiler or lint errors.
 */
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import {
  checkTouches,
  type Gate,
  INCLUSION_ROLES,
  type InclusionRole,
  type RunEvent,
  type Ticket,
  type TouchesWarning
} from "@specwright/core"
import { listRuns, readBlocks, readEvents, specLogDir } from "../build/run-log.js"
import { type AgentRole, invalidSettingsFiles, LOCAL_FILE, type ProjectConfig } from "../config.js"
import { listInclusion, missingGlobals } from "../library/inclusion.js"
import { ROLES_MAP_FILE, rolesMap } from "../library/roles-map.js"
import { missingGlobalSkills } from "../library/skill-inclusion.js"
import { type PromptRun, renderPrompt } from "../prompts/render.js"
import { type Diagnostic, type DiagnosticKind, Invalid, type Tracker } from "../tracker.js"

/** What a problem's click opens: a project file (relative to the root), a spec or ticket, or a gate's output in a run. */
export type ProblemTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "item"; readonly number: number }
  /** The run's gate output on the Build screen; `ticket` for a merge gate, whose output is its worker's. */
  | { readonly kind: "gate"; readonly spec: number; readonly run: string; readonly ticket?: number }
  /** The Library screen, where inclusion is set. */
  | { readonly kind: "library" }

export type Problem =
  | {
      readonly source: "tracker"
      readonly level: Diagnostic["level"]
      readonly kind: DiagnosticKind
      readonly target: ProblemTarget
    }
  | {
      readonly source: "touches"
      readonly level: "warning"
      readonly ticket: number
      /** Core's structured warning: screens word it themselves. */
      readonly warning: Pick<TouchesWarning, "kind" | "key" | "suggestion">
      readonly target: ProblemTarget
    }
  | { readonly source: "placeholder"; readonly level: "warning"; readonly name: string; readonly target: ProblemTarget }
  | {
      readonly source: "gate"
      readonly level: "error"
      readonly spec: number
      readonly lane: string
      readonly gate: Gate
      readonly at: string
      /** The ticket whose merge the gate checked; absent for preflight and lane-end. */
      readonly ticket?: number
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      readonly kind: "missing-global"
      /** The global item's name, its path under `~/.specwright/`. */
      readonly name: string
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      /** `invalid-yaml`: a settings file can't be read; `roles-drift`: `.specwright/roles.md` differs from what the settings render (#79), fixed by Regenerate. */
      readonly kind: "invalid-yaml" | "roles-drift"
      readonly target: ProblemTarget
    }
  | {
      readonly source: "inclusion"
      readonly level: "warning"
      readonly kind: "tokens"
      readonly role: InclusionRole
      readonly tokens: number
      readonly target: ProblemTarget
    }

export type ProblemTracker = Pick<Tracker, "specs" | "tickets" | "done">

export interface ProblemSource {
  readonly root: string
  readonly config: ProjectConfig
  readonly tracker: ProblemTracker
  /** The user's home folder, holding their global knowledge and agent rules; `os.homedir()` when absent. */
  readonly home?: string
}

/** The project's problems now: diagnostics, then Touches warnings, unfilled placeholders, red gates and inclusion's. */
export async function collectProblems({ root, config, tracker, home = homedir() }: ProblemSource): Promise<Problem[]> {
  const specs = await tracker.specs()
  const perSpec = await Promise.all(
    specs.value.map(async (s) => {
      const [tickets, done] = await Promise.all([tracker.tickets(s.number), tracker.done(s.number)])
      return { spec: s.number, tickets, done }
    })
  )
  const diagnostics = uniqueDiagnostics([...specs.diagnostics, ...perSpec.flatMap((s) => s.tickets.diagnostics)])
  const all = perSpec.flatMap((s) => s.tickets.value)
  const notDone = perSpec.flatMap((s) => s.tickets.value.filter((t) => t.open && !s.done.has(t.number)))
  const [placeholders, gates, inclusion] = await Promise.all([
    unfilledPlaceholders(root, config),
    Promise.all(specs.value.map((s) => redGate(root, s.number))),
    inclusionProblems(root, home, config)
  ])
  return [
    ...diagnostics.map((d) => diagnosticProblem(d, config.source)),
    ...notDone.flatMap((t) => touchesProblems(t, all)),
    ...placeholders,
    ...gates.flatMap((g) => (g === undefined ? [] : [g])),
    ...inclusion
  ]
}

async function inclusionProblems(root: string, home: string, config: ProjectConfig): Promise<Problem[]> {
  const source = { root, home, paths: config.paths }
  const [missingItems, missingSkills, { estimate }, invalid, roles] = await Promise.all([
    missingGlobals(source),
    missingGlobalSkills(source),
    listInclusion(source),
    invalidSettingsFiles(root),
    rolesMap(source)
  ])
  const missing = [...missingItems, ...missingSkills]
  return [
    ...invalid.map(
      (file): Problem => ({
        source: "inclusion",
        level: "warning",
        kind: "invalid-yaml",
        target: { kind: "file", path: file.split(sep).join("/") }
      })
    ),
    ...missing.map(
      (name): Problem => ({
        source: "inclusion",
        level: "warning",
        kind: "missing-global",
        name,
        target: { kind: "file", path: LOCAL_FILE.split(sep).join("/") }
      })
    ),
    ...(roles.drifted
      ? [{ source: "inclusion", level: "warning", kind: "roles-drift", target: { kind: "file", path: ROLES_MAP_FILE } } satisfies Problem]
      : []),
    ...INCLUSION_ROLES.filter((role) => estimate[role].over).map(
      (role): Problem => ({
        source: "inclusion",
        level: "warning",
        kind: "tokens",
        role,
        tokens: estimate[role].tokens,
        target: { kind: "library" }
      })
    )
  ]
}

/** A diagnostic both reads report (a spec's file read for the spec list and for its tickets) is listed once. */
function uniqueDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>()
  return diagnostics.filter((d) => {
    const key = JSON.stringify([d.file, d.item, d.kind, d.reason])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const ISSUE_REF = /#(\d+)$/

/** On the local source a diagnostic opens its file; on GitHub its issue. */
function diagnosticProblem(d: Diagnostic, source: ProjectConfig["source"]): Problem {
  const issue = d.item ?? Number(ISSUE_REF.exec(d.file)?.[1] ?? Number.NaN)
  const target: ProblemTarget =
    source === "github" && Number.isInteger(issue) ? { kind: "item", number: issue } : { kind: "file", path: d.file }
  return { source: "tracker", level: d.level, kind: d.kind, target }
}

function touchesProblems(ticket: Ticket, all: readonly Ticket[]): Problem[] {
  return checkTouches(ticket, { tickets: all, ignore: [] }).map((w) => ({
    source: "touches",
    level: "warning",
    ticket: ticket.number,
    warning: { kind: w.kind, key: w.key, suggestion: w.suggestion },
    target: { kind: "item", number: ticket.number }
  }))
}

/** A value for every placeholder a run fills, so only the ones nothing fills come back unknown. */
const sampleRun = (role: AgentRole): PromptRun => {
  const shared = { issue: "-", spec: "-", base: "-" }
  switch (role) {
    case "implementer":
      return { role, ...shared, branch: "-", commits: "-" }
    case "reviewer":
      return { role, ...shared, decisions: "-" }
    case "fixer":
      return { role, ...shared, branch: "-", commits: "-", findings: "-" }
  }
}

const ROLES: readonly AgentRole[] = ["implementer", "reviewer", "fixer"]

async function unfilledPlaceholders(root: string, config: ProjectConfig): Promise<Problem[]> {
  const problems: Problem[] = []
  const seen = new Set<string>()
  for (const role of ROLES) {
    const prompt = await renderPrompt(root, config, sampleRun(role))
    for (const u of prompt.unknown) {
      const path = relative(root, u.file)
      const key = `${path}\0${u.name}`
      if (seen.has(key)) continue
      seen.add(key)
      problems.push({ source: "placeholder", level: "warning", name: u.name, target: { kind: "file", path } })
    }
  }
  return problems
}

type GateEvent = Extract<RunEvent, { kind: "gate.result" }>

/**
 * The lane's latest run's last gate, when it is red. Only the latest run: it is the one the Build screen shows,
 * so the click can open its output. Blocks are read only for a red merge gate, to name its ticket.
 */
async function redGate(root: string, spec: number): Promise<Problem | undefined> {
  const [latest] = await listRuns(root, spec)
  if (latest === undefined) return undefined
  const dir = join(specLogDir(root, spec), latest.run)
  const last = (await readEvents(dir)).findLast((e): e is GateEvent => e.kind === "gate.result")
  if (last === undefined || last.passed) return undefined
  // A merge gate's output is its worker's: the gate output written last before the result names the ticket.
  const before = last.seq ?? Number.POSITIVE_INFINITY
  const ticket =
    last.gate === "merge" ? (await readBlocks(dir)).findLast((b) => b.kind === "gate-output" && b.seq < before)?.ticket : undefined
  const owner = ticket === undefined ? {} : { ticket }
  return {
    source: "gate",
    level: "error",
    spec,
    lane: last.lane,
    gate: last.gate,
    at: last.at,
    ...owner,
    target: { kind: "gate", spec, run: latest.run, ...owner }
  }
}

/** A project file as the artifact panel previews it: its path relative to the root, and its text. */
export interface ProjectFile {
  readonly path: string
  readonly content: string
}

/** A file under the project's root, for a problem's click; `Invalid` for a path outside it. */
export async function readProjectFile(root: string, path: string): Promise<ProjectFile> {
  const inside = isAbsolute(path) ? "" : relative(resolve(root), resolve(root, path))
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new Invalid(`${path} is outside the project.`)
  return { path: inside, content: await readFile(join(root, inside), "utf8") }
}
