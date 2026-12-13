import { lineDiff } from "@specwright/core"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, type ReactNode, useState } from "react"
import type { ArtifactView, ItemView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { chatArtifactKey, useArtifact } from "../data/chat"
import { useProject } from "../data/ProjectData"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { DiffView } from "./DiffView"
import { CodeEditor } from "./Editor"
import { Markdown } from "./Markdown"
import { isMarkdown, shownPath } from "./paths"
import { type PanelTab, panelTabKey, useArtifactPanel } from "./store"

export const itemKey = (project: string, number: number) => ["item", project, number] as const

/** A spec or ticket from the tracker; nothing is read while `number` is undefined. */
function useItem(number: number | undefined) {
  const bridge = useBridge()
  const project = useProject()
  return useQuery({
    queryKey: itemKey(project, number ?? 0),
    queryFn: () => bridge.item({ project, number: number ?? 0 }),
    enabled: number !== undefined
  })
}

/**
 * The artifact panel in the Chat screen's right column (#61): a tab per open file or spec or
 * ticket, Fullscreen, and Close per tab. A tab shows Preview (markdown rendered, code read-only
 * in Monaco) or Edit (Monaco), and Save writes the file, or the spec or ticket through the
 * tracker with its conflict check (brief §5).
 */
export function ArtifactPanel() {
  const { tabs, active, fullscreen, open, close, setFullscreen } = useArtifactPanel()
  const current = tabs.find((tab) => panelTabKey(tab) === active) ?? tabs[0]
  if (current === undefined) return <p style={note}>{t("chat.artifacts.empty")}</p>
  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, borderBottom: `1px solid ${colors.border}`, paddingBottom: 6 }}>
        <div
          role="tablist"
          aria-label={t("artifact.panel.tabs")}
          style={{ display: "flex", gap: 4, flex: 1, minWidth: 0, overflowX: "auto" }}
        >
          {tabs.map((tab) => {
            const selected = panelTabKey(tab) === panelTabKey(current)
            return (
              <span key={panelTabKey(tab)} style={{ display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => open(tab)}
                  style={{ ...tabButton, borderBottomColor: selected ? colors.accent : "transparent" }}
                >
                  <TabName tab={tab} />
                </button>
                <CloseTab tab={tab} onClose={() => close(tab)} />
              </span>
            )
          })}
        </div>
        <button type="button" onClick={() => setFullscreen(!fullscreen)} style={secondaryButton()}>
          {fullscreen ? t("artifact.panel.exitFullscreen") : t("artifact.panel.fullscreen")}
        </button>
      </div>
      <div role="tabpanel" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", paddingTop: 8 }}>
        {current.kind === "file" ? (
          <FileTab key={panelTabKey(current)} tab={current} />
        ) : current.kind === "path" ? (
          <PathTab key={panelTabKey(current)} path={current.path} />
        ) : (
          <ItemTab key={panelTabKey(current)} number={current.number} />
        )}
      </div>
    </div>
  )
}

function useTabName(tab: PanelTab): string {
  const project = useProject()
  const { data: item } = useItem(tab.kind === "item" ? tab.number : undefined)
  if (tab.kind === "file") return shownPath(project, tab.path)
  if (tab.kind === "path") return tab.path
  return item === undefined
    ? t("artifact.panel.itemLoading", { number: tab.number })
    : t("artifact.panel.item", { number: tab.number, title: item.title })
}

function TabName({ tab }: { tab: PanelTab }) {
  return <>{useTabName(tab)}</>
}

function CloseTab({ tab, onClose }: { tab: PanelTab; onClose: () => void }) {
  const name = useTabName(tab)
  return (
    <button type="button" aria-label={t("artifact.panel.closeTab", { name })} onClick={onClose} style={iconButton}>
      <span aria-hidden="true">×</span>
    </button>
  )
}

/** What an edit started from and what it is now; `hash` is the item's at the read the edit started from. */
interface Edit {
  readonly text: string
  readonly base: string
  readonly hash?: string
}

type Mode = "preview" | "edit"

/** An artifact card's file. While the edit has unsaved text, a write by the agent is told, never applied over it. */
function FileTab({ tab }: { tab: PanelTab & { kind: "file" } }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const project = useProject()
  const { data, error } = useArtifact(tab.session, tab.id)
  const [mode, setMode] = useState<Mode>("preview")
  const [edit, setEdit] = useState<Edit>()
  const [notice, setNotice] = useState<string>()
  const name = shownPath(project, tab.path)
  if (data === undefined)
    return <p style={note}>{error ? t("artifact.panel.notRead", { reason: reasonOf(error) }) : t("artifact.panel.loading")}</p>
  if (data.after === null) return <p style={note}>{t("artifact.panel.gone")}</p>
  const after = data.after
  const dirty = edit !== undefined && edit.text !== edit.base
  const text = dirty ? edit.text : after
  const changedByAgent = dirty && after !== edit.base
  const save = async () => {
    setNotice(undefined)
    try {
      await bridge.chatSaveFile({ session: tab.session, id: tab.id, content: text })
      client.setQueryData<ArtifactView>(chatArtifactKey(tab.session, tab.id), (view) => (view ? { ...view, after: text } : view))
      setEdit({ text, base: text })
    } catch (e) {
      setNotice(t("artifact.panel.notSaved", { reason: reasonOf(e) }))
    }
  }
  return (
    <Body
      name={name}
      markdown={isMarkdown(tab.path)}
      path={tab.path}
      mode={mode}
      onMode={setMode}
      text={text}
      onChange={(next) => setEdit({ text: next, base: dirty ? edit.base : after })}
      onSave={dirty ? () => void save() : undefined}
      notice={notice}
    >
      {changedByAgent ? (
        <p role="status" style={warning}>
          {t("artifact.panel.changedByAgent")}
        </p>
      ) : null}
    </Body>
  )
}

