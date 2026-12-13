import { type CSSProperties, type ReactNode, useState } from "react"
import type {
  Inclusion,
  InclusionTab,
  KnowledgeDocument,
  KnowledgeItem,
  KnowledgeList,
  LibraryScope,
  RuleItem,
  SkillItem
} from "../../shared/bridge"
import { useNewSession } from "../chat/newSession"
import {
  knowledgeDocumentKey,
  ruleDocumentKey,
  useInclusion,
  useKnowledge,
  useKnowledgeDocument,
  useLibraryChanges,
  useRuleDocument,
  useRules,
  useSetInclusion,
  useSetSkillInclusion,
  useSkillInclusion,
  useSkills
} from "../data/library"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { CustomizedPrompt, DefaultPrompt } from "./BuildPrompts"
import { DocumentEditor } from "./DocumentEditor"
import { InclusionControl, InclusionFooter, inclusionSummary, SkillInclusionControl, skillSummary } from "./inclusion"
import { NewDialog } from "./NewDialog"
import { badge, groupHeading, ItemGroup, ItemRow, note } from "./parts"
import { RolesImport } from "./RolesImport"
import { GLOBAL_KNOWLEDGE, KnowledgePreview, RuleGroups, RulePreview, SkillGroups, SkillPreview, shownPath } from "./RulesAndSkills"

type LibraryTab = "knowledge" | "rules" | "skills"
type BuildRule = Extract<RuleItem, { group: "build" }>

const tabLabel: Record<LibraryTab, MessageKey> = {
  knowledge: "library.tab.knowledge",
  rules: "library.tab.rules",
  skills: "library.tab.skills"
}

const scopeLabel: Record<LibraryScope, MessageKey> = { project: "library.scope.project", global: "library.scope.global" }

/** What Preview shows: one item of one tab; `edit` opens it in Edit (an item "New" just created). */
type Selected = (
  | { readonly tab: "knowledge"; readonly item: KnowledgeItem }
  | { readonly tab: "rules"; readonly item: RuleItem }
  | { readonly tab: "skills"; readonly item: SkillItem }
) & { readonly edit?: boolean }

/**
 * The Library screen (spec #70, tickets #71 and #72): tabs Knowledge, Rules and Skills with their
 * counts, a filter, each tab's groups, and the selected item in Preview (an ADR with its status,
 * Cited by and glossary terms). Each document and agent rule has an Inclusion (#75): its summary
 * in the list, its control beside Preview, and the footer's counts and per-role token estimate.
 * Each skill is included in the project or not, and for which roles (#78), never edited.
 * Documents and rules are edited in place, created with "New" and deleted after a confirmation
 * (#73); skills and the engine's default prompts only previewed. A change outside the app reads
 * the Library again at once.
 */
/** The build prompt as the list reads it now, or the one held when the list has none. */
function currentBuildRule(rules: readonly RuleItem[] | undefined, held: BuildRule): BuildRule {
  return rules?.find((r): r is BuildRule => r.group === "build" && r.prompt === held.prompt) ?? held
}

export function Library() {
  return <LibraryView project={useProject()} />
}

/**
 * The Welcome window's Library (#80; brief §7): only the user's global items, read-only, with
 * their inclusion for sessions without a project. No project groups, no build prompts, no "New".
 */
export function WelcomeLibrary() {
  return <LibraryView project={null} />
}

