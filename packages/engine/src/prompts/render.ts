/**
 * The agents' prompts (ADR 0004): the implementer, reviewer and fixer prompts and `rules.md` ship
 * with the engine in `defaults/`; a project's `.specwright/prompts/<role>.md` or
 * `.specwright/rules.md` replaces its default. A prompt's `{{NAME}}` placeholders are filled from
 * `project.yaml` (gates, ADR and glossary paths, the rules) and the run (spec, issue, branches,
 * commits, decisions, findings). `{{KNOWLEDGE}}` holds the Library's items the role gets for the
 * ticket (ADR 0008), empty when none apply. An unknown placeholder is left as written and reported.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { AgentRole, ProjectConfig } from "../config.js"
import { NO_GATES, PROJECT_DIR } from "../config.js"
import type { KnowledgeEntry } from "../library/inclusion.js"

/** The folder holding the engine's default prompts and `rules.md`. */
export const DEFAULT_PROMPTS = fileURLToPath(new URL("./defaults/", import.meta.url))

/**
 * What the run gives a role's prompt. Each value is inserted as written, never scanned for placeholders.
 * `gateBase` is the lane commit before the merge, which a gate's `{base}` stands for; it defaults to `base`.
 */
export type PromptRun = RoleRun & {
  /** The knowledge documents and agent rules the role gets for the ticket (ADR 0008); none when absent. */
  readonly knowledge?: ReadonlyArray<KnowledgeEntry>
}

type RoleRun =
  | {
      readonly role: "implementer"
      readonly issue: string
      readonly spec: string
      readonly branch: string
      /** The branch the work merges into: the lane. */
      readonly base: string
      readonly gateBase?: string
      /** The commits already on `branch` past `base`, as the prompt shows them. */
      readonly commits: string
    }
  | {
      readonly role: "reviewer"
      readonly issue: string
      readonly spec: string
      readonly base: string
      readonly gateBase?: string
      /** The decisions other reviews on the lane already raised. */
      readonly decisions: string
    }
  | {
      readonly role: "fixer"
      readonly issue: string
      readonly spec: string
      readonly branch: string
      readonly base: string
      readonly gateBase?: string
      readonly commits: string
      /** The review findings or failing checks to resolve. */
      readonly findings: string
    }

/** A placeholder no value fills, and the file it was written in. */
export interface UnknownPlaceholder {
  readonly name: string
  readonly file: string
}

export interface Prompt {
  readonly role: AgentRole
  readonly text: string
  /** Whether the prompt is the project's file or the engine's default. */
  readonly from: "project" | "default"
  readonly file: string
  /** Placeholders left in `text` as written, in the order they first appear, the prompt's before the rules'. */
  readonly unknown: ReadonlyArray<UnknownPlaceholder>
}

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g

/** The role's prompt for one step of a run, from the project's file when present, else the default. */
export async function renderPrompt(root: string, config: ProjectConfig, run: PromptRun): Promise<Prompt> {
  const prompt = await resolveFile(root, join("prompts", `${run.role}.md`))
  const fromConfig = configValues(config, run.gateBase ?? run.base)
  const values: Record<string, string> = { ...fromConfig, ...runValues(run) }
  const rulesUnknown: Array<UnknownPlaceholder> = []
  if (usesPlaceholder(prompt.text, "RULES")) {
    const rules = await resolveFile(root, "rules.md")
    values.RULES = fill(rules.text.trim(), fromConfig, rules.file, rulesUnknown)
  }
  const unknown: Array<UnknownPlaceholder> = []
  const text = fill(prompt.text, values, prompt.file, unknown)
  return { role: run.role, text, from: prompt.from, file: prompt.file, unknown: [...unknown, ...rulesUnknown] }
}

function usesPlaceholder(text: string, name: string): boolean {
  return text.includes(`{{${name}}}`)
}

