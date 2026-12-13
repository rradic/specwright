/**
 * The `.specwright/project.yaml` loader. Spec #11 gave it `source`, `base` and `paths.specs`;
 * #21 adds what a build needs (`pr`, `github.repo`, `sandbox`, `build.*`, `agents.<role>`) and #32
 * the knowledge paths its prompts name (`paths.adr`, `paths.glossary`), #71 the Library's
 * knowledge folders (`paths.knowledge`), each
 * defaulting to the brief's value (docs/brief.md §8). Every other key is ignored, so later specs
 * can add theirs.
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { DEFAULT_INCLUSION, INCLUSION_MODES, INCLUSION_ROLES, type Inclusion, type InclusionRole } from "@specwright/core"
import { Data, Result, Schema, type SchemaIssue } from "effect"
import { isMap, parse, parseDocument } from "yaml"

/** The project folder, relative to the project root. */
export const PROJECT_DIR = ".specwright"
export const CONFIG_FILE = join(PROJECT_DIR, "project.yaml")
/** This person's settings for the project, gitignored: the inclusion of their global items (#75). */
export const LOCAL_FILE = join(PROJECT_DIR, "local.yaml")
export const DEFAULT_SPECS = "specs/"
export const DEFAULT_ADR = "docs/adr/"
export const DEFAULT_GLOSSARY = "GLOSSARY.md"
/** The folders whose `.md` files are the project's docs in the Library's Knowledge (#71). */
export const DEFAULT_KNOWLEDGE: readonly string[] = ["docs/"]
export const DEFAULT_MAX_PARALLEL = 4

const PACKAGE_FILE = "package.json"

/** What `build.gates` holds when neither `project.yaml` nor `package.json` gives a gate: `start` refuses on it. */
export const NO_GATES = "no gates configured"

/** The commands a merge must pass: `merge` after each ticket merges into the lane, `laneEnd` once before the PR. */
export interface GateCommands {
  readonly merge: ReadonlyArray<string>
  readonly laneEnd: ReadonlyArray<string>
}

/** Which agent and model play a role. */
export interface AgentConfig {
  readonly agent: string
  readonly model: string
}

export type AgentRole = "implementer" | "reviewer" | "fixer"

/**
 * The project's config, with `paths.specs` resolved to an absolute path under the root. `paths.adr`
 * and `paths.glossary` stay relative to the root, as written: they are filled into prompts for an
 * agent working in a worktree of the repo.
 */
export interface ProjectConfig {
  readonly source: "local" | "github"
  readonly base: string
  readonly paths: {
    readonly specs: string
    readonly adr: string
    readonly glossary: string
    /** The folders, relative to the root, whose `.md` files are knowledge docs (#71). */
    readonly knowledge: ReadonlyArray<string>
  }
  /** Where a lane goes when its run ends: a draft PR on `github.repo`, or `pr-body.md` in the run's logs. */
  readonly pr: "github" | "none"
  /** Present whenever `pr` is `github`. */
  readonly github?: { readonly repo: string }
  readonly sandbox: "docker" | "podman"
  readonly build: {
    /** Commands run before any gate. Derived from the lockfile when absent and the repo has a `package.json`. */
    readonly install: ReadonlyArray<string>
    readonly gates: GateCommands | typeof NO_GATES
    readonly sync: "merge" | "rebase"
    readonly maxParallel: number
    readonly maxRounds: number
  }
  readonly agents: { readonly [R in AgentRole]: AgentConfig }
}

export const DEFAULT_AGENTS: ProjectConfig["agents"] = {
  implementer: { agent: "claude-code", model: "claude-opus-5-5" },
  reviewer: { agent: "claude-code", model: "claude-opus-5-5" },
  fixer: { agent: "claude-code", model: "claude-sonnet-5-5" }
}

const Commands = Schema.Array(Schema.NonEmptyString)
const Count = Schema.Int.check(Schema.isGreaterThan(0))
const AgentYaml = Schema.optionalKey(
  Schema.Struct({ agent: Schema.optionalKey(Schema.NonEmptyString), model: Schema.optionalKey(Schema.NonEmptyString) })
)

