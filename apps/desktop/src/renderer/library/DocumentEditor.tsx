import { lineDiff } from "@specwright/core"
import { type QueryKey, useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, type ReactNode, useState } from "react"
import type { EditableTab, RuleScope } from "../../shared/bridge"
import { DiffView } from "../artifacts/DiffView"
import { CodeEditor } from "../artifacts/Editor"
import { Markdown } from "../artifacts/Markdown"
import { useBridge } from "../bridge/BridgeProvider"
import { invalidateLibrary } from "../data/library"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts } from "../theme/tokens"
import { Buttons, Dialog } from "../ui/Dialog"
import { note } from "./parts"

/** A document's text as read, with the hash Save is checked against. */
interface Read {
  readonly content: string
  readonly hash: string
}

/** What an edit started from and what it is now; `hash` is the read's the edit started from. */
interface Edit {
  readonly text: string
  readonly base: string
  readonly hash: string
}

type Mode = "preview" | "edit"

/** Which item the editor writes: a doc or a rule, as its tab lists it. */
export interface EditTarget {
  readonly tab: EditableTab
  readonly scope: RuleScope
  readonly path: string
}

/**
 * A Library document or rule (#73): Preview (rendered markdown) or Edit (Monaco), Save to the
 * working tree against the hash read when the edit started, and on a refusal theirs against
 * mine with Overwrite / Load theirs (brief §5). While the edit has unsaved text a change outside
 * shows "Changed outside" and the text stays. Delete asks first. `header` (path, badges, an ADR's
 * metadata) shows above the text; `actions` beside Edit.
 */
export function DocumentEditor(props: {
  /** The project the item belongs to; `null` for the Welcome window's global items (#80). */
  project: string | null
  target: EditTarget
  /** The path as the user knows it: in the editor's label and the Delete confirmation. */
  shownPath: string
  queryKey: QueryKey
  read: { data: Read | undefined; error: unknown }
  startInEdit?: boolean
  deletable: boolean
  onDeleted: () => void
  header: ReactNode
  actions?: ReactNode
}) {
  const { project, target, shownPath, queryKey, read, deletable, onDeleted, header, actions } = props
  const bridge = useBridge()
  const client = useQueryClient()
  const [mode, setMode] = useState<Mode>(props.startInEdit ? "edit" : "preview")
  const [edit, setEdit] = useState<Edit>()
  const [conflict, setConflict] = useState<Read>()
  const [notice, setNotice] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const { data, error } = read

  let body: ReactNode
  let toolbar: ReactNode = null
  if (error) {
    body = (
      <p role="alert" style={note}>
        {reasonOf(error)}
      </p>
    )
  } else if (data === undefined) {
    body = <p style={note}>{t("library.loading")}</p>
  } else {
    const dirty = edit !== undefined && edit.text !== edit.base
    const text = dirty ? edit.text : data.content
    const hash = dirty ? edit.hash : data.hash
    const changedOutside = dirty && data.content !== edit.base
    const settle = (content: string, next: string) => {
      client.setQueryData<Read>(queryKey, (doc) => (doc ? { ...doc, content, hash: next } : doc))
      setEdit({ text: content, base: content, hash: next })
      setConflict(undefined)
    }
    const save = async (against: string) => {
      setNotice(undefined)
      try {
        const result = await bridge.saveDocument({ project, ...target, content: text, hash: against })
        if (result.ok) settle(text, result.hash)
        else setConflict({ content: result.theirs, hash: result.hash })
      } catch (e) {
        setNotice(t("library.edit.notSaved", { reason: reasonOf(e) }))
      }
    }
    toolbar = (
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {mode === "preview" ? (
          <button type="button" onClick={() => setMode("edit")} style={secondaryButton()}>
            {t("library.edit.edit")}
          </button>
        ) : (
          <button type="button" onClick={() => setMode("preview")} style={secondaryButton()}>
            {t("library.edit.preview")}
          </button>
        )}
        {dirty && conflict === undefined ? (
          <button type="button" onClick={() => void save(hash)} style={secondaryButton()}>
            {t("library.edit.save")}
          </button>
        ) : null}
        {actions}
        {deletable ? (
          <button type="button" onClick={() => setDeleting(true)} style={{ ...secondaryButton(), marginLeft: "auto" }}>
            {t("library.delete")}
          </button>
        ) : null}
      </div>
    )
    body = (
      <>
        {changedOutside ? (
          <p role="status" style={warning}>
            {t("library.edit.changedOutside")}
          </p>
        ) : null}
        {notice === undefined ? null : (
          <p role="alert" style={note}>
            {notice}
          </p>
        )}
        {conflict === undefined ? null : (
          <section
            aria-label={t("library.edit.conflict.title", { path: shownPath })}
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <h3 style={{ margin: 0, fontSize: 13 }}>{t("library.edit.conflict.title", { path: shownPath })}</h3>
            <p style={note}>{t("library.edit.conflict.explain")}</p>
            <DiffView lines={lineDiff(conflict.content, text)} label={t("library.edit.conflict.diff")} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => void save(conflict.hash)} style={secondaryButton()}>
                {t("library.edit.conflict.overwrite")}
              </button>
              <button type="button" onClick={() => settle(conflict.content, conflict.hash)} style={secondaryButton()}>
                {t("library.edit.conflict.loadTheirs")}
              </button>
            </div>
          </section>
        )}
        {mode === "edit" ? (
          <div style={{ height: 480, minHeight: 0 }}>
            <CodeEditor
              value={text}
              path={target.path}
              readOnly={false}
              label={t("library.edit.editor", { path: shownPath })}
              onChange={(next) => setEdit({ text: next, base: dirty ? edit.base : data.content, hash })}
            />
          </div>
        ) : (
          <Markdown text={text} />
        )}
      </>
    )
  }

  return (
    <section aria-label={t("library.preview")} style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 880 }}>
      <p style={{ margin: 0, fontSize: 12, color: colors.textSubtle, fontFamily: fonts.mono }}>{shownPath}</p>
      {header}
      {toolbar}
      {body}
      {deleting ? (
        <DeleteDialog project={project} target={target} shownPath={shownPath} onCancel={() => setDeleting(false)} onDeleted={onDeleted} />
      ) : null}
    </section>
  )
}

function DeleteDialog({
  project,
  target,
  shownPath,
  onCancel,
  onDeleted
}: {
  project: string | null
  target: EditTarget
  shownPath: string
  onCancel: () => void
  onDeleted: () => void
}) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [failed, setFailed] = useState<string>()
  const confirm = async () => {
    setFailed(undefined)
    try {
      await bridge.deleteDocument({ project, ...target })
      void invalidateLibrary(client, project)
      onDeleted()
    } catch (e) {
      setFailed(t("library.delete.failed", { reason: reasonOf(e) }))
    }
  }
  return (
    <Dialog title={t("library.delete.title", { path: shownPath })} onCancel={onCancel}>
      <p style={note}>{t("library.delete.body")}</p>
      {failed === undefined ? null : (
        <p role="alert" style={note}>
          {failed}
        </p>
      )}
      <Buttons>
        {/* biome-ignore lint/a11y/noAutofocus: the confirmation's safe choice takes the focus. */}
        <button type="button" autoFocus onClick={onCancel} style={secondaryButton()}>
          {t("library.delete.cancel")}
        </button>
        <button type="button" onClick={() => void confirm()} style={secondaryButton()}>
          {t("library.delete.confirm")}
        </button>
      </Buttons>
    </Dialog>
  )
}

const warning: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.text }
