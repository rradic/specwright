import { useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, type ReactNode, useState } from "react"
import {
  CLAUDE_CODE_AGENT,
  type RecentProject,
  type SessionDeleteRefusal,
  type SessionFacetChoice,
  type SessionHistory,
  type SessionScope,
  type SessionSummary,
  type SnippetPart
} from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { primaryButton } from "../chat/Chat"
import { useNewSession } from "../chat/newSession"
import { TakeOverActions } from "../chat/TakeOverActions"
import { chatSessionsKey, sessionHistoryKey, useChatSession, useSessionHistory } from "../data/chat"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { useRecentProjects } from "../projects/useRecentProjects"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { changeTabs } from "../shell/changeTabs"
import { colors, fonts, radius, target } from "../theme/tokens"
import { Buttons, Dialog } from "../ui/Dialog"
import { useUiStore } from "../ui/store"
import { groupByDate } from "./groups"

const SCOPES: readonly { readonly scope: SessionScope; readonly label: MessageKey }[] = [
  { scope: "all", label: "sessions.filter.all" },
  { scope: "project", label: "sessions.filter.project" },
  { scope: "none", label: "sessions.filter.none" },
  { scope: "skills", label: "sessions.filter.skills" }
]

const time = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** A project's name as the recents know it, else its folder's name. */
const nameOf = (path: string, recents: readonly RecentProject[] | undefined) =>
  recents?.find((r) => r.path === path)?.name ?? path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

/** An agent's name; an agent this build does not know shows its id. */
const agentName = (agent: string) => (agent === CLAUDE_CODE_AGENT ? t("sessions.agent.claude-code") : agent)

/** A session's title as its card shows it. */
const titleOf = (summary: SessionSummary) => (summary.session.title === "" ? t("chat.untitled") : summary.session.title)

/** A file name for a session's export: its title, without the characters a file name cannot hold. */
const exportName = (summary: SessionSummary) =>
  `${summary.session.title.trim() === "" ? "session" : summary.session.title.trim().replace(/[\\/:*?"<>|]/g, "-")}.md`

/** A refusal to delete, with the card it was for. */
interface Refused {
  readonly refusal: SessionDeleteRefusal
  readonly summary: SessionSummary
}

const facetName = (label: string, count: number) =>
  count === 1 ? t("sessions.facet.option.one", { label }) : t("sessions.facet.option", { label, count })

/**
 * The Sessions screen (spec #70, ticket #81): every session as a history, grouped by date, under the
 * filters All projects / This project / No project / Skills and facets by project, spec, agent (and
 * skill under Skills), searched by what was said (#82). A session of this project opens in its tab;
 * one of another project, or of none, opens in its own window; a search hit opens at its block. Workers are not sessions: their output stays on the Build screen.
 * Sessions selected are deleted after a confirmation; one in a turn or with a take-over worktree is
 * refused, a take-over offering Hand back and Discard take-over. Each card exports as Markdown (#83).
 */