/** A project file a problem named (#67): read now, shown read-only, rendered when it is markdown. */
function PathTab({ path }: { path: string }) {
  const bridge = useBridge()
  const project = useProject()
  const { data, error } = useQuery({ queryKey: ["projectFile", project, path], queryFn: () => bridge.projectFile({ project, path }) })
  if (data === undefined)
    return <p style={note}>{error ? t("artifact.panel.notRead", { reason: reasonOf(error) }) : t("artifact.panel.loading")}</p>
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
      {isMarkdown(path) ? (
        <Markdown text={data.content} />
      ) : (
        <CodeEditor value={data.content} path={path} readOnly label={t("artifact.panel.readOnly", { name: path })} />
      )}
    </div>
  )
}

/** A spec or ticket. Save goes through the tracker against the hash read when the edit started; a refusal shows theirs against ours. */
function ItemTab({ number }: { number: number }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const project = useProject()
  const { data, error } = useItem(number)
  const [mode, setMode] = useState<Mode>("preview")
  const [edit, setEdit] = useState<Edit>()
  const [conflict, setConflict] = useState<{ readonly theirs: string; readonly hash: string }>()
  const [notice, setNotice] = useState<string>()
  if (data === undefined)
    return <p style={note}>{error ? t("artifact.panel.notRead", { reason: reasonOf(error) }) : t("artifact.panel.loading")}</p>
  const dirty = edit !== undefined && edit.text !== edit.base
  const text = dirty ? edit.text : data.body
  const hash = (dirty ? edit.hash : undefined) ?? data.hash
  const settle = (body: string, next: string) => {
    client.setQueryData<ItemView>(itemKey(project, number), (item) => (item ? { ...item, body, hash: next } : item))
    setEdit({ text: body, base: body, hash: next })
    setConflict(undefined)
  }
  const save = async (against: string) => {
    setNotice(undefined)
    try {
      const result = await bridge.saveItem({ project, number, body: text, hash: against })
      if (result.ok) settle(text, result.hash)
      else setConflict({ theirs: result.theirs, hash: result.hash })
    } catch (e) {
      setNotice(t("artifact.panel.notSaved", { reason: reasonOf(e) }))
    }
  }
  const name = t("artifact.panel.item", { number, title: data.title })
  return (
    <Body
      name={name}
      markdown
      path={`${number}.md`}
      mode={mode}
      onMode={setMode}
      text={text}
      onChange={(next) => setEdit({ text: next, base: dirty ? edit.base : data.body, hash })}
      onSave={dirty && conflict === undefined ? () => void save(hash) : undefined}
      notice={notice}
    >
      {conflict === undefined ? null : (
        <section aria-label={t("artifact.conflict.title", { number })} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 13 }}>{t("artifact.conflict.title", { number })}</h3>
          <p style={note}>{t("artifact.conflict.explain")}</p>
          <DiffView lines={lineDiff(conflict.theirs, text)} label={t("artifact.conflict.diff")} />
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={() => void save(conflict.hash)} style={secondaryButton()}>
              {t("artifact.conflict.overwrite")}
            </button>
            <button type="button" onClick={() => settle(conflict.theirs, conflict.hash)} style={secondaryButton()}>
              {t("artifact.conflict.loadTheirs")}
            </button>
          </div>
        </section>
      )}
    </Body>
  )
}

/** Preview / Edit, the text in the mode chosen, and Save while there is something to save. */
function Body(props: {
  name: string
  markdown: boolean
  path: string
  mode: Mode
  onMode: (mode: Mode) => void
  text: string
  onChange: (text: string) => void
  onSave: (() => void) | undefined
  notice: string | undefined
  children: ReactNode
}) {
  const { name, markdown, path, mode, onMode, text, onChange, onSave, notice, children } = props
  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <fieldset aria-label={t("artifact.panel.mode")} style={{ display: "flex", gap: 4, border: 0, margin: 0, padding: 0 }}>
          {(["preview", "edit"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => onMode(m)} style={modeButton(mode === m)}>
              {t(m === "preview" ? "artifact.panel.preview" : "artifact.panel.edit")}
            </button>
          ))}
        </fieldset>
        <span style={{ flex: 1 }} />
        {onSave ? (
          <button type="button" onClick={onSave} style={secondaryButton()}>
            {t("artifact.panel.save")}
          </button>
        ) : null}
      </div>
      {children}
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        {mode === "edit" ? (
          <CodeEditor value={text} path={path} readOnly={false} onChange={onChange} label={t("artifact.panel.editor", { name })} />
        ) : markdown ? (
          <Markdown text={text} />
        ) : (
          <CodeEditor value={text} path={path} readOnly label={t("artifact.panel.readOnly", { name })} />
        )}
      </div>
    </div>
  )
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const warning: CSSProperties = {
  margin: 0,
  fontSize: 12.5,
  color: colors.text,
  padding: "8px 10px",
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control,
  background: colors.raised
}
const tabButton: CSSProperties = {
  minHeight: target,
  padding: "0 8px",
  border: "none",
  borderBottom: "2px solid transparent",
  background: "transparent",
  color: colors.text,
  font: "inherit",
  fontSize: 12.5,
  fontFamily: fonts.sans,
  whiteSpace: "nowrap"
}
const iconButton: CSSProperties = {
  minWidth: target,
  minHeight: target,
  border: "none",
  background: "transparent",
  color: colors.textMuted,
  font: "inherit",
  cursor: "pointer"
}
const modeButton = (on: boolean): CSSProperties => ({
  ...secondaryButton(),
  background: on ? colors.raised : "transparent"
})