/** Unknown keys are stripped, not rejected: Schema's default for excess properties is "ignore". */
const ProjectYaml = Schema.Struct({
  source: Schema.Literals(["local", "github"]),
  base: Schema.NonEmptyString,
  paths: Schema.optionalKey(
    Schema.Struct({
      specs: Schema.optionalKey(Schema.NonEmptyString),
      adr: Schema.optionalKey(Schema.NonEmptyString),
      glossary: Schema.optionalKey(Schema.NonEmptyString),
      knowledge: Schema.optionalKey(Schema.Array(Schema.NonEmptyString))
    })
  ),
  pr: Schema.optionalKey(Schema.Literals(["github", "none"])),
  github: Schema.optionalKey(Schema.Struct({ repo: Schema.optionalKey(Schema.NonEmptyString) })),
  sandbox: Schema.optionalKey(Schema.Literals(["docker", "podman"])),
  build: Schema.optionalKey(
    Schema.Struct({
      install: Schema.optionalKey(Schema.Union([Schema.NonEmptyString, Commands])),
      gates: Schema.optionalKey(Schema.Struct({ merge: Schema.optionalKey(Commands), lane_end: Schema.optionalKey(Commands) })),
      sync: Schema.optionalKey(Schema.Literals(["merge", "rebase"])),
      max_parallel: Schema.optionalKey(Count),
      max_rounds: Schema.optionalKey(Count)
    })
  ),
  agents: Schema.optionalKey(Schema.Struct({ implementer: AgentYaml, reviewer: AgentYaml, fixer: AgentYaml }))
})
const decodeProjectYaml = Schema.decodeUnknownResult(ProjectYaml)

/** Why the config could not be loaded: no file, a file that cannot be read, unparsable YAML, or a field with a wrong value. */
export class ConfigError extends Data.TaggedError("ConfigError")<{
  readonly reason: "missing" | "unreadable" | "yaml" | "invalid"
  readonly file: string
  /** The dotted path of the offending field, when one is to blame. */
  readonly field?: string
  readonly message: string
}> {}

/** Loads `<root>/.specwright/project.yaml`. Rejects with a `ConfigError` naming the file and field. */
export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const file = resolve(root, CONFIG_FILE)
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch (e) {
    const reason = (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable"
    throw new ConfigError({ reason, file, message: `Cannot read ${file}: ${(e as Error).message}` })
  }
  let json: unknown
  try {
    json = parse(text)
  } catch (e) {
    throw new ConfigError({ reason: "yaml", file, message: `Invalid YAML in ${file}: ${(e as Error).message}` })
  }
  const decoded = decodeProjectYaml(json ?? {})
  if (Result.isFailure(decoded)) {
    const field = firstPath(decoded.failure.issue)
    throw new ConfigError({
      reason: "invalid",
      file,
      ...(field === undefined ? {} : { field }),
      message: `Invalid ${field ?? "config"} in ${file}: ${decoded.failure.message}`
    })
  }
  const { source, base, paths, github, agents } = decoded.success
  const pr = decoded.success.pr ?? "github"
  const repo = github?.repo
  if (pr === "github" && repo === undefined) {
    throw new ConfigError({
      reason: "invalid",
      file,
      field: "github.repo",
      message: `Missing github.repo in ${file}: pr is github${decoded.success.pr === undefined ? " (the default)" : ""}, so the lane needs a repo to push to. Set github.repo, or set pr: none.`
    })
  }
  const build = decoded.success.build ?? {}
  const pkg = build.gates === undefined ? await readPackage(root) : undefined
  const install = build.install === undefined ? [] : typeof build.install === "string" ? [build.install] : build.install
  const gates = build.gates === undefined ? derivedGates(pkg) : configuredGates(build.gates.merge ?? [], build.gates.lane_end ?? [])
  const role = (r: AgentRole): AgentConfig => ({ ...DEFAULT_AGENTS[r], ...agents?.[r] })
  return {
    source,
    base,
    paths: {
      specs: resolve(root, paths?.specs ?? DEFAULT_SPECS),
      adr: paths?.adr ?? DEFAULT_ADR,
      glossary: paths?.glossary ?? DEFAULT_GLOSSARY,
      knowledge: paths?.knowledge ?? DEFAULT_KNOWLEDGE
    },
    pr,
    ...(repo === undefined ? {} : { github: { repo } }),
    sandbox: decoded.success.sandbox ?? "docker",
    build: {
      install,
      gates,
      sync: build.sync ?? "merge",
      maxParallel: build.max_parallel ?? DEFAULT_MAX_PARALLEL,
      maxRounds: build.max_rounds ?? 12
    },
    agents: { implementer: role("implementer"), reviewer: role("reviewer"), fixer: role("fixer") }
  }
}

