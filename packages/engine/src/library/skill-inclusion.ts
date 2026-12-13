/**
 * Skill inclusion (spec #70, ticket #78): each skill or slash command the Library lists is
 * included in the project or not, and for which roles; skills themselves are never changed.
 * Defaults are core's (`defaultSkillInclusion`); a setting that differs from its default lives in
 * the gitignored `.specwright/local.yaml` (`config.ts`), a project skill by its path, the user's
 * by its name and a plugin's as `plugin:skill`, the name the Claude Agent SDK's allowlist takes.
 */
import { dirname, join } from "node:path"
import { defaultSkillInclusion, type Inclusion, type InclusionRole, skillIncluded } from "@specwright/core"
import { type InclusionSettings, readSkillSettings, writeSkillSetting } from "../config.js"
import { Invalid } from "../tracker.js"
import { CLAUDE_CODE_LAYOUT } from "./layout.js"
import { type AgentFilesSource, listSkills, type SkillItem, type SkillScope } from "./rules.js"

/** A skill's inclusion; `scope` and `path` as the Skills tab lists it. */
export interface SkillInclusionEntry {
  readonly scope: SkillScope
  readonly path: string
  readonly inclusion: Inclusion
}

/** A skill as the agent calls it: its name, a plugin's as `plugin:skill`. */
const agentName = (skill: SkillItem) => (skill.plugin === undefined ? skill.name : `${skill.plugin}:${skill.name}`)

/** Where its setting is stored: `local.yaml`'s `skills.project` by path, or `skills.global` by name. */
const storedAt = (skill: SkillItem) =>
  skill.scope === "project" ? { scope: "project" as const, key: skill.path } : { scope: "global" as const, key: agentName(skill) }

const sameInclusion = (a: Inclusion, b: Inclusion) =>
  a.include === b.include && a.roles.length === b.roles.length && a.roles.every((r) => b.roles.includes(r))

/** Every listed skill with its inclusion: from `given` (a session without a project's, #80), else `local.yaml`'s now. */
async function withSkillInclusion(
  source: AgentFilesSource,
  given?: InclusionSettings
): Promise<(SkillItem & { readonly inclusion: Inclusion })[]> {
  const [skills, settings] = await Promise.all([
    listSkills(source),
    given ?? readSkillSettings(source.root, (scope) => defaultSkillInclusion(scope))
  ])
  return skills.map((skill) => {
    const { scope, key } = storedAt(skill)
    return { ...skill, inclusion: settings[scope][key] ?? defaultSkillInclusion(skill.scope) }
  })
}

/** Every listed skill's inclusion, the default where none is set, read from the working tree now. */
export async function listSkillInclusion(source: AgentFilesSource, settings?: InclusionSettings): Promise<SkillInclusionEntry[]> {
  return (await withSkillInclusion(source, settings)).map(({ scope, path, inclusion }) => ({ scope, path, inclusion }))
}

/**
 * Where a listed skill's setting is stored and what to store: `undefined` when `inclusion` is the
 * default, so the entry is dropped. `Invalid` for a skill not listed.
 */
export async function skillSetting(
  source: AgentFilesSource,
  scope: SkillScope,
  path: string,
  inclusion: Inclusion
): Promise<{ readonly scope: "project" | "global"; readonly key: string; readonly value: Inclusion | undefined }> {
  const skill = (await listSkills(source)).find((s) => s.scope === scope && s.path === path)
  if (skill === undefined) throw new Invalid(`${path} is not a skill in the Library.`)
  return { ...storedAt(skill), value: sameInclusion(inclusion, defaultSkillInclusion(scope)) ? undefined : inclusion }
}

/** Sets a listed skill's inclusion in `local.yaml`, dropping the entry when it is the default; `Invalid` for a skill not listed. */
export async function setSkillInclusion(source: AgentFilesSource, scope: SkillScope, path: string, inclusion: Inclusion): Promise<void> {
  const at = await skillSetting(source, scope, path, inclusion)
  await writeSkillSetting(source.root, at.scope, at.key, at.value)
}

/** The global and plugin skills `local.yaml` sets that this machine does not list, by name, in the file's order. */
export async function missingGlobalSkills(source: AgentFilesSource): Promise<string[]> {
  const [skills, settings] = await Promise.all([
    listSkills(source),
    readSkillSettings(source.root, (scope) => defaultSkillInclusion(scope))
  ])
  const present = new Set(skills.filter((s) => s.scope !== "project").map(agentName))
  return Object.keys(settings.global).filter((name) => !present.has(name))
}

/** The names of the skills included for any of `roles`, in the Library's order: a chat session's allowlist. */
export async function skillAllowlist(
  source: AgentFilesSource,
  roles: readonly InclusionRole[],
  settings?: InclusionSettings
): Promise<string[]> {
  const names = (await withSkillInclusion(source, settings))
    .filter((s) => roles.some((role) => skillIncluded(s.inclusion, role)))
    .map(agentName)
  return [...new Set(names)]
}

/** A skill a build role gets: its folder (a command's file) on the host, and where it goes under the agent's home. */
export interface SkillMount {
  readonly host: string
  /** Relative to the agent's home inside the sandbox, `/`-separated: `.claude/skills/<name>` or `.claude/commands/<file>`. */
  readonly path: string
}

/**
 * The user's and plugins' skills included for `role`, for the sandbox to make available. The
 * project's reach workers through the repo, so they are not here; a skill not included is not
 * provided, the agent CLI having no allowlist.
 */
export async function skillsForRole(source: AgentFilesSource, role: InclusionRole): Promise<SkillMount[]> {
  const { global } = source.layout ?? CLAUDE_CODE_LAYOUT
  const mounts = (await withSkillInclusion(source))
    .filter((s) => s.scope !== "project" && skillIncluded(s.inclusion, role))
    .map((s) => {
      const file = join(source.home, s.path)
      if (s.kind === "command") return { host: file, path: `${global.commands}/${s.name.replaceAll(":", "/")}.md` }
      const folder = dirname(file)
      return { host: folder, path: `${global.skills}/${folder.split(/[\\/]/).pop() ?? s.name}` }
    })
  // Two skills sharing a folder name would bind-mount to one sandbox path: the first wins.
  return mounts.filter((m, i) => mounts.findIndex((o) => o.path === m.path) === i)
}