function LibraryView({ project }: { project: string | null }) {
  const knowledge = useKnowledge(project)
  const rules = useRules(project)
  const skills = useSkills(project)
  const [tab, setTab] = useState<LibraryTab>("knowledge")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Selected>()
  const [creating, setCreating] = useState(false)
  useLibraryChanges(project)
  const inclusion = useInclusion(project)
  const save = useSetInclusion(project)
  const inclusionOf = (tab: InclusionTab, scope: LibraryScope, path: string): Inclusion | undefined =>
    inclusion.data?.items.find((i) => i.tab === tab && i.scope === scope && i.path === path)?.inclusion
  const summaryOf = (tab: InclusionTab, scope: LibraryScope, path: string) => {
    const set = inclusionOf(tab, scope, path)
    return set === undefined ? undefined : inclusionSummary(set)
  }
  const skillInclusion = useSkillInclusion(project)
  const saveSkill = useSetSkillInclusion(project)
  const skillInclusionOf = (skill: SkillItem) =>
    skillInclusion.data?.find((i) => i.scope === skill.scope && i.path === skill.path)?.inclusion

  const counts: Record<LibraryTab, number> = {
    knowledge: knowledge.data?.items.length ?? 0,
    rules: rules.data?.length ?? 0,
    skills: skills.data?.length ?? 0
  }
  const picked = selected?.tab === tab ? selected : undefined
  // A build prompt is followed by its role as the list reads it again: Customize and Revert change its file (#74).
  const shown: Selected | undefined =
    picked?.tab === "rules" && picked.item.group === "build" ? { ...picked, item: currentBuildRule(rules.data, picked.item) } : picked
  const controlled =
    shown?.tab === "knowledge" || (shown?.tab === "rules" && shown.item.group === "agent")
      ? { tab: shown.tab, scope: shown.item.scope as LibraryScope, path: shown.item.path }
      : undefined
  const controlledInclusion = controlled && inclusionOf(controlled.tab, controlled.scope, controlled.path)
  const saveError =
    save.error &&
    save.variables?.tab === controlled?.tab &&
    save.variables?.scope === controlled?.scope &&
    save.variables?.path === controlled?.path
      ? reasonOf(save.error)
      : undefined
  const shownSkill = shown?.tab === "skills" ? shown.item : undefined
  const shownSkillInclusion = shownSkill && skillInclusionOf(shownSkill)
  const saveSkillError =
    saveSkill.error && saveSkill.variables?.scope === shownSkill?.scope && saveSkill.variables?.path === shownSkill?.path
      ? reasonOf(saveSkill.error)
      : undefined

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <nav aria-label={t("library.label")} style={sidebar}>
          <div role="tablist" aria-label={t("library.tabs")} style={{ display: "flex", gap: 4 }}>
            {(Object.keys(tabLabel) as LibraryTab[]).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                style={{ ...tabButton, borderBottomColor: tab === id ? colors.accent : "transparent" }}
              >
                {t(tabLabel[id], { count: counts[id] })}
              </button>
            ))}
          </div>
          {tab === "skills" || project === null ? null : (
            <button type="button" onClick={() => setCreating(true)} style={{ ...secondaryButton(), alignSelf: "flex-start" }}>
              {t("library.new")}
            </button>
          )}
          <input
            type="search"
            aria-label={t("library.filter")}
            placeholder={t("library.filter")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={filterInput}
          />
          <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {tab === "knowledge" ? (
              <Loaded query={knowledge}>
                {(data) => (
                  <KnowledgeGroups
                    knowledge={data}
                    scopes={project === null ? ["global"] : ["project", "global"]}
                    query={query}
                    selected={shown?.tab === "knowledge" ? shown.item : undefined}
                    onSelect={(item) => setSelected({ tab: "knowledge", item })}
                    summaryOf={(item) => summaryOf("knowledge", item.scope, item.path)}
                  />
                )}
              </Loaded>
            ) : tab === "rules" ? (
              <Loaded query={rules}>
                {(data) => (
                  <>
                    {project === null ? null : <RolesImport project={project} />}
                    <RuleGroups
                      rules={data}
                      shownGroups={project === null ? ["claude", "agent"] : ["claude", "agent", "build"]}
                      query={query}
                      selected={shown?.tab === "rules" ? shown.item : undefined}
                      onSelect={(item) => setSelected({ tab: "rules", item })}
                      summaryOf={(rule) => (rule.group === "agent" ? summaryOf("rules", rule.scope, rule.path) : undefined)}
                    />
                  </>
                )}
              </Loaded>
            ) : (
              <Loaded query={skills}>
                {(data) => (
                  <SkillGroups
                    skills={data}
                    scopes={project === null ? ["global", "plugin"] : ["project", "global", "plugin"]}
                    query={query}
                    selected={shown?.tab === "skills" ? shown.item : undefined}
                    onSelect={(item) => setSelected({ tab: "skills", item })}
                    summaryOf={(skill) => {
                      const set = skillInclusionOf(skill)
                      return set === undefined ? undefined : skillSummary(set)
                    }}
                  />
                )}
              </Loaded>
            )}
          </div>
        </nav>
        <main style={{ flex: 1, minWidth: 0, overflow: "auto", padding: "24px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
          {controlled === undefined || controlledInclusion === undefined ? null : (
            <InclusionControl
              key={`${controlled.tab}:${controlled.scope}:${controlled.path}`}
              inclusion={controlledInclusion}
              onChange={(next) => save.mutate({ ...controlled, inclusion: next })}
              error={saveError}
            />
          )}
          {shownSkill === undefined || shownSkillInclusion === undefined ? null : (
            <SkillInclusionControl
              key={`skill:${shownSkill.scope}:${shownSkill.path}`}
              inclusion={shownSkillInclusion}
              fromRepo={shownSkill.scope === "project"}
              onChange={(next) => saveSkill.mutate({ scope: shownSkill.scope, path: shownSkill.path, inclusion: next })}
              error={saveSkillError}
            />
          )}
          {shown === undefined ? (
            <p style={note}>{t("library.preview.none")}</p>
          ) : shown.tab === "skills" ? (
            <SkillPreview key={`${shown.item.scope}:${shown.item.path}`} project={project} skill={shown.item} />
          ) : project === null ? (
            // The Welcome window previews its global items; it has no project to edit them in (#80).
            shown.tab === "knowledge" ? (
              <KnowledgePreview key={`${shown.item.scope}:${shown.item.path}`} item={shown.item} />
            ) : (
              <RulePreview key={`${shown.item.scope}:${shown.item.path}`} project={null} rule={shown.item} />
            )
          ) : shown.tab === "knowledge" ? (
            <KnowledgePane
              key={`${shown.item.scope}:${shown.item.path}`}
              project={project}
              item={shown.item}
              startInEdit={shown.edit === true}
              onDeleted={() => setSelected(undefined)}
            />
          ) : shown.tab === "rules" ? (
            shown.item.group === "build" ? (
              shown.item.state === "default" ? (
                <DefaultPrompt
                  key={`${shown.item.scope}:${shown.item.path}`}
                  project={project}
                  rule={shown.item}
                  onCustomized={() => setSelected({ tab: "rules", item: shown.item, edit: true })}
                />
              ) : (
                <CustomizedPrompt
                  key={`${shown.item.scope}:${shown.item.path}`}
                  project={project}
                  rule={shown.item}
                  startInEdit={shown.edit === true}
                  onReverted={() => setSelected({ tab: "rules", item: shown.item })}
                />
              )
            ) : (
              <RuleEditor
                key={`${shown.item.scope}:${shown.item.path}`}
                project={project}
                rule={shown.item}
                startInEdit={shown.edit === true}
                onDeleted={() => setSelected(undefined)}
              />
            )
          ) : null}
        </main>
      </div>
      {inclusion.data === undefined ? null : <InclusionFooter view={inclusion.data} />}
      {creating ? (
        <NewDialog
          kind={tab === "rules" ? "rule" : "doc"}
          onCancel={() => setCreating(false)}
          onCreated={(created, name) => {
            setCreating(false)
            setTab(created.tab)
            setSelected(
              created.tab === "knowledge"
                ? { tab: "knowledge", item: { scope: created.scope, kind: "doc", path: created.path, title: name }, edit: true }
                : { tab: "rules", item: { group: "agent", scope: created.scope, path: created.path, title: name }, edit: true }
            )
          }}
        />
      ) : null}
    </div>
  )
}

/** A tab's list once read: the reason when it couldn't be, "Reading…" until it is. */
function Loaded<T>({ query, children }: { query: { data: T | undefined; error: unknown }; children: (data: T) => ReactNode }) {
  if (query.error)
    return (
      <p role="alert" style={note}>
        {reasonOf(query.error)}
      </p>
    )
  if (query.data === undefined) return <p style={note}>{t("library.loading")}</p>
  return children(query.data)
}

const matches = (item: KnowledgeItem, query: string) => {
  const q = query.trim().toLowerCase()
  return q === "" || item.title.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)
}

