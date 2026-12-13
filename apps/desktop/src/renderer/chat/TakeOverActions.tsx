import { useQueryClient } from "@tanstack/react-query"
import { type CSSProperties, type ReactNode, useId, useState } from "react"
import type { SessionRecord, SessionView } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { primary } from "../build/buttons"
import { chatSessionKey } from "../data/chat"
import { t } from "../i18n/t"
import { reasonOf } from "../reasonOf"
import { secondaryButton } from "../settings/buttons"
import { colors, radius } from "../theme/tokens"

/**
 * A take-over session's header actions (#64): "Hand back" commits the worktree's changes with a
 * message the agent proposes and the human confirms, then offers Retry; "Discard take-over"
 * removes the worktree, the branch left as it was. Nothing for a session that is not a take-over.
 */
export function TakeOverActions({
  session,
  working,
  onNotice
}: {
  session: SessionRecord
  working: boolean
  onNotice: (notice: string | undefined) => void
}) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()
  const [discarding, setDiscarding] = useState(false)
  /** The ticket handed back in this header, offered for Retry. */
  const [handedBack, setHandedBack] = useState<number>()
  const { project, takeoverTicket: ticket } = session

  if (project === null) return null
  if (ticket === undefined) {
    if (handedBack === undefined) return null
    const retry = async () => {
      try {
        await bridge.retry({ project, ticket: handedBack })
        setHandedBack(undefined)
        onNotice(t("chat.takeOver.retried", { ticket: handedBack }))
      } catch (e) {
        onNotice(t("chat.takeOver.retryFailed", { reason: reasonOf(e) }))
      }
    }
    return (
      <button type="button" onClick={() => void retry()} style={secondaryButton()}>
        {t("chat.takeOver.retry", { ticket: handedBack })}
      </button>
    )
  }

  /** Runs one step of the take-over, its failure said in the header. */
  const act = async (step: () => Promise<void>, failed: (reason: string) => string) => {
    setBusy(true)
    onNotice(undefined)
    try {
      await step()
    } catch (e) {
      onNotice(failed(reasonOf(e)))
    } finally {
      setBusy(false)
    }
  }
  /** The worktree is gone: the session goes on at the project root. */
  const end = async () => {
    const ended = await bridge.chatEndTakeOver(session.id)
    client.setQueryData<SessionView>(chatSessionKey(session.id), (v) => (v ? { ...v, session: ended } : v))
  }
  const propose = () =>
    act(
      async () => setMessage(await bridge.chatProposeCommit(session.id)),
      (reason) => t("chat.takeOver.proposeFailed", { reason })
    )
  const handBack = (text: string) =>
    act(
      async () => {
        await bridge.handBack({ project, ticket, message: text })
        setMessage(undefined)
        await end()
        setHandedBack(ticket)
        onNotice(t("chat.takeOver.handedBack", { ticket }))
      },
      (reason) => t("chat.takeOver.handBackFailed", { reason })
    )
  const discard = () =>
    act(
      async () => {
        setDiscarding(false)
        await bridge.discardTakeOver({ project, ticket })
        await end()
      },
      (reason) => t("chat.takeOver.discardFailed", { reason })
    )

  return (
    <>
      <span style={{ fontSize: 12, color: colors.textMuted }}>{t("chat.takeOver.label", { ticket })}</span>
      {busy && message === undefined ? (
        <span role="status" style={{ fontSize: 12, color: colors.textMuted }}>
          {t("chat.takeOver.working")}
        </span>
      ) : null}
      <button
        type="button"
        disabled={busy || working}
        title={working ? t("chat.takeOver.inTurn") : undefined}
        onClick={() => void propose()}
        style={secondaryButton(busy || working)}
      >
        {t("chat.takeOver.handBack")}
      </button>
      <button
        type="button"
        disabled={busy || working}
        title={working ? t("chat.takeOver.inTurn") : undefined}
        onClick={() => setDiscarding(true)}
        style={secondaryButton(busy || working)}
      >
        {t("chat.takeOver.discard")}
      </button>
      {message !== undefined ? (
        <Dialog title={t("chat.takeOver.handBack.title", { ticket })} onCancel={() => setMessage(undefined)}>
          <p style={note}>{t("chat.takeOver.handBack.body")}</p>
          <textarea
            aria-label={t("chat.takeOver.message")}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            style={area}
          />
          <Buttons>
            <button type="button" onClick={() => setMessage(undefined)} style={secondaryButton()}>
              {t("chat.takeOver.cancel")}
            </button>
            <button
              type="button"
              disabled={busy || message.trim() === ""}
              onClick={() => void handBack(message)}
              style={primary(busy || message.trim() === "")}
            >
              {t("chat.takeOver.handBack.confirm")}
            </button>
          </Buttons>
        </Dialog>
      ) : null}
      {discarding ? (
        <Dialog title={t("chat.takeOver.discard.title")} onCancel={() => setDiscarding(false)}>
          <p style={note}>{t("chat.takeOver.discard.body", { ticket })}</p>
          <Buttons>
            {/* biome-ignore lint/a11y/noAutofocus: the confirmation's safe choice takes the focus. */}
            <button type="button" autoFocus onClick={() => setDiscarding(false)} style={secondaryButton()}>
              {t("chat.takeOver.cancel")}
            </button>
            <button type="button" onClick={() => void discard()} style={secondaryButton()}>
              {t("chat.takeOver.discard")}
            </button>
          </Buttons>
        </Dialog>
      ) : null}
    </>
  )
}

function Dialog({ title, onCancel, children }: { title: string; onCancel: () => void; children: ReactNode }) {
  const titleId = useId()
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel()
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.5)"
      }}
    >
      <div
        style={{
          width: 420,
          padding: 16,
          borderRadius: radius.item,
          border: `1px solid ${colors.border}`,
          background: colors.surface,
          display: "flex",
          flexDirection: "column",
          gap: 12
        }}
      >
        <h2 id={titleId} style={{ margin: 0, fontSize: 15 }}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  )
}

const Buttons = ({ children }: { children: ReactNode }) => (
  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>{children}</div>
)

const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted }
const area: CSSProperties = {
  padding: 8,
  borderRadius: radius.control,
  border: `1px solid ${colors.border}`,
  background: colors.raised,
  color: colors.text,
  font: "inherit",
  fontSize: 13,
  resize: "vertical"
}
