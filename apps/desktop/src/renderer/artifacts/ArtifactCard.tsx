import { lineDiff } from "@specwright/core"
import { type CSSProperties, useState } from "react"
import type { ArtifactDecision, SessionBlock } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { useArtifact } from "../data/chat"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius } from "../theme/tokens"
import { DiffView } from "./DiffView"
import { shownPath } from "./paths"
import { useArtifactPanel } from "./store"

/**
 * A file the agent wrote or edited in a turn (#61): its diff against the file as the turn found
 * it, Open in the artifact panel, and, until decided, Discard (restore it, or delete a file the
 * turn created) and Accept (keep it as it is). An undecided card stays in the session.
 */
export function ArtifactCard({
  session,
  project,
  block,
  decision: decided
}: {
  session: string
  project: string | null
  block: SessionBlock & { kind: "artifact" }
  decision: ArtifactDecision | undefined
}) {
  const bridge = useBridge()
  const open = useArtifactPanel((s) => s.open)
  const { data, error } = useArtifact(session, block.id)
  const [notice, setNotice] = useState<string>()
  // What the human just chose shows at once; it gives way to the stored decision, or is rolled back.
  const [chosen, setChosen] = useState<ArtifactDecision>()
  const decision = decided ?? chosen
  const path = shownPath(project, block.path)
  const change = block.before === null ? t("artifact.card.created") : t("artifact.card.edited")
  const state =
    decision === "accepted"
      ? t("artifact.card.accepted")
      : decision === "discarded"
        ? t("artifact.card.discarded")
        : t("artifact.card.undecided")
  const lines = data === undefined ? [] : lineDiff(block.before, data.after)
  const decide = async (choice: ArtifactDecision) => {
    setNotice(undefined)
    setChosen(choice)
    try {
      if (choice === "accepted") await bridge.chatAccept({ session, id: block.id })
      else await bridge.chatDiscard({ session, id: block.id })
    } catch (e) {
      setChosen(undefined)
      const reason = e instanceof Error ? e.message : String(e)
      setNotice(t(choice === "accepted" ? "artifact.card.notAccepted" : "artifact.card.notDiscarded", { reason }))
    }
  }
  return (
    <article aria-label={t("artifact.card.label", { path, change, state })} style={card}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontFamily: fonts.mono, fontSize: 12.5, fontWeight: 600 }}>{path}</span>
        <span style={{ fontSize: 12, color: colors.textMuted }}>{change}</span>
        {decision === undefined ? null : <span style={badge}>{state}</span>}
        {data !== undefined && decision !== "discarded" ? (
          <span style={{ fontSize: 12, color: colors.textSubtle }}>
            {t("artifact.card.lines", {
              added: lines.filter((l) => l.kind === "added").length,
              removed: lines.filter((l) => l.kind === "removed").length
            })}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        {project === null ? null : (
          // The artifact panel is a project window's; a session without a project shows the diff only (#63).
          <button type="button" onClick={() => open({ kind: "file", session, id: block.id, path: block.path })} style={secondaryButton()}>
            {t("artifact.card.open")}
          </button>
        )}
        {decision === undefined ? (
          <>
            <button type="button" onClick={() => void decide("discarded")} style={secondaryButton()}>
              {t("artifact.card.discard")}
            </button>
            <button type="button" onClick={() => void decide("accepted")} style={secondaryButton()}>
              {t("artifact.card.accept")}
            </button>
          </>
        ) : null}
      </header>
      {decision === "discarded" ? null : data === undefined ? (
        <p style={note}>{error ? t("artifact.card.notRead", { reason: error.message }) : t("artifact.card.loading")}</p>
      ) : (
        <>
          {data.after === null ? <p style={note}>{t("artifact.card.gone")}</p> : null}
          <DiffView lines={lines.filter((l) => l.kind !== "same")} />
        </>
      )}
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
    </article>
  )
}

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 10,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.item,
  background: colors.surface
}
const badge: CSSProperties = {
  fontSize: 11.5,
  padding: "1px 8px",
  borderRadius: 999,
  border: `1px solid ${colors.border}`,
  color: colors.textMuted
}
const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
