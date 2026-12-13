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
import { Markdown } from "../artifacts/Markdown"
import { useInclusion, useKnowledge, useKnowledgeDocument, useRules, useSetInclusion, useSkills } from "../data/library"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { colors, fonts, radius, target } from "../theme/tokens"
import { InclusionControl, InclusionFooter, inclusionSummary } from "./inclusion"
import { badge, groupHeading, ItemGroup, ItemRow, note } from "./parts"
import { RuleGroups, RulePreview, SkillGroups, SkillPreview } from "./RulesAndSkills"

type LibraryTab = "knowledge" | "rules" | "skills"

const tabLabel: Record<LibraryTab, MessageKey> = {
  knowledge: "library.tab.knowledge",
  rules: "library.tab.rules",
  skills: "library.tab.skills"
}

const scopeLabel: Record<LibraryScope, MessageKey> = { project: "library.scope.project", global: "library.scope.global" }

/** What Preview shows: one item of one tab. */
type Selected =
  | { readonly tab: "knowledge"; readonly item: KnowledgeItem }
  | { readonly tab: "rules"; readonly item: RuleItem }
  | { readonly tab: "skills"; readonly item: SkillItem }

/**
 * The Library screen (spec #70, tickets #71 and #72): tabs Knowledge, Rules and Skills with their
 * counts, a filter, each tab's groups, and the selected item in Preview (an ADR with its status,
 * Cited by and glossary terms). Each document and agent rule has an Inclusion (#75): its summary
 * in the list, its control beside Preview, and the footer's counts and per-role token estimate.
 */
export function Library() {
  const project = useProject()
  const knowledge = useKnowledge(project)
  const rules = useRules(project)
  const skills = useSkills(project)
  const [tab, setTab] = useState<LibraryTab>("knowledge")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Selected>()
  const inclusion = useInclusion(project)
  const save = useSetInclusion(project)
  const inclusionOf = (tab: InclusionTab, scope: LibraryScope, path: string): Inclusion | undefined =>
    inclusion.data?.items.find((i) => i.tab === tab && i.scope === scope && i.path === path)?.inclusion
  const summaryOf = (tab: InclusionTab, scope: LibraryScope, path: string) => {
    const set = inclusionOf(tab, scope, path)
    return set === undefined ? undefined : inclusionSummary(set)
  }

  const counts: Record<LibraryTab, number> = {
    knowledge: knowledge.data?.items.length ?? 0,
    rules: rules.data?.length ?? 0,
    skills: skills.data?.length ?? 0
  }
  const shown = selected?.tab === tab ? selected : undefined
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
                  <RuleGroups
                    rules={data}
                    query={query}
                    selected={shown?.tab === "rules" ? shown.item : undefined}
                    onSelect={(item) => setSelected({ tab: "rules", item })}
                    summaryOf={(rule) => (rule.group === "agent" ? summaryOf("rules", rule.scope, rule.path) : undefined)}
                  />
                )}
              </Loaded>
            ) : (
              <Loaded query={skills}>
                {(data) => (
                  <SkillGroups
                    skills={data}
                    query={query}
                    selected={shown?.tab === "skills" ? shown.item : undefined}
                    onSelect={(item) => setSelected({ tab: "skills", item })}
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
          {shown === undefined ? (
            <p style={note}>{t("library.preview.none")}</p>
          ) : shown.tab === "knowledge" ? (
            <Preview key={`${shown.item.scope}:${shown.item.path}`} project={project} item={shown.item} />
          ) : shown.tab === "rules" ? (
            <RulePreview key={`${shown.item.scope}:${shown.item.path}`} project={project} rule={shown.item} />
          ) : (
            <SkillPreview key={`${shown.item.scope}:${shown.item.path}`} project={project} skill={shown.item} />
          )}
        </main>
      </div>
      {inclusion.data === undefined ? null : <InclusionFooter view={inclusion.data} />}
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
  query,
  selected,
  onSelect,
  summaryOf
}: {
  knowledge: KnowledgeList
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
  return (["project", "global"] as const).map((scope) => {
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

function Preview({ project, item }: { project: string; item: KnowledgeItem }) {
  const { data, error } = useKnowledgeDocument(project, item.scope, item.path)
  let body: ReactNode
  if (error) {
    body = (
      <p role="alert" style={note}>
        {reasonOf(error)}
      </p>
    )
  } else if (data === undefined) {
    body = <p style={note}>{t("library.loading")}</p>
  } else {
    body = (
      <>
        {data.adr ? <AdrMetadata adr={data.adr} /> : null}
        <Markdown text={data.content} />
      </>
    )
  }
  return (
    <section aria-label={t("library.preview")} style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 880 }}>
      <p style={{ margin: 0, fontSize: 12, color: colors.textSubtle, fontFamily: fonts.mono }}>{item.path}</p>
      {body}
    </section>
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
