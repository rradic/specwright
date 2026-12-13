import { type CSSProperties, type ReactNode, useState } from "react"
import type { KnowledgeDocument, KnowledgeItem, KnowledgeList, LibraryScope } from "../../shared/bridge"
import { Markdown } from "../artifacts/Markdown"
import { useKnowledge, useKnowledgeDocument } from "../data/library"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { colors, fonts, radius, target } from "../theme/tokens"

type LibraryTab = "knowledge" | "rules" | "skills"

const tabLabel: Record<LibraryTab, MessageKey> = {
  knowledge: "library.tab.knowledge",
  rules: "library.tab.rules",
  skills: "library.tab.skills"
}

const scopeLabel: Record<LibraryScope, MessageKey> = { project: "library.scope.project", global: "library.scope.global" }

/**
 * The Library screen (spec #70, ticket #71): tabs Knowledge, Rules and Skills with their counts,
 * a filter, the items grouped by Project and Global, and the selected one in Preview with an ADR's
 * status, Cited by and glossary terms. Read-only; Rules and Skills fill in with Library 02.
 */
export function Library() {
  const project = useProject()
  const { data, error } = useKnowledge(project)
  const [tab, setTab] = useState<LibraryTab>("knowledge")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<KnowledgeItem>()

  const counts: Record<LibraryTab, number> = { knowledge: data?.items.length ?? 0, rules: 0, skills: 0 }

  return (
    <div style={{ display: "flex", height: "100%", minHeight: 0 }}>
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
          {tab !== "knowledge" ? (
            <p style={note}>{t(tab === "rules" ? "library.rules.empty" : "library.skills.empty")}</p>
          ) : error ? (
            <p role="alert" style={note}>
              {reasonOf(error)}
            </p>
          ) : data === undefined ? (
            <p style={note}>{t("library.loading")}</p>
          ) : (
            <KnowledgeGroups knowledge={data} query={query} selected={selected} onSelect={setSelected} />
          )}
        </div>
      </nav>
      <main style={{ flex: 1, minWidth: 0, overflow: "auto", padding: "24px 32px" }}>
        {tab === "knowledge" && selected !== undefined ? (
          <Preview key={`${selected.scope}:${selected.path}`} project={project} item={selected} />
        ) : (
          <p style={note}>{t("library.preview.none")}</p>
        )}
      </main>
    </div>
  )
}

const matches = (item: KnowledgeItem, query: string) => {
  const q = query.trim().toLowerCase()
  return q === "" || item.title.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)
}

function KnowledgeGroups({
  knowledge,
  query,
  selected,
  onSelect
}: {
  knowledge: KnowledgeList
  query: string
  selected: KnowledgeItem | undefined
  onSelect: (item: KnowledgeItem) => void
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
      <section key={scope} aria-label={t(scopeLabel[scope])} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <h2 style={groupHeading}>{t(scopeLabel[scope])}</h2>
        {items.map((item) => {
          const active = selected?.scope === item.scope && selected.path === item.path
          return (
            <button
              key={item.path}
              type="button"
              aria-current={active ? "true" : undefined}
              onClick={() => onSelect(item)}
              style={{
                ...row,
                background: active ? colors.raised : "transparent",
                borderLeftColor: active ? colors.accent : "transparent"
              }}
            >
              <span style={{ fontSize: 13, color: colors.text }}>{item.title}</span>
              <span style={{ fontSize: 11.5, color: colors.textSubtle, fontFamily: fonts.mono }}>{item.path}</span>
            </button>
          )
        })}
        {notes.map((text) => (
          <p key={text} style={note}>
            {text}
          </p>
        ))}
      </section>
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

const row: CSSProperties = {
  minHeight: target,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  padding: "6px 8px",
  border: "none",
  borderLeft: "2px solid transparent",
  borderRadius: radius.control,
  textAlign: "left",
  cursor: "pointer",
  fontFamily: fonts.sans
}

const groupHeading: CSSProperties = {
  margin: "4px 0",
  fontSize: 11.5,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: 0.4,
  color: colors.textSubtle
}

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted, lineHeight: 1.5 }

/** A neutral badge: an ADR's status is no ticket state, so it takes no status colour (CODING_STANDARDS, Screens 1). */
const badge: CSSProperties = {
  alignSelf: "flex-start",
  padding: "2px 8px",
  border: `1px solid ${colors.border}`,
  borderRadius: 999,
  fontSize: 12,
  color: colors.text
}

const list: CSSProperties = { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }
