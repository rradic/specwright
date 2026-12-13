/**
 * Writes what onboarding decided (spec #35): `.specwright/project.yaml`, the logs line in
 * `.gitignore` and a skeleton glossary when none exists. Nothing is committed; the developer
 * reviews and commits the setup.
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { Document, isMap, parseDocument } from "yaml"
import { type AgentRole, CONFIG_FILE, DEFAULT_AGENTS, DEFAULT_MAX_PARALLEL, DEFAULT_SPECS } from "../config.js"
import {
  ACCOUNT_QUESTIONS,
  GIT_QUESTIONS,
  type MachineAccounts,
  MODELS,
  type OnboardingAnswers,
  onboardingPlan,
  type Question,
  type QuestionId,
  READY_BY,
  type ReadyBy
} from "./plan.js"
import type { SandboxConfig } from "./sandbox.js"
import { type RepoScan, type ScanOptions, scanRepo } from "./scan.js"

/** The line `.gitignore` gains, so run logs never land in a commit. */
export const LOGS_IGNORE = ".specwright/logs/"
/** The line `.gitignore` gains so a person's global items are never named in a shared file (#75). */
export const LOCAL_IGNORE = ".specwright/local.yaml"

/** One line of the `project.yaml` onboarding would write; `undecided` while its value waits on a question. */
export interface YamlLine {
  readonly text: string
  readonly undecided: boolean
}

/** Stands in for an undecided value while the YAML is rendered; never written. */
const UNDECIDED = "__specwright_undecided__"

const DEFAULT_READY_BY: ReadyBy = "human"
const ROLES: readonly AgentRole[] = ["implementer", "reviewer", "fixer"]

/** The brief's defaults (docs/brief.md §8) for what "Skip, use defaults" settles; written only where the file has no value. */
const DEFAULTS: ReadonlyArray<readonly [readonly string[], unknown, boolean?]> = [
  [["build", "max_parallel"], DEFAULT_MAX_PARALLEL],
  [["agents", "implementer"], DEFAULT_AGENTS.implementer, true],
  [["agents", "reviewer"], DEFAULT_AGENTS.reviewer, true],
  [["agents", "fixer"], DEFAULT_AGENTS.fixer, true],
  [["triage", "ready_by"], DEFAULT_READY_BY]
]

/** The answers an existing `project.yaml` already holds; a value of the wrong type is not an answer. */
export function configAnswers(existing: string | undefined): OnboardingAnswers {
  if (existing === undefined) return {}
  const doc = parseDocument(existing)
  const text = (...path: string[]) => {
    const v: unknown = doc.getIn(path)
    return typeof v === "string" && v !== "" ? v : undefined
  }
  const source = text("source")
  const pr = text("pr")
  const answers: { -readonly [K in keyof OnboardingAnswers]: OnboardingAnswers[K] } = {}
  if (source === "local" || source === "github") answers.source = source
  if (pr === "github" || pr === "none") answers.pr = pr
  const base = text("base")
  const adr = text("paths", "adr")
  const glossary = text("paths", "glossary")
  if (base !== undefined) answers.base = base
  if (adr !== undefined) answers.adr = adr
  if (glossary !== undefined) answers.glossary = glossary
  const maxParallel: unknown = doc.getIn(["build", "max_parallel"])
  if (isCount(maxParallel)) answers.maxParallel = maxParallel
  const readyBy = text("triage", "ready_by")
  if (READY_BY.some((r) => r === readyBy)) answers.readyBy = readyBy as ReadyBy
  const models = Object.fromEntries(ROLES.flatMap((role) => [[role, text("agents", role, "model")] as const].filter(([, m]) => m)))
  if (Object.keys(models).length > 0) answers.models = models
  return answers
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0

/** `existing` with the answers set (over what it already holds): comments and keys it has are kept. */
function projectDocument(existing: string | undefined, scan: RepoScan, given: OnboardingAnswers): Document {
  const answers = { ...configAnswers(existing), ...given }
  const doc = existing === undefined || existing.trim() === "" ? new Document({}) : parseDocument(existing)
  if (!isMap(doc.contents)) doc.contents = doc.createNode({})
  const value = (v: string | undefined) => v ?? UNDECIDED
  doc.setIn(["source"], value(answers.source))
  doc.setIn(["pr"], value(answers.pr))
  doc.setIn(["base"], value(answers.base))
  if (scan.github !== undefined && (answers.source === "github" || answers.pr === "github")) doc.setIn(["github", "repo"], scan.github)
  // Spec and ADR folders are recorded as paths only; the first spec or ADR creates its folder.
  if (!doc.hasIn(["paths", "specs"])) doc.setIn(["paths", "specs"], DEFAULT_SPECS)
  doc.setIn(["paths", "adr"], value(answers.adr))
  doc.setIn(["paths", "glossary"], value(answers.glossary))
  if (answers.maxParallel !== undefined) doc.setIn(["build", "max_parallel"], answers.maxParallel)
  if (answers.readyBy !== undefined) doc.setIn(["triage", "ready_by"], answers.readyBy)
  for (const role of ROLES) {
    const model = answers.models?.[role]
    if (model === undefined) continue
    // A role written as a map keeps its other keys, comments and style; a missing one is written whole.
    if (isMap(doc.getIn(["agents", role]))) doc.setIn(["agents", role, "model"], model)
    else doc.setIn(["agents", role], doc.createNode({ ...DEFAULT_AGENTS[role], model }, { flow: true }))
  }
  for (const [path, fallback, flow] of DEFAULTS) {
    if (!doc.hasIn(path)) doc.setIn(path, flow ? doc.createNode(fallback, { flow: true }) : fallback)
  }
  return doc
}

/** The `project.yaml` the answers would write, line by line, for the live preview. */
export function onboardingYaml(existing: string | undefined, scan: RepoScan, answers: OnboardingAnswers): YamlLine[] {
  return String(projectDocument(existing, scan, answers))
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => (line.includes(UNDECIDED) ? { text: line.replace(UNDECIDED, ""), undecided: true } : { text: line, undecided: false }))
}

/** What the onboarding screen shows: the scan, the questions and the live `project.yaml`. */
export interface OnboardingView {
  readonly scan: RepoScan
  readonly questions: readonly Question[]
  readonly yaml: readonly YamlLine[]
}

/** `accounts` are the credentials this machine has, which answer Claude for builds. */
export async function onboardingView(
  root: string,
  answers: OnboardingAnswers,
  accounts: MachineAccounts,
  options: ScanOptions = {}
): Promise<OnboardingView> {
  const scan = await scanRepo(root, options)
  const existing = await readConfig(scan.root)
  return {
    scan,
    questions: onboardingPlan(scan, configAnswers(existing), answers, accounts),
    yaml: onboardingYaml(existing, scan, answers)
  }
}

/** Writes the project's setup; rejects, writing nothing, while any question is open. */
export async function applyOnboarding(
  root: string,
  answers: OnboardingAnswers,
  accounts: MachineAccounts,
  options: ScanOptions = {}
): Promise<void> {
  const scan = await scanRepo(root, options)
  const existing = await readConfig(scan.root)
  const open: QuestionId[] = onboardingPlan(scan, configAnswers(existing), answers, accounts)
    .filter((q) => q.answer === undefined)
    .map((q) => q.id)
  if (open.length > 0) throw new Error(`Onboarding has open questions: ${open.join(", ")}`)

  // A committed config the answers change nothing in (only this machine's questions were open) is left as it is:
  // no rewrite, no .gitignore line, no glossary file.
  if (existing !== undefined && !changes(configAnswers(existing), answers)) {
    glossaryPath(scan.root, configAnswers(existing).glossary!)
    return
  }
  const glossaryFile = await writeProject(scan, existing, answers)
  await ignoreSpecwrightFiles(scan.root)
  await skeletonGlossary(scan.root, glossaryFile)
}

/** True when `answers` give a value `config` does not already hold. */
function changes(config: OnboardingAnswers, answers: OnboardingAnswers): boolean {
  const { models, ...rest } = answers
  if (Object.entries(rest).some(([key, value]) => value !== undefined && config[key as keyof typeof rest] !== value)) return true
  return Object.entries(models ?? {}).some(([role, model]) => model !== undefined && config.models?.[role as AgentRole] !== model)
}

/** What Settings → Project shows: the project's questions (no account among them) and the values "Skip, use defaults" settled. */
export interface ProjectSettingsView {
  readonly questions: readonly Question[]
  readonly settled: Settled
  /** The models offered for each role, any the file holds included. */
  readonly models: readonly string[]
  readonly readyBy: readonly ReadyBy[]
}

/** The settled values in effect: the file's, or the brief's defaults where it has none. */
export interface Settled {
  readonly maxParallel: number
  readonly readyBy: ReadyBy
  readonly models: Readonly<Record<AgentRole, string>>
}

/** Why Settings → Project did not read or save: data the renderer words from its locale file. */
export type SettingsRefusal = "notSetUp" | "openQuestions" | "parallelLimit"

export type SettingsResult =
  | { readonly ok: true; readonly view: ProjectSettingsView }
  | { readonly ok: false; readonly refusal: SettingsRefusal }

/** Settings → Project for a set-up project: the same plan onboarding asks, read from its `project.yaml`. */
export async function projectSettingsView(root: string, options: ScanOptions = {}): Promise<SettingsResult> {
  const scan = await scanRepo(root, options)
  const existing = await readConfig(scan.root)
  if (existing === undefined) return { ok: false, refusal: "notSetUp" }
  return { ok: true, view: settingsView(scan, existing) }
}

/**
 * Saves a change made in Settings → Project through onboarding's plan and `project.yaml` writer, so
 * unknown keys and comments survive; nothing is committed. Only `project.yaml` is written: the
 * logs line and the skeleton glossary are onboarding's. Returns the view as saved, or why it
 * refused, writing nothing.
 */
export async function saveProjectSettings(root: string, answers: OnboardingAnswers, options: ScanOptions = {}): Promise<SettingsResult> {
  const scan = await scanRepo(root, options)
  const existing = await readConfig(scan.root)
  if (existing === undefined) return { ok: false, refusal: "notSetUp" }
  if (answers.maxParallel !== undefined && !isCount(answers.maxParallel)) return { ok: false, refusal: "parallelLimit" }
  if (settingsView(scan, existing, answers).questions.some((q) => q.answer === undefined)) {
    return { ok: false, refusal: "openQuestions" }
  }
  await writeProject(scan, existing, answers)
  return { ok: true, view: settingsView(scan, (await readConfig(scan.root)) ?? existing) }
}

function settingsView(scan: RepoScan, existing: string, answers: OnboardingAnswers = {}): ProjectSettingsView {
  const config = configAnswers(existing)
  const given = { ...config, ...answers, models: { ...config.models, ...answers.models } }
  const models = Object.fromEntries(ROLES.map((role) => [role, given.models[role] ?? DEFAULT_AGENTS[role].model])) as Record<
    AgentRole,
    string
  >
  return {
    // The accounts are global to the user (Settings → Accounts), and the git prerequisites the repo's own: neither is project config.
    questions: onboardingPlan(scan, config, answers, {}).filter((q) => !ACCOUNT_QUESTIONS.includes(q.id) && !GIT_QUESTIONS.includes(q.id)),
    settled: { maxParallel: given.maxParallel ?? DEFAULT_MAX_PARALLEL, readyBy: given.readyBy ?? DEFAULT_READY_BY, models },
    models: [...new Set([...MODELS, ...Object.values(models)])],
    readyBy: READY_BY
  }
}

/** Writes `project.yaml` from the answers over `existing`, after checking them; returns the glossary's absolute path. */
async function writeProject(scan: RepoScan, existing: string | undefined, answers: OnboardingAnswers): Promise<string> {
  if (answers.maxParallel !== undefined && !isCount(answers.maxParallel)) {
    throw new Error(`The parallel limit must be a whole number above 0: ${answers.maxParallel}`)
  }
  const glossaryFile = glossaryPath(scan.root, { ...configAnswers(existing), ...answers }.glossary!)

  const file = join(scan.root, CONFIG_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, String(projectDocument(existing, scan, answers)))
  return glossaryFile
}

/** The glossary's absolute path; rejects one outside the repo, which onboarding never writes. */
function glossaryPath(root: string, glossary: string): string {
  const file = resolve(root, glossary)
  const outside = relative(root, file)
  if (outside.startsWith("..") || isAbsolute(outside)) throw new Error(`The glossary path is outside the repo: ${glossary}`)
  return file
}

/**
 * The sandbox the project's `project.yaml` names, or the one onboarding's `answers` would write
 * over it: the runtime (Docker when unset) and `github.repo`, which names the image. Read from the
 * file as written, so a config the loader still refuses (onboarding's half-answered one) has one too.
 */
export async function projectSandbox(root: string, answers: OnboardingAnswers, options: ScanOptions = {}): Promise<SandboxConfig> {
  const scan = await scanRepo(root, options)
  const doc = projectDocument(await readConfig(scan.root), scan, answers)
  const runtime: unknown = doc.getIn(["sandbox"])
  const repo: unknown = doc.getIn(["github", "repo"])
  return {
    sandbox: runtime === "podman" ? "podman" : "docker",
    ...(typeof repo === "string" && repo !== "" ? { github: { repo } } : {})
  }
}

async function readConfig(root: string): Promise<string | undefined> {
  return readText(join(root, CONFIG_FILE))
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw e
  }
}

/** Adds the run logs and `local.yaml` to `.gitignore`, each once. */
async function ignoreSpecwrightFiles(root: string): Promise<void> {
  const file = join(root, ".gitignore")
  const text = (await readText(file)) ?? ""
  const present = new Set(text.split(/\r?\n/).map((line) => line.trim()))
  const missing = [LOGS_IGNORE, LOCAL_IGNORE].filter((line) => !present.has(line))
  if (missing.length === 0) return
  const separator = text === "" || text.endsWith("\n") ? "" : "\n"
  await writeFile(file, `${text}${separator}${missing.map((line) => `${line}\n`).join("")}`)
}

async function skeletonGlossary(root: string, file: string): Promise<void> {
  const present = await access(file).then(
    () => true,
    () => false
  )
  if (present) return
  await mkdir(dirname(file), { recursive: true })
  const name = basename(root)
  await writeFile(file, `# ${name}\n\nThe words ${name} uses for its domain, each with what it means and what to avoid.\n\n## Language\n`)
}