type PackageManager = "pnpm" | "npm" | "yarn"

/** The repo's `package.json` scripts and its package manager, from the lockfile beside it; `undefined` without a `package.json`. */
async function readPackage(root: string): Promise<{ pm: PackageManager; locked: boolean; scripts: Record<string, unknown> } | undefined> {
  const file = resolve(root, PACKAGE_FILE)
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw new ConfigError({ reason: "unreadable", file, message: `Cannot read ${file}: ${(e as Error).message}` })
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    throw new ConfigError({ reason: "invalid", file, message: `Invalid JSON in ${file}: ${(e as Error).message}` })
  }
  const scripts = typeof json === "object" && json !== null && "scripts" in json ? json.scripts : undefined
  const lock = await lockfile(root)
  return {
    pm: lock ?? "npm",
    locked: lock !== undefined,
    scripts: typeof scripts === "object" && scripts !== null ? (scripts as Record<string, unknown>) : {}
  }
}

const LOCKFILES: ReadonlyArray<readonly [string, PackageManager]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"]
]

async function lockfile(root: string): Promise<PackageManager | undefined> {
  for (const [name, pm] of LOCKFILES) {
    if (await exists(resolve(root, name))) return pm
  }
  return undefined
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

function configuredGates(merge: ReadonlyArray<string>, laneEnd: ReadonlyArray<string>): GateCommands | typeof NO_GATES {
  return merge.length === 0 && laneEnd.length === 0 ? NO_GATES : { merge, laneEnd }
}

/** Merge = the `check` and `build` scripts that exist; lane-end = those plus `test`. `<pm> run` because `yarn check` is a yarn built-in. */
function derivedGates(pkg: Awaited<ReturnType<typeof readPackage>>): GateCommands | typeof NO_GATES {
  if (pkg === undefined) return NO_GATES
  const run = (names: ReadonlyArray<string>) =>
    names.filter((name) => typeof pkg.scripts[name] === "string").map((name) => `${pkg.pm} run ${name}`)
  const laneEnd = run(["check", "build", "test"])
  return laneEnd.length === 0 ? NO_GATES : { merge: run(["check", "build"]), laneEnd }
}

/** The dotted path of the first field an issue points at, e.g. `paths.specs`. */
function firstPath(issue: SchemaIssue.Issue, prefix: ReadonlyArray<PropertyKey> = []): string | undefined {
  if (issue._tag === "Pointer") return firstPath(issue.issue, [...prefix, ...issue.path])
  if (issue._tag === "Composite" || issue._tag === "AnyOf") {
    for (const inner of issue.issues) {
      const path = firstPath(inner, prefix)
      if (path !== undefined) return path
    }
  }
  return prefix.length > 0 ? prefix.map(String).join(".") : undefined
}

/**
 * The inclusion settings written down (spec #70, ticket #75): the project's own items under
 * `project.yaml`'s `knowledge:`, keyed by project path (committed, the team's), and global items
 * under `.specwright/local.yaml`'s `knowledge:`, keyed by the global item's name (gitignored, this
 * person's). An item with no entry has the default; a field an entry leaves out or gets wrong too.
 */
export interface InclusionSettings {
  readonly project: Readonly<Record<string, Inclusion>>
  readonly global: Readonly<Record<string, Inclusion>>
}

const settingsFile = (root: string, scope: "project" | "global") => resolve(root, scope === "project" ? CONFIG_FILE : LOCAL_FILE)

const readOptional = (file: string) =>
  readFile(file, "utf8").catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw e
  })

/** One entry as written, with the defaults where it says nothing usable; an unknown role is dropped. */
export function inclusionOf(value: unknown, fallback: Inclusion = DEFAULT_INCLUSION): Inclusion {
  const entry = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
  const include = INCLUSION_MODES.find((m) => m === entry.include) ?? fallback.include
  const roles = Array.isArray(entry.roles) ? INCLUSION_ROLES.filter((r) => (entry.roles as unknown[]).includes(r)) : fallback.roles
  return { include, roles }
}

/** The value at `path` in a YAML file, `undefined` when the file is missing, invalid or has none there. */
async function readYamlAt(file: string, path: readonly string[]): Promise<unknown> {
  const text = await readOptional(file)
  if (text === undefined) return undefined
  let value: unknown
  try {
    value = parse(text)
  } catch {
    return undefined
  }
  for (const key of path) value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined
  return value
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

async function readKnowledgeKey(file: string): Promise<Record<string, Inclusion>> {
  const knowledge = await readYamlAt(file, ["knowledge"])
  if (!isRecord(knowledge)) return {}
  return Object.fromEntries(Object.entries(knowledge).map(([key, entry]) => [key, inclusionOf(entry)]))
}

/** The settings files (relative to the root) holding invalid YAML: reads fall back to defaults for them, so Problems names them. */
export async function invalidSettingsFiles(root: string): Promise<string[]> {
  const files = [CONFIG_FILE, LOCAL_FILE]
  const texts = await Promise.all(files.map((f) => readOptional(resolve(root, f))))
  return files.filter((_, i) => {
    const text = texts[i]
    return text !== undefined && parseDocument(text).errors.length > 0
  })
}

/** The project's and this person's inclusion settings, read now from the working tree. */
export async function readInclusionSettings(root: string): Promise<InclusionSettings> {
  const [project, global] = await Promise.all([
    readKnowledgeKey(settingsFile(root, "project")),
    readKnowledgeKey(settingsFile(root, "global"))
  ])
  return { project, global }
}

/** Writes one item's inclusion: `project.yaml` for a project item, `local.yaml` (created) for a global one. Other keys and comments stay. */
export async function writeInclusionSetting(root: string, scope: "project" | "global", key: string, inclusion: Inclusion): Promise<void> {
  const file = settingsFile(root, scope)
  const doc = parseDocument((await readOptional(file)) ?? "")
  if (doc.errors.length > 0) throw new ConfigError({ reason: "yaml", file, message: `Invalid YAML in ${file}: ${doc.errors[0]?.message}` })
  const roles: InclusionRole[] = INCLUSION_ROLES.filter((r) => inclusion.roles.includes(r))
  const node = doc.createNode({ include: inclusion.include, roles })
  node.flow = true
  if (!isMap(doc.get("knowledge"))) doc.set("knowledge", doc.createNode({}))
  doc.setIn(["knowledge", key], node)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, String(doc))
}

/**
 * The skill switches that differ from the defaults (#78), all in the gitignored `local.yaml`'s
 * `skills:`: `project:` keyed by the skill's project path, `global:` by the skill's name (a
 * plugin's as `plugin:skill`). A field an entry leaves out or gets wrong takes `fallback`'s.
 */
export async function readSkillSettings(root: string, fallback: (scope: "project" | "global") => Inclusion): Promise<InclusionSettings> {
  const read = async (scope: "project" | "global") => {
    const entries = await readYamlAt(settingsFile(root, "global"), ["skills", scope])
    if (!isRecord(entries)) return {}
    return Object.fromEntries(Object.entries(entries).map(([key, entry]) => [key, inclusionOf(entry, fallback(scope))]))
  }
  const [project, global] = await Promise.all([read("project"), read("global")])
  return { project, global }
}

/** Writes one skill's switch to `local.yaml` (created), or drops it with `undefined`; other keys and comments stay. */
export async function writeSkillSetting(
  root: string,
  scope: "project" | "global",
  key: string,
  inclusion: Inclusion | undefined
): Promise<void> {
  const file = settingsFile(root, "global")
  const text = await readOptional(file)
  if (text === undefined && inclusion === undefined) return
  const doc = parseDocument(text ?? "")
  if (doc.errors.length > 0) throw new ConfigError({ reason: "yaml", file, message: `Invalid YAML in ${file}: ${doc.errors[0]?.message}` })
  if (inclusion === undefined) {
    if (!doc.hasIn(["skills", scope, key])) return
    doc.deleteIn(["skills", scope, key])
  } else {
    const node = doc.createNode({ include: inclusion.include, roles: INCLUSION_ROLES.filter((r) => inclusion.roles.includes(r)) })
    node.flow = true
    if (!isMap(doc.get("skills"))) doc.set("skills", doc.createNode({}))
    if (!isMap(doc.getIn(["skills", scope]))) doc.setIn(["skills", scope], doc.createNode({}))
    doc.setIn(["skills", scope, key], node)
  }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, String(doc))
}

/** Drops one item's inclusion (its file deleted), keeping other keys and comments; nothing is written when it has none. */
export async function deleteInclusionSetting(root: string, scope: "project" | "global", key: string): Promise<void> {
  const file = settingsFile(root, scope)
  const text = await readOptional(file)
  if (text === undefined) return
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !doc.hasIn(["knowledge", key])) return
  doc.deleteIn(["knowledge", key])
  await writeFile(file, String(doc))
}
