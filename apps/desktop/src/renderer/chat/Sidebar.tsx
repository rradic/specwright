import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react"
import type { SessionListItem } from "../../shared/bridge"
import { useArtifactPanel } from "../artifacts/store"
import { useBridge } from "../bridge/BridgeProvider"
import { useChatSessions, useChipChoices } from "../data/chat"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { changeTabs } from "../shell/changeTabs"
import { colors, fonts, radius, target } from "../theme/tokens"
import { TicketStateBadge, ticketStateName } from "../ui/TicketStateBadge"
import { type DayGroup, groupByDay } from "./days"
import { useNewSession } from "./newSession"

const dayLabel: Record<DayGroup, MessageKey> = {
  today: "chat.sidebar.day.today",
  yesterday: "chat.sidebar.day.yesterday",
  week: "chat.sidebar.day.week",
  older: "chat.sidebar.day.older"
}

/** ⌘N, and only that: not with Ctrl, Alt or Shift. */
const isNew = (e: KeyboardEvent) => e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "n"

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * The Chat screen's sidebar (spec #50, ticket #59): "New session ⌘N", this project's sessions
 * grouped by day with a search by title, and the project's specs with their tickets and states. A
 * session opens in its tab; a spec or ticket opens in the artifact panel.
 */
export function ChatSidebar({ active }: { active: string | undefined }) {
  const start = useNewSession()
  const [notice, setNotice] = useState<string>()
  const startRef = useRef(start)
  startRef.current = start

  const newSession = () => void startRef.current().then(setNotice)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isNew(e)) return
      e.preventDefault()
      void startRef.current().then(setNotice)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <nav
      aria-label={t("chat.sidebar.label")}
      style={{
        width: 248,
        flex: "0 0 auto",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        padding: 12,
        overflow: "auto",
        borderRight: `1px solid ${colors.border}`
      }}
    >
      <button type="button" onClick={newSession} style={newButton}>
        {t("chat.sidebar.new")}
        <kbd style={{ fontFamily: fonts.sans, color: colors.textMuted, fontSize: 12 }}>{t("chat.sidebar.shortcut")}</kbd>
      </button>
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
      <Sessions active={active} onNotice={setNotice} />
      <Specs />
    </nav>
  )
}

