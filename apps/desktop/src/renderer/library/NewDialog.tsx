import { useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, useState } from "react"
import type { DocumentRef, LibraryScope, NewKind } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { invalidateLibrary } from "../data/library"
import { useProject } from "../data/ProjectData"
import { type MessageKey, t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, radius, target } from "../theme/tokens"
import { Buttons, Dialog } from "../ui/Dialog"
import { note } from "./parts"

const scopes: readonly { id: LibraryScope; label: MessageKey }[] = [
  { id: "project", label: "library.scope.project" },
  { id: "global", label: "library.scope.global" }
]
const kinds: readonly { id: NewKind; label: MessageKey }[] = [
  { id: "doc", label: "library.new.kind.doc" },
  { id: "rule", label: "library.new.kind.rule" }
]

/**
 * "New" in Knowledge and Rules (#73): scope, kind and name; the engine creates the `.md` and the
 * Library opens it in Edit. There is no new ADR: ADRs come from grilling.
 */
export function NewDialog({
  kind: initialKind,
  onCancel,
  onCreated
}: {
  kind: NewKind
  onCancel: () => void
  onCreated: (created: DocumentRef, name: string) => void
}) {
  const bridge = useBridge()
  const project = useProject()
  const client = useQueryClient()
  const [scope, setScope] = useState<LibraryScope>("project")
  const [kind, setKind] = useState<NewKind>(initialKind)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  const empty = name.trim() === ""
  const create = async () => {
    if (empty || busy) return
    setBusy(true)
    setFailed(undefined)
    try {
      const created = await bridge.createDocument({ project, scope, kind, name: name.trim() })
      void invalidateLibrary(client, project)
      onCreated(created, name.trim())
    } catch (e) {
      setFailed(t("library.new.failed", { reason: reasonOf(e) }))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t("library.new.title")} onCancel={onCancel}>
      <Choice legend={t("library.new.scope")} options={scopes} value={scope} onChange={setScope} />
      <Choice legend={t("library.new.kind")} options={kinds} value={kind} onChange={setKind} />
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
        {t("library.new.name")}
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void create()
          }}
          style={input}
        />
      </label>
      {failed === undefined ? null : (
        <p role="alert" style={note}>
          {failed}
        </p>
      )}
      <Buttons>
        <button type="button" onClick={onCancel} style={secondaryButton()}>
          {t("library.new.cancel")}
        </button>
        <button type="button" disabled={empty || busy} onClick={() => void create()} style={secondaryButton(empty || busy)}>
          {t("library.new.create")}
        </button>
      </Buttons>
    </Dialog>
  )
}

function Choice<T extends string>({
  legend,
  options,
  value,
  onChange
}: {
  legend: string
  options: readonly { id: T; label: MessageKey }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <fieldset style={{ display: "flex", gap: 12, border: 0, margin: 0, padding: 0, fontSize: 12.5 }}>
      <legend style={{ padding: 0, marginBottom: 4, color: colors.textMuted }}>{legend}</legend>
      {options.map((o) => (
        <label key={o.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <input type="radio" name={legend} checked={value === o.id} onChange={() => onChange(o.id)} />
          {t(o.label)}
        </label>
      ))}
    </fieldset>
  )
}

const input: CSSProperties = {
  minHeight: target,
  padding: "0 10px",
  background: colors.raised,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control,
  color: colors.text,
  font: "inherit",
  fontSize: 13
}
