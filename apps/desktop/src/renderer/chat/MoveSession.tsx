import { useQuery } from "@tanstack/react-query"
import { type CSSProperties, useState } from "react"
import { useBridge } from "../bridge/BridgeProvider"
import { useChatSession } from "../data/chat"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius, target } from "../theme/tokens"
import { primaryButton } from "./Chat"

/**
 * The end of "Make a project from this session" (#63), shown in the project's window once
 * onboarding is done: the files the project already has with other content, each with Keep the
 * project's / Use the session's, then "Move session". `onMoved` gets the session once it is here.
 */
export function MoveSession({
  project,
  session,
  onMoved,
  onLater
}: {
  project: string
  session: string
  onMoved: (session: string) => void
  onLater: () => void
}) {
  const bridge = useBridge()
  const view = useChatSession(session)
  const clashes = useQuery({
    queryKey: ["moveClashes", session, project],
    queryFn: () => bridge.chatMoveClashes({ session, folder: project }),
    // Read once: the human's choices are made against this list.
    staleTime: Number.POSITIVE_INFINITY
  })
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set())
  const [moving, setMoving] = useState(false)
  const [notice, setNotice] = useState<string>()
  const title = view.data === undefined || view.data.session.title === "" ? t("chat.untitled") : view.data.session.title

  const choose = (path: string, theirs: boolean) =>
    setReplace((before) => {
      const next = new Set(before)
      if (theirs) next.add(path)
      else next.delete(path)
      return next
    })
  const move = async () => {
    setMoving(true)
    setNotice(undefined)
    try {
      await bridge.chatMove({ session, folder: project, replace: [...replace] })
      onMoved(session)
    } catch (e) {
      setNotice(t("move.failed", { reason: reasonOf(e) }))
    } finally {
      setMoving(false)
    }
  }

  return (
    <section
      aria-label={t("move.label")}
      style={{ margin: "48px auto", width: "min(560px, 100%)", display: "flex", flexDirection: "column", gap: 16, fontFamily: fonts.sans }}
    >
      <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{t("move.label")}</h1>
      <p style={{ margin: 0, color: colors.textMuted, fontSize: 13 }}>{t("move.lead", { title })}</p>
      {clashes.error ? (
        <p role="alert" style={note}>
          {t("move.notRead", { reason: reasonOf(clashes.error) })}
        </p>
      ) : clashes.data === undefined ? (
        <p style={note}>{t("move.loading")}</p>
      ) : clashes.data.length === 0 ? null : (
        <>
          <p style={{ margin: 0, fontSize: 13 }}>{t("move.clashes")}</p>
          {clashes.data.map((path) => (
            <fieldset key={path} style={clash}>
              <legend style={{ fontFamily: fonts.mono, fontSize: 12.5, padding: "0 4px" }}>{path}</legend>
              <label style={choice}>
                <input type="radio" name={path} checked={!replace.has(path)} onChange={() => choose(path, false)} />
                {t("move.clash.keep")}
              </label>
              <label style={choice}>
                <input type="radio" name={path} checked={replace.has(path)} onChange={() => choose(path, true)} />
                {t("move.clash.replace")}
              </label>
            </fieldset>
          ))}
        </>
      )}
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={onLater} style={secondaryButton()}>
          {t("move.later")}
        </button>
        <button type="button" disabled={moving || clashes.data === undefined} onClick={() => void move()} style={primaryButton(moving)}>
          {moving ? t("move.moving") : t("move.confirm")}
        </button>
      </div>
    </section>
  )
}

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const clash: CSSProperties = {
  display: "flex",
  gap: 16,
  margin: 0,
  padding: "8px 12px",
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control
}
const choice: CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, minHeight: target, fontSize: 13 }