export function Sessions() {
  const bridge = useBridge()
  const client = useQueryClient()
  const project = useProject()
  const recents = useRecentProjects()
  const start = useNewSession()
  const [scope, setScope] = useState<SessionScope>("all")
  const [facets, setFacets] = useState<SessionFacetChoice>({})
  const [search, setSearch] = useState("")
  const [notice, setNotice] = useState<string>()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [refused, setRefused] = useState<readonly Refused[]>([])
  const words = search.trim()
  const { data, error } = useSessionHistory({
    scope,
    project,
    ...(Object.keys(facets).length === 0 ? {} : { facets }),
    ...(words === "" ? {} : { search: words })
  })

  const choose = (next: SessionScope) => {
    setScope(next)
    setFacets({})
  }
  /** Chooses a facet's value, or clears it when it is the one chosen. */
  const toggle = <K extends keyof SessionFacetChoice>(facet: K, value: SessionFacetChoice[K], chosen: boolean) =>
    setFacets(({ [facet]: _, ...rest }) => (chosen ? rest : { ...rest, [facet]: value }))
  /** Opens the session, at its search hit's block when it has one (#82). */
  const open = (summary: SessionSummary) => {
    setNotice(undefined)
    const { id, project: owner } = summary.session
    const seq = summary.hit?.seq
    const to = seq === undefined ? { session: id } : { session: id, seq }
    if (owner === project)
      void changeTabs(bridge, project, (ui) => {
        ui.revealBlock(to)
        ui.openTab({ kind: "session", ref: id })
      }).then((e) => setNotice(e === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(e) })))
    else bridge.openSession(to).catch((e: unknown) => setNotice(t("sessions.notOpened", { reason: reasonOf(e) })))
  }

  /** The sessions selected that the list shows: a filter never deletes what it hides. */
  const chosen = (data?.sessions ?? []).filter((summary) => selected.has(summary.session.id))
  const select = (id: string, on: boolean) =>
    setSelected((was) => {
      const next = new Set(was)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const remove = async () => {
    setDeleting(true)
    setNotice(undefined)
    try {
      const { deleted, refused: kept } = await bridge.deleteSessions(chosen.map((summary) => summary.session.id))
      setSelected((was) => new Set([...was].filter((id) => !deleted.includes(id))))
      setRefused(kept.flatMap((refusal) => chosen.filter((s) => s.session.id === refusal.session).map((summary) => ({ refusal, summary }))))
      // A deleted session's tab in this window closes with it.
      const open = useUiStore.getState().tabs.filter((tab) => tab.kind === "session" && deleted.includes(tab.ref))
      if (open.length > 0)
        void changeTabs(bridge, project, (ui) => {
          for (const tab of open) ui.closeTab(tab)
        })
    } catch (e) {
      setNotice(t("sessions.delete.failed", { reason: reasonOf(e) }))
    } finally {
      setDeleting(false)
      setConfirming(false)
      void client.invalidateQueries({ queryKey: sessionHistoryKey() })
      void client.invalidateQueries({ queryKey: chatSessionsKey(project) })
      void client.invalidateQueries({ queryKey: chatSessionsKey(null) })
    }
  }
  /** Exports the session as Markdown to the path the save dialog gives; nothing when it is cancelled. */
  const exportSession = async (summary: SessionSummary) => {
    setNotice(undefined)
    try {
      const path = await bridge.chooseSavePath({ name: exportName(summary) })
      if (path === null) return
      await bridge.exportSession({ session: summary.session.id, path })
      setNotice(t("sessions.exported", { path }))
    } catch (e) {
      setNotice(t("sessions.exportFailed", { reason: reasonOf(e) }))
    }
  }

  let list: ReactNode
  if (error) list = <p style={note}>{t("sessions.notRead", { reason: reasonOf(error) })}</p>
  else if (data === undefined) list = <p style={note}>{t("sessions.loading")}</p>
  else if (data.sessions.length === 0)
    list = <p style={note}>{words === "" ? t("sessions.empty") : t("sessions.noHits", { search: words })}</p>
  else
    list = groupByDate(data.sessions, (s) => new Date(s.session.updated), new Date()).map(({ label, items }) => (
      <section key={label} aria-label={label} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2 style={groupHeading}>{label}</h2>
        <ul style={plainList}>
          {items.map((summary) => (
            <li key={summary.session.id}>
              <SessionCard
                summary={summary}
                recents={recents}
                onOpen={() => open(summary)}
                selected={selected.has(summary.session.id)}
                onSelect={(on) => select(summary.session.id, on)}
                onExport={() => void exportSession(summary)}
              />
            </li>
          ))}
        </ul>
      </section>
    ))

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", background: colors.canvas, color: colors.text, fontFamily: fonts.sans }}>
      <section
        aria-label={t("sessions.label")}
        style={{ flex: 1, minWidth: 0, overflow: "auto", padding: 20, display: "flex", flexDirection: "column", gap: 14 }}
      >
        <header style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600, flex: 1 }}>{t("sessions.label")}</h1>
          <button type="button" onClick={() => void start().then(setNotice)} style={primaryButton(false)}>
            {t("sessions.new")}
          </button>
        </header>
        <input
          type="search"
          aria-label={t("sessions.search")}
          placeholder={t("sessions.search.placeholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={searchBox}
        />
        <fieldset aria-label={t("sessions.filters")} style={{ display: "flex", gap: 6, border: "none", margin: 0, padding: 0 }}>
          {SCOPES.map(({ scope: s, label }) => (
            <button key={s} type="button" aria-pressed={scope === s} onClick={() => choose(s)} style={toggleButton(scope === s)}>
              {t(label)}
            </button>
          ))}
        </fieldset>
        <p style={note}>{t("sessions.workers")}</p>
        {chosen.length > 0 ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={note}>{chosen.length === 1 ? t("sessions.selected.one") : t("sessions.selected", { count: chosen.length })}</span>
            <button type="button" onClick={() => setConfirming(true)} style={secondaryButton()}>
              {chosen.length === 1 ? t("sessions.delete.one") : t("sessions.delete", { count: chosen.length })}
            </button>
          </div>
        ) : null}
        {notice ? (
          <p role="alert" style={note}>
            {notice}
          </p>
        ) : null}
        {list}
        {confirming ? (
          <Dialog
            title={chosen.length === 1 ? t("sessions.delete.title.one") : t("sessions.delete.title", { count: chosen.length })}
            onCancel={() => setConfirming(false)}
          >
            <p style={note}>{t("sessions.delete.body")}</p>
            <Buttons>
              {/* biome-ignore lint/a11y/noAutofocus: the confirmation's safe choice takes the focus. */}
              <button type="button" autoFocus onClick={() => setConfirming(false)} style={secondaryButton()}>
                {t("sessions.delete.cancel")}
              </button>
              <button type="button" disabled={deleting} onClick={() => void remove()} style={secondaryButton(deleting)}>
                {t(deleting ? "sessions.delete.working" : "sessions.delete.confirm")}
              </button>
            </Buttons>
          </Dialog>
        ) : null}
        {refused.length > 0 ? <Refusals refused={refused} onClose={() => setRefused([])} /> : null}
      </section>
      <Facets
        facets={data?.facets}
        chosen={facets}
        skills={scope === "skills"}
        recents={recents}
        onProject={(value, chosen) => toggle("project", value, chosen)}
        onSpec={(value, chosen) => toggle("spec", value, chosen)}
        onAgent={(value, chosen) => toggle("agent", value, chosen)}
        onSkill={(value, chosen) => toggle("skill", value, chosen)}
      />
    </div>
  )
}

