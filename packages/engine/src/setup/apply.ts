/**
 * Writes what onboarding decided (spec #35): `.specwright/project.yaml`, the logs line in
 * `.gitignore` and a skeleton glossary when none exists. Nothing is committed; the developer
 * reviews and commits the setup.
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { Document, isMap, parseDocument } from "yaml"
import { CONFIG_FILE } from "../config.js"
import { type OnboardingAnswers, onboardingPlan, type Question, type QuestionId } from "./plan.js"
import { type RepoScan, type ScanOptions, scanRepo } from "./scan.js"

/** The line `.gitignore` gains, so run logs never land in a commit. */
export const LOGS_IGNORE = ".specwright/logs/"

/** One line of the `project.yaml` onboarding would write; `undecided` while its value waits on a question. */
export interface YamlLine {
  readonly text: string
  readonly undecided: boolean
}

/** Stands in for an undecided value while the YAML is rendered; never written. */
const UNDECIDED = "__specwright_undecided__"

/** The brief's defaults (docs/brief.md §8) for what "Skip, use defaults" settles; written only where the file has no value. */
const DEFAULTS: ReadonlyArray<readonly [readonly string[], unknown, boolean?]> = [
  [["build", "max_parallel"], 4],
  [["agents", "implementer"], { agent: "claude-code", model: "claude-opus-5-5" }, true],
  [["agents", "reviewer"], { agent: "claude-code", model: "claude-opus-5-5" }, true],
  [["agents", "fixer"], { agent: "claude-code", model: "claude-sonnet-5-5" }, true],
  [["triage", "ready_by"], "human"]
]

/** `existing` with the answers set: comments and keys it already has are kept. */
function projectDocument(existing: string | undefined, scan: RepoScan, answers: OnboardingAnswers): Document {
  const doc = existing === undefined || existing.trim() === "" ? new Document({}) : parseDocument(existing)
  if (!isMap(doc.contents)) doc.contents = doc.createNode({})
  const value = (v: string | undefined) => v ?? UNDECIDED
  doc.setIn(["source"], value(answers.source))
  doc.setIn(["pr"], value(answers.pr))
  doc.setIn(["base"], value(answers.base))
  if (scan.github !== undefined && (answers.source === "github" || answers.pr === "github")) doc.setIn(["github", "repo"], scan.github)
  // Spec and ADR folders are recorded as paths only; the first spec or ADR creates its folder.
  if (!doc.hasIn(["paths", "specs"])) doc.setIn(["paths", "specs"], "specs/")
  doc.setIn(["paths", "adr"], value(answers.adr))
  doc.setIn(["paths", "glossary"], value(answers.glossary))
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

export async function onboardingView(root: string, answers: OnboardingAnswers, options: ScanOptions = {}): Promise<OnboardingView> {
  const scan = await scanRepo(root, options)
  return { scan, questions: onboardingPlan(scan, answers), yaml: onboardingYaml(await readConfig(scan.root), scan, answers) }
}

/** Writes the project's setup; rejects, writing nothing, while any question is open. */
export async function applyOnboarding(root: string, answers: OnboardingAnswers, options: ScanOptions = {}): Promise<void> {
  const scan = await scanRepo(root, options)
  const open: QuestionId[] = onboardingPlan(scan, answers)
    .filter((q) => q.answer === undefined)
    .map((q) => q.id)
  if (open.length > 0) throw new Error(`Onboarding has open questions: ${open.join(", ")}`)

  const file = join(scan.root, CONFIG_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, String(projectDocument(await readConfig(scan.root), scan, answers)))
  await ignoreLogs(scan.root)
  await skeletonGlossary(scan.root, answers.glossary!)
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

async function ignoreLogs(root: string): Promise<void> {
  const file = join(root, ".gitignore")
  const text = (await readText(file)) ?? ""
  if (text.split(/\r?\n/).some((line) => line.trim() === LOGS_IGNORE)) return
  const separator = text === "" || text.endsWith("\n") ? "" : "\n"
  await writeFile(file, `${text}${separator}${LOGS_IGNORE}\n`)
}

async function skeletonGlossary(root: string, path: string): Promise<void> {
  const file = resolve(root, path)
  const present = await access(file).then(
    () => true,
    () => false
  )
  if (present) return
  await mkdir(dirname(file), { recursive: true })
  const name = basename(root)
  await writeFile(file, `# ${name}\n\nThe words ${name} uses for its domain, each with what it means and what to avoid.\n\n## Language\n`)
}