/** One pass: a value is never scanned again, so a `{{…}}` inside an issue body stays text. */
function fill(text: string, values: Readonly<Record<string, string>>, file: string, unknown: Array<UnknownPlaceholder>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined
    if (value !== undefined) return value
    if (!unknown.some((u) => u.name === name && u.file === file)) unknown.push({ name, file })
    return whole
  })
}

/** The values `project.yaml` gives every prompt and `rules.md`. A gate's `{base}` is the lane commit before the merge. */
function configValues(config: ProjectConfig, base: string): Record<string, string> {
  const gates = config.build.gates === NO_GATES ? { merge: [], laneEnd: [] } : config.build.gates
  const list = (commands: ReadonlyArray<string>) =>
    commands.length === 0 ? "(none)" : commands.map((c) => `- \`${c.replaceAll("{base}", base)}\``).join("\n")
  return {
    ADR: config.paths.adr,
    GLOSSARY: config.paths.glossary,
    MERGE_GATE: list(gates.merge),
    LANE_END_GATE: list(gates.laneEnd)
  }
}

function runValues(run: PromptRun): Record<string, string> {
  const shared = { ISSUE: run.issue, SPEC: run.spec, BASE: run.base, KNOWLEDGE: renderKnowledge(run.knowledge ?? []) }
  switch (run.role) {
    case "implementer":
      return { ...shared, BRANCH: run.branch, COMMITS: run.commits }
    case "reviewer":
      return { ...shared, DECISIONS: run.decisions }
    case "fixer":
      return { ...shared, BRANCH: run.branch, COMMITS: run.commits, FINDINGS: run.findings }
  }
}

/** A value for a double-quoted attribute: its double quotes become single ones. */
const attr = (value: string): string => value.replaceAll('"', "'")

/** `{{KNOWLEDGE}}`'s text: a short heading and each item in its own block; empty when there are none. */
function renderKnowledge(items: ReadonlyArray<KnowledgeEntry>): string {
  if (items.length === 0) return ""
  const blocks = items.map((i) => `<knowledge title="${attr(i.title)}" path="${attr(i.path)}">\n\n${i.content.trim()}\n\n</knowledge>`)
  return [
    "# KNOWLEDGE",
    "",
    "The project gives your role these documents and rules from its Library. Follow the rules, and use the documents where the ticket touches them.",
    "",
    blocks.join("\n\n")
  ].join("\n")
}

/** A build prompt's override path under the project root: `rules` is the build rules, else a role's prompt. */
export const overridePath = (prompt: string): string =>
  prompt === "rules" ? join(PROJECT_DIR, "rules.md") : join(PROJECT_DIR, "prompts", `${prompt}.md`)

/** The first line the Library's "Customize" writes in a copy (#74): the hash of the default it was copied from. */
const CUSTOMIZED_HEADER = /^<!-- specwright: customized from ([0-9a-f]+) -->\r?(?:\n|$)/

/** The header line for a copy of a default whose text hashes to `hash`. */
export const customizedHeader = (hash: string): string => `<!-- specwright: customized from ${hash} -->\n`

/** A customized copy's text without its header line, and the hash the header names; none for a copy made by hand. */
export function splitCustomized(text: string): { readonly body: string; readonly from?: string } {
  const match = CUSTOMIZED_HEADER.exec(text)
  return match?.[1] === undefined ? { body: text } : { body: text.slice(match[0].length), from: match[1] }
}

/** `<root>/.specwright/<path>` when it exists, else the engine's default of the same name. */
async function resolveFile(root: string, path: string): Promise<{ text: string; from: Prompt["from"]; file: string }> {
  const file = join(root, PROJECT_DIR, path)
  try {
    return { text: splitCustomized(await readFile(file, "utf8")).body, from: "project", file }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e
  }
  const fallback = join(DEFAULT_PROMPTS, path.replace(/^prompts[/\\]/, ""))
  return { text: await readFile(fallback, "utf8"), from: "default", file: fallback }
}