/** Why each session was not deleted; a take-over's offers Hand back and Discard take-over, which end it. */
function Refusals({ refused, onClose }: { refused: readonly Refused[]; onClose: () => void }) {
  return (
    <Dialog title={t("sessions.refused.title")} onCancel={onClose}>
      <ul style={{ ...plainList, gap: 12 }}>
        {refused.map(({ refusal, summary }) => (
          <li key={refusal.session} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {refusal.reason === "turn" ? (
              <p style={note}>{t("sessions.refused.turn", { title: titleOf(summary) })}</p>
            ) : (
              <RefusedTakeOver summary={summary} ticket={refusal.ticket} />
            )}
          </li>
        ))}
      </ul>
      <Buttons>
        {/* biome-ignore lint/a11y/noAutofocus: closing is the dialog's only choice of its own. */}
        <button type="button" autoFocus onClick={onClose} style={secondaryButton()}>
          {t("sessions.refused.close")}
        </button>
      </Buttons>
    </Dialog>
  )
}

/** A take-over refused for deletion: the session's own Hand back and Discard take-over, then that it can go. */
function RefusedTakeOver({ summary, ticket }: { summary: SessionSummary; ticket: number }) {
  const { data } = useChatSession(summary.session.id)
  const [notice, setNotice] = useState<string>()
  const session = data?.session ?? summary.session
  const ended = session.takeoverTicket === undefined
  return (
    <>
      <p style={note}>{t("sessions.refused.takeover", { title: titleOf(summary), ticket })}</p>
      {ended ? <p style={note}>{t("sessions.refused.ended")}</p> : null}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <TakeOverActions session={session} working={data?.status.working ?? false} onNotice={setNotice} />
      </div>
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
    </>
  )
}

function SessionCard({
  summary,
  recents,
  onOpen,
  selected,
  onSelect,
  onExport
}: {
  summary: SessionSummary
  recents: readonly RecentProject[] | undefined
  onOpen: () => void
  selected: boolean
  onSelect: (on: boolean) => void
  onExport: () => void
}) {
  const { session, agent, spec, lastLine, hit } = summary
  const title = titleOf(summary)
  const recent = session.project === null ? undefined : recents?.find((r) => r.path === session.project)
  const where =
    session.project === null
      ? t("sessions.noProject")
      : recent === undefined || recent.source === "unset"
        ? nameOf(session.project, recents)
        : t("sessions.projectSource", { project: recent.name, source: t(`project.source.${recent.source}`) })
  return (
    <article aria-label={title} style={card}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {/* The label makes the whole 32 px square the checkbox's target. */}
        <label
          style={{ width: target, height: target, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
        >
          <input
            type="checkbox"
            aria-label={t("sessions.select", { title })}
            checked={selected}
            onChange={(e) => onSelect(e.target.checked)}
            style={{ width: 16, height: 16, margin: 0 }}
          />
        </label>
        <h3 style={{ margin: 0, fontSize: 14, flex: 1, minWidth: 0 }}>
          <button type="button" onClick={onOpen} style={titleButton}>
            {title}
          </button>
        </h3>
        <button type="button" aria-label={t("sessions.export.label", { title })} onClick={onExport} style={secondaryButton()}>
          {t("sessions.export")}
        </button>
      </div>
      <p style={meta}>
        <span>{where}</span>
        {spec === undefined ? null : <span>{t("sessions.spec", { number: spec })}</span>}
        <span>{agentName(agent)}</span>
        <time dateTime={session.updated}>{time.format(new Date(session.updated))}</time>
      </p>
      {hit !== undefined ? <Snippet parts={hit.snippet} /> : lastLine === "" ? null : <p style={oneLine}>{lastLine}</p>}
    </article>
  )
}

/** Where a search found the session, the words found marked (#82). */
function Snippet({ parts }: { parts: readonly SnippetPart[] }) {
  return (
    <p style={oneLine}>
      {parts.map((part, i) =>
        part.match ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a snippet's parts never move; their place is their identity
          <mark key={i} style={found}>
            {part.text}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: a snippet's parts never move; their place is their identity
          <span key={i}>{part.text}</span>
        )
      )}
    </p>
  )
}

function Facets({
  facets,
  chosen,
  skills,
  recents,
  onProject,
  onSpec,
  onAgent,
  onSkill
}: {
  facets: SessionHistory["facets"] | undefined
  chosen: SessionFacetChoice
  skills: boolean
  recents: readonly RecentProject[] | undefined
  onProject: (value: string | null, chosen: boolean) => void
  onSpec: (value: { project: string | null; number: number }, chosen: boolean) => void
  onAgent: (value: string, chosen: boolean) => void
  onSkill: (value: string, chosen: boolean) => void
}) {
  const projectLabel = (project: string | null) => (project === null ? t("sessions.noProject") : nameOf(project, recents))
  return (
    <aside
      aria-label={t("sessions.facets")}
      style={{
        width: 248,
        flex: "0 0 auto",
        overflow: "auto",
        padding: 12,
        display: "flex",
        flexDirection: "column",
        gap: 12,
        borderLeft: `1px solid ${colors.border}`
      }}
    >
      <Facet
        heading="sessions.facet.project"
        options={(facets?.projects ?? []).map(({ project, count }) => {
          const on = chosen.project !== undefined && chosen.project === project
          return { key: String(project), label: projectLabel(project), count, on, pick: () => onProject(project, on) }
        })}
      />
      <Facet
        heading="sessions.facet.spec"
        options={(facets?.specs ?? []).map(({ project, number, count }) => {
          const on = chosen.spec?.project === project && chosen.spec.number === number
          const label = t("sessions.facet.specLabel", { number, project: projectLabel(project) })
          return { key: `${project}#${number}`, label, count, on, pick: () => onSpec({ project, number }, on) }
        })}
      />
      <Facet
        heading="sessions.facet.agent"
        options={(facets?.agents ?? []).map(({ agent, count }) => {
          const on = chosen.agent === agent
          return { key: agent, label: agentName(agent), count, on, pick: () => onAgent(agent, on) }
        })}
      />
      {skills ? (
        <Facet
          heading="sessions.facet.skill"
          options={(facets?.skills ?? []).map(({ name, count }) => {
            const on = chosen.skill === name
            return { key: name, label: t("sessions.facet.skillLabel", { name }), count, on, pick: () => onSkill(name, on) }
          })}
        />
      ) : null}
    </aside>
  )
}

function Facet({
  heading,
  options
}: {
  heading: MessageKey
  options: readonly { key: string; label: string; count: number; on: boolean; pick: () => void }[]
}) {
  if (options.length === 0) return null
  return (
    <section aria-label={t(heading)} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <h2 style={groupHeading}>{t(heading)}</h2>
      <ul style={plainList}>
        {options.map(({ key, label, count, on, pick }) => (
          <li key={key}>
            <button type="button" aria-pressed={on} aria-label={facetName(label, count)} onClick={pick} style={facetRow(on)}>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
              <span style={{ color: colors.textMuted }}>{count}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const oneLine: CSSProperties = { ...note, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
const found: CSSProperties = { background: "transparent", color: colors.text, fontWeight: 600 }
const searchBox: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  font: "inherit",
  fontSize: 13
}
const groupHeading: CSSProperties = { margin: 0, fontSize: 12, fontWeight: 600, color: colors.textMuted }
const plainList: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }
const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "8px 12px",
  borderRadius: radius.item,
  border: `1px solid ${colors.border}`,
  background: colors.surface
}
const meta: CSSProperties = { ...note, display: "flex", flexWrap: "wrap", gap: 12 }
const titleButton: CSSProperties = {
  minHeight: target,
  padding: 0,
  border: "none",
  background: "transparent",
  color: colors.text,
  cursor: "pointer",
  font: "inherit",
  fontWeight: 600,
  textAlign: "left"
}
const toggleButton = (on: boolean): CSSProperties => ({
  minHeight: target,
  padding: "0 12px",
  borderRadius: radius.control,
  border: `1px solid ${on ? colors.accent : colors.border}`,
  background: on ? colors.raised : "transparent",
  color: colors.text,
  cursor: "pointer",
  font: "inherit",
  fontSize: 13
})
const facetRow = (on: boolean): CSSProperties => ({
  ...toggleButton(on),
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  textAlign: "left"
})