function Sessions({ active, onNotice }: { active: string | undefined; onNotice: (notice: string | undefined) => void }) {
  const bridge = useBridge()
  const project = useProject()
  const { data, error } = useChatSessions(project)
  const [query, setQuery] = useState("")

  const open = (id: string) =>
    void changeTabs(bridge, project, (ui) => ui.openTab({ kind: "session", ref: id })).then((e) =>
      onNotice(e === undefined ? undefined : t("shell.tabs.notSaved", { reason: reasonOf(e) }))
    )

  let body: ReactNode
  if (error) body = <p style={note}>{t("chat.sidebar.sessions.notRead", { reason: reasonOf(error) })}</p>
  else if (data === undefined) body = <p style={note}>{t("chat.sidebar.sessions.loading")}</p>
  else if (data.length === 0) body = <p style={note}>{t("chat.sidebar.noSessions")}</p>
  else {
    const wanted = query.trim().toLowerCase()
    const shown = wanted === "" ? data : data.filter((item) => titleOf(item).toLowerCase().includes(wanted))
    body =
      shown.length === 0 ? (
        <p style={note}>{t("chat.sidebar.noMatch", { query: query.trim() })}</p>
      ) : (
        groupByDay(shown, (item) => new Date(item.session.updated), new Date()).map(({ group, items }) => (
          <section key={group} aria-label={t(dayLabel[group])}>
            <h3 style={groupHeading}>{t(dayLabel[group])}</h3>
            <ul style={list}>
              {items.map((item) => (
                <li key={item.session.id}>
                  <button
                    type="button"
                    aria-current={item.session.id === active ? "page" : undefined}
                    onClick={() => open(item.session.id)}
                    style={{ ...row, background: item.session.id === active ? colors.raised : "transparent" }}
                  >
                    <span style={ellipsis}>{titleOf(item)}</span>
                    {item.status.working ? (
                      <span role="img" aria-label={t("shell.tab.state.working")} title={t("shell.tab.state.working")} style={workingDot} />
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )
  }

  return (
    <section aria-label={t("chat.sidebar.sessions")} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <h2 style={heading}>{t("chat.sidebar.sessions")}</h2>
      <input
        type="search"
        aria-label={t("chat.sidebar.search")}
        placeholder={t("chat.sidebar.search.placeholder")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={field}
      />
      {body}
    </section>
  )
}

const titleOf = (item: SessionListItem) => (item.session.title === "" ? t("chat.untitled") : item.session.title)

/** The project's specs with their tickets and state badges; a click opens one in the artifact panel. */
function Specs() {
  const project = useProject()
  const { data, error } = useChipChoices(project)
  const openInPanel = useArtifactPanel((s) => s.open)
  const open = (number: number) => openInPanel({ kind: "item", number })

  let body: ReactNode
  if (error) body = <p style={note}>{t("chat.sidebar.specs.notRead", { reason: reasonOf(error) })}</p>
  else if (data === undefined) body = <p style={note}>{t("chat.sidebar.specs.loading")}</p>
  else if (data.specs.length === 0) body = <p style={note}>{t("chat.sidebar.specs.none")}</p>
  else
    body = (
      <ul style={list}>
        {data.specs.map((spec) => (
          <li key={spec.number}>
            <button type="button" onClick={() => open(spec.number)} style={{ ...row, fontWeight: 500 }}>
              <span style={ellipsis}>{t("chat.sidebar.item", { number: spec.number, title: spec.title })}</span>
            </button>
            {spec.tickets.length === 0 ? null : (
              <ul style={list} aria-label={t("chat.sidebar.item", { number: spec.number, title: spec.title })}>
                {spec.tickets.map((ticket) => (
                  <li key={ticket.number}>
                    <button
                      type="button"
                      aria-label={t("chat.sidebar.ticket", {
                        number: ticket.number,
                        title: ticket.title,
                        state: ticketStateName(ticket.state)
                      })}
                      onClick={() => open(ticket.number)}
                      style={{ ...row, paddingLeft: 18 }}
                    >
                      <span style={ellipsis}>{t("chat.sidebar.item", { number: ticket.number, title: ticket.title })}</span>
                      <TicketStateBadge state={ticket.state} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    )

  return (
    <section aria-label={t("chat.sidebar.specs")} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <h2 style={heading}>{t("chat.sidebar.specs")}</h2>
      {body}
    </section>
  )
}

const newButton: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  minHeight: target,
  padding: "0 12px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: "transparent",
  color: colors.text,
  cursor: "pointer",
  font: "inherit",
  fontSize: 13
}
const heading: CSSProperties = { margin: 0, fontSize: 12, fontWeight: 600, color: colors.textMuted }
const groupHeading: CSSProperties = { margin: "6px 0 2px", fontSize: 11.5, fontWeight: 500, color: colors.textSubtle }
const list: CSSProperties = { listStyle: "none", margin: 0, padding: 0 }
const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  minHeight: target,
  padding: "0 8px",
  borderRadius: radius.control,
  border: "none",
  background: "transparent",
  color: colors.text,
  cursor: "pointer",
  font: "inherit",
  fontSize: 13,
  textAlign: "left"
}
const ellipsis: CSSProperties = { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const field: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  font: "inherit",
  fontSize: 13
}
const workingDot: CSSProperties = {
  width: 8,
  height: 8,
  flex: "0 0 auto",
  boxSizing: "border-box",
  borderRadius: "50%",
  border: `1.5px solid ${colors.text}`,
  background: `radial-gradient(${colors.text} 35%, transparent 40%)`
}
