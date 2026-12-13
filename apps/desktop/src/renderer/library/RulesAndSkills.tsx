import type { ReactNode } from "react"
import type { BuildPrompt, KnowledgeItem, RuleItem, SkillItem, SkillScope } from "../../shared/bridge"
import { Markdown } from "../artifacts/Markdown"
import { useKnowledgeDocument, useRuleDocument, useSkillDocument } from "../data/library"
import { type MessageKey, t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { colors, fonts } from "../theme/tokens"
import { badge, ItemGroup, ItemRow, note } from "./parts"

const promptLabel: Record<BuildPrompt, MessageKey> = {
  implementer: "library.rules.build.implementer",
  reviewer: "library.rules.build.reviewer",
  fixer: "library.rules.build.fixer",
  rules: "library.rules.build.rules"
}

const sameRule = (a: RuleItem | undefined, b: RuleItem) => a?.scope === b.scope && a.path === b.path
const sameSkill = (a: SkillItem | undefined, b: SkillItem) => a?.scope === b.scope && a.path === b.path

/** A global item's path as the user knows it: under `~`. */
export const shownPath = (scope: string, path: string) => (scope === "global" ? `~/${path}` : path)

/** A build prompt's name: Implementer, Reviewer, Fixer or Build rules (engine). */
export const promptTitle = (prompt: BuildPrompt) => t(promptLabel[prompt])

const ruleTitle = (rule: RuleItem) => (rule.group === "build" ? promptTitle(rule.prompt) : rule.title)

export const buildState = (rule: Extract<RuleItem, { group: "build" }>) =>
  t(rule.state === "customized" ? "library.rules.build.customized" : "library.rules.build.default")

export const skillName = (skill: SkillItem) =>
  skill.plugin === undefined
    ? t("library.skills.name", { name: skill.name })
    : t("library.skills.pluginName", { plugin: skill.plugin, name: skill.name })

const contains = (query: string, ...texts: ReadonlyArray<string | undefined>) => {
  const q = query.trim().toLowerCase()
  return q === "" || texts.some((text) => text?.toLowerCase().includes(q) ?? false)
}

/** A rule matches the filter by its title (a build prompt's label) or path. */
export const ruleMatches = (rule: RuleItem, query: string) => contains(query, ruleTitle(rule), rule.path)

/** A skill matches the filter by its name or description. */
export const skillMatches = (skill: SkillItem, query: string) => contains(query, skillName(skill), skill.description, skill.path)

/**
 * The Rules tab (#72): what Claude Code always loads (labelled so, with no inclusion control), the
 * agent rules, and the build prompts, each Default (engine) or Customized (ADR 0004).
 */
export function RuleGroups({
  rules,
  query,
  selected,
  onSelect,
  summaryOf = () => undefined,
  shownGroups = ["claude", "agent", "build"]
}: {
  rules: readonly RuleItem[]
  query: string
  selected: RuleItem | undefined
  onSelect: (rule: RuleItem) => void
  /** An agent rule's inclusion in short (#75); none for the rest. */
  summaryOf?: (rule: RuleItem) => string | undefined
  /** The groups shown; the Welcome window has no build prompts (#80). */
  shownGroups?: readonly RuleItem["group"][]
}) {
  const filtering = query.trim() !== ""
  const shown = rules.filter((r) => ruleMatches(r, query))
  if (filtering && shown.length === 0) return <p style={note}>{t("library.filter.none", { query: query.trim() })}</p>
  const groups: ReadonlyArray<{ group: RuleItem["group"]; title: MessageKey; empty?: MessageKey }> = [
    { group: "claude", title: "library.rules.claude", empty: "library.rules.claude.empty" },
    { group: "agent", title: "library.rules.agent", empty: "library.rules.agent.empty" },
    { group: "build", title: "library.rules.build" }
  ]
  return groups.map(({ group, title, empty }) => {
    if (!shownGroups.includes(group)) return null
    const items = shown.filter((r) => r.group === group)
    if (items.length === 0 && filtering) return null
    return (
      <ItemGroup key={group} title={t(title)} notes={items.length === 0 && empty !== undefined ? [t(empty)] : []}>
        {items.map((rule) => (
          <ItemRow
            key={`${rule.scope}:${rule.path}`}
            active={sameRule(selected, rule)}
            onSelect={() => onSelect(rule)}
            title={ruleTitle(rule)}
            {...(rule.group === "build"
              ? { tags: [buildState(rule)], ...(rule.state === "customized" ? { detail: rule.path } : {}) }
              : {
                  tags: [rule.scope === "global" ? t("library.scope.global") : undefined, summaryOf(rule)].filter(
                    (tag): tag is string => tag !== undefined
                  ),
                  detail: shownPath(rule.scope, rule.path)
                })}
          />
        ))}
      </ItemGroup>
    )
  })
}

const skillGroups: ReadonlyArray<{ scope: SkillScope; title: MessageKey; empty: MessageKey }> = [
  { scope: "project", title: "library.skills.project", empty: "library.skills.project.empty" },
  { scope: "global", title: "library.skills.global", empty: "library.skills.global.empty" },
  { scope: "plugin", title: "library.skills.plugin", empty: "library.skills.plugin.empty" }
]

/** The Skills tab (#72): Project, Global and Plugins, each skill with its description; a plugin's is read-only. */
export function SkillGroups({
  skills,
  query,
  selected,
  onSelect,
  summaryOf = () => undefined,
  scopes = ["project", "global", "plugin"]
}: {
  skills: readonly SkillItem[]
  query: string
  selected: SkillItem | undefined
  onSelect: (skill: SkillItem) => void
  /** A skill's inclusion in short (#78), once read. */
  summaryOf?: (skill: SkillItem) => string | undefined
  /** The groups shown; the Welcome window has no project skills (#80). */
  scopes?: readonly SkillScope[]
}) {
  const filtering = query.trim() !== ""
  const shown = skills.filter((s) => skillMatches(s, query))
  if (filtering && shown.length === 0) return <p style={note}>{t("library.filter.none", { query: query.trim() })}</p>
  return skillGroups.map(({ scope, title, empty }) => {
    if (!scopes.includes(scope)) return null
    const items = shown.filter((s) => s.scope === scope)
    if (items.length === 0 && filtering) return null
    return (
      <ItemGroup key={scope} title={t(title)} notes={items.length === 0 ? [t(empty)] : []}>
        {items.map((skill) => (
          <ItemRow
            key={skill.path}
            active={sameSkill(selected, skill)}
            onSelect={() => onSelect(skill)}
            title={skillName(skill)}
            tags={[
              ...(skill.kind === "command" ? [t("library.skills.command")] : []),
              ...(skill.readOnly ? [t("library.skills.readOnly")] : []),
              ...[summaryOf(skill)].filter((s): s is string => s !== undefined)
            ]}
            detail={skill.description ?? t("library.skills.noDescription")}
          />
        ))}
      </ItemGroup>
    )
  })
}

/** A rule in Preview: Claude Code's say it always loads them; a build prompt says Default (engine) or Customized. */
export function RulePreview({ project, rule }: { project: string | null; rule: RuleItem }) {
  const { data, error } = useRuleDocument(project, rule.scope, rule.path)
  const label = rule.group === "claude" ? t("library.rules.claude") : rule.group === "build" ? buildState(rule) : undefined
  return (
    <FilePreview path={rule.group === "build" && rule.state === "default" ? undefined : shownPath(rule.scope, rule.path)} label={label}>
      <Body content={data?.content} error={error} />
    </FilePreview>
  )
}

/** A global knowledge document in the Welcome window's Preview (#80), read-only: it has no project to edit in. */
export function KnowledgePreview({ item }: { item: KnowledgeItem }) {
  const { data, error } = useKnowledgeDocument(null, item.scope, item.path)
  return (
    <FilePreview path={shownPath(item.scope, `${GLOBAL_KNOWLEDGE}/${item.path}`)} label={undefined}>
      <Body content={data?.content} error={error} />
    </FilePreview>
  )
}

/** The global knowledge folder under the home folder, as the engine's `GLOBAL_KNOWLEDGE`. */
export const GLOBAL_KNOWLEDGE = ".specwright/knowledge"

/** A skill in Preview, read-only. */
export function SkillPreview({ project, skill }: { project: string | null; skill: SkillItem }) {
  const { data, error } = useSkillDocument(project, skill.scope, skill.path)
  return (
    <FilePreview
      path={shownPath(skill.scope === "project" ? "project" : "global", skill.path)}
      label={skill.readOnly ? t("library.skills.readOnly") : undefined}
    >
      <Body content={data?.content} error={error} />
    </FilePreview>
  )
}

function FilePreview({ path, label, children }: { path: string | undefined; label: string | undefined; children: ReactNode }) {
  return (
    <section aria-label={t("library.preview")} style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 880 }}>
      {path === undefined ? null : <p style={{ margin: 0, fontSize: 12, color: colors.textSubtle, fontFamily: fonts.mono }}>{path}</p>}
      {label === undefined ? null : <span style={badge}>{label}</span>}
      {children}
    </section>
  )
}

function Body({ content, error }: { content: string | undefined; error: unknown }) {
  if (error)
    return (
      <p role="alert" style={note}>
        {reasonOf(error)}
      </p>
    )
  if (content === undefined) return <p style={note}>{t("library.loading")}</p>
  return <Markdown text={content} />
}