function KnowledgeGroups({
  knowledge,
  scopes,
  query,
  selected,
  onSelect,
  summaryOf
}: {
  knowledge: KnowledgeList
  /** The groups shown; the Welcome window has no project (#80). */
  scopes: readonly LibraryScope[]
  query: string
  selected: KnowledgeItem | undefined
  onSelect: (item: KnowledgeItem) => void
  summaryOf: (item: KnowledgeItem) => string | undefined
}) {
  const filtering = query.trim() !== ""
  const shown = knowledge.items.filter((item) => matches(item, query))
  if (filtering && shown.length === 0) return <p style={note}>{t("library.filter.none", { query: query.trim() })}</p>
  const { looked } = knowledge
  const empties: Record<LibraryScope, string[]> = {
    project: filtering
      ? []
      : [
          ...(looked.adr.found ? [] : [t("library.knowledge.noAdr", { path: looked.adr.path })]),
          ...(looked.glossary.found ? [] : [t("library.knowledge.noGlossary", { path: looked.glossary.path })]),
          ...(looked.knowledge.found ? [] : [t("library.knowledge.noDocs", { paths: looked.knowledge.paths.join(", ") })])
        ],
    global: filtering ? [] : [t("library.knowledge.noGlobal", { path: looked.global })]
  }
  return scopes.map((scope) => {
    const items = shown.filter((i) => i.scope === scope)
    const notes = scope === "global" && items.length > 0 ? [] : empties[scope]
    if (items.length === 0 && notes.length === 0) return null
    return (
      <ItemGroup key={scope} title={t(scopeLabel[scope])} notes={notes}>
        {items.map((item) => {
          const summary = summaryOf(item)
          return (
            <ItemRow
              key={item.path}
              active={selected?.scope === item.scope && selected.path === item.path}
              onSelect={() => onSelect(item)}
              title={item.title}
              tags={summary === undefined ? [] : [summary]}
              detail={item.path}
            />
          )
        })}
      </ItemGroup>
    )
  })
}

/** A knowledge document, editable in place; an ADR with its metadata and "Elaborate with /grill-with-docs". */
function KnowledgePane({
  project,
  item,
  startInEdit,
  onDeleted
}: {
  project: string
  item: KnowledgeItem
  startInEdit: boolean
  onDeleted: () => void
}) {
  const read = useKnowledgeDocument(project, item.scope, item.path)
  const newSession = useNewSession()
  const [notice, setNotice] = useState<string>()
  // A new session with the ADR as a chip and the command typed, not sent (#73).
  const elaborate = async () =>
    setNotice(await newSession("/grill-with-docs ", [{ chip: { kind: "adr", path: item.path }, label: item.path }]))
  return (
    <DocumentEditor
      target={{ tab: "knowledge", scope: item.scope, path: item.path }}
      shownPath={item.scope === "global" ? shownPath("global", `${GLOBAL_KNOWLEDGE}/${item.path}`) : item.path}
      queryKey={knowledgeDocumentKey(project, item.scope, item.path)}
      read={read}
      startInEdit={startInEdit}
      deletable
      onDeleted={onDeleted}
      header={
        <>
          {read.data?.adr ? <AdrMetadata adr={read.data.adr} /> : null}
          {notice === undefined ? null : (
            <p role="alert" style={note}>
              {notice}
            </p>
          )}
        </>
      }
      actions={
        item.kind === "adr" ? (
          <button type="button" onClick={() => void elaborate()} style={secondaryButton()}>
            {t("library.adr.elaborate")}
          </button>
        ) : null
      }
    />
  )
}

/** A Claude-loaded rule or an agent rule, editable in place. */
function RuleEditor({
  project,
  rule,
  startInEdit,
  onDeleted
}: {
  project: string
  rule: RuleItem
  startInEdit: boolean
  onDeleted: () => void
}) {
  const read = useRuleDocument(project, rule.scope, rule.path)
  const label = rule.group === "claude" ? t("library.rules.claude") : undefined
  return (
    <DocumentEditor
      target={{ tab: "rules", scope: rule.scope, path: rule.path }}
      shownPath={shownPath(rule.scope, rule.path)}
      queryKey={ruleDocumentKey(project, rule.scope, rule.path)}
      read={read}
      startInEdit={startInEdit}
      deletable
      onDeleted={onDeleted}
      header={label === undefined ? null : <span style={{ ...badge, alignSelf: "flex-start" }}>{label}</span>}
    />
  )
}

function AdrMetadata({ adr }: { adr: NonNullable<KnowledgeDocument["adr"]> }) {
  const { status, citedBy, terms } = adr
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 12, borderBottom: `1px solid ${colors.border}` }}>
      {status === undefined ? null : <span style={badge}>{t("library.adr.status", { status })}</span>}
      <Metadata title={t("library.adr.citedBy")}>
        {!citedBy.ok ? (
          <p style={note}>{t("library.adr.citedBy.unreadable", { reason: citedBy.reason })}</p>
        ) : citedBy.items.length === 0 ? (
          <p style={note}>{t("library.adr.citedBy.none")}</p>
        ) : (
          <ul aria-label={t("library.adr.citedBy")} style={list}>
            {citedBy.items.map((c) => (
              <li key={c.number}>{t("library.adr.citation", { number: c.number, title: c.title })}</li>
            ))}
          </ul>
        )}
      </Metadata>
      <Metadata title={t("library.adr.terms")}>
        {terms.length === 0 ? (
          <p style={note}>{t("library.adr.terms.none")}</p>
        ) : (
          <ul aria-label={t("library.adr.terms")} style={{ ...list, flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {terms.map((term) => (
              <li key={term} style={badge}>
                {term}
              </li>
            ))}
          </ul>
        )}
      </Metadata>
    </div>
  )
}

function Metadata({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <h3 style={groupHeading}>{title}</h3>
      {children}
    </div>
  )
}

const sidebar: CSSProperties = {
  width: 300,
  flex: "0 0 auto",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  padding: 12,
  overflow: "auto",
  borderRight: `1px solid ${colors.border}`
}

const tabButton: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  background: "transparent",
  border: "none",
  borderBottom: "2px solid transparent",
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 13,
  cursor: "pointer"
}

const filterInput: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  background: colors.surface,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control,
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 13
}

const list: CSSProperties = { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }
