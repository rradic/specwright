import { type CSSProperties, useState } from "react"
import type { ApprovalAnswer, SessionBlock } from "../../shared/bridge"
import { DiffView } from "../artifacts/DiffView"
import { lineDiff } from "../artifacts/diff"
import { shownPath } from "../artifacts/paths"
import { useBridge } from "../bridge/BridgeProvider"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, fonts, radius } from "../theme/tokens"

type Request = SessionBlock & { kind: "approval-request" }
type Answer = (SessionBlock & { kind: "approval" })["answer"]

const STATE = {
  once: "chat.approval.once",
  session: "chat.approval.session",
  deny: "chat.approval.denied",
  cancelled: "chat.approval.cancelled"
} as const

/**
 * A tool the agent asks to run (#58): the full call (the command, or the diff for an edit) and,
 * while the turn waits for it, Allow once / Allow for this session / Deny. Once answered, the
 * answer stays in the transcript; a request the turn ended on without an answer shows as cancelled.
 */
export function ApprovalCard({
  session,
  project,
  block,
  answer: stored,
  working
}: {
  session: string
  project: string | null
  block: Request
  answer: Answer | undefined
  working: boolean
}) {
  const bridge = useBridge()
  const [notice, setNotice] = useState<string>()
  // The human's answer shows at once; it gives way to the stored one, or is rolled back on a failure.
  const [chosen, setChosen] = useState<ApprovalAnswer>()
  const answer: Answer | undefined = stored ?? chosen ?? (working ? undefined : "cancelled")
  const state = answer === undefined ? t("chat.approval.waiting") : t(STATE[answer])
  const decide = async (choice: ApprovalAnswer) => {
    setNotice(undefined)
    setChosen(choice)
    try {
      await bridge.chatApprove({ session, id: block.id, answer: choice })
    } catch (e) {
      setChosen(undefined)
      setNotice(t("chat.approval.failed", { reason: e instanceof Error ? e.message : String(e) }))
    }
  }
  return (
    <article aria-label={t("chat.approval.label", { name: block.name, state })} style={card}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>{t("chat.approval.title", { name: block.name })}</span>
        <span style={badge}>{state}</span>
      </header>
      <Call block={block} project={project} />
      {answer === undefined ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => void decide("once")} style={secondaryButton()}>
            {t("chat.approval.allowOnce")}
          </button>
          <button type="button" onClick={() => void decide("session")} style={secondaryButton()}>
            {t("chat.approval.allowSession")}
          </button>
          <button type="button" onClick={() => void decide("deny")} style={secondaryButton()}>
            {t("chat.approval.deny")}
          </button>
        </div>
      ) : null}
      {notice ? (
        <p role="alert" style={note}>
          {notice}
        </p>
      ) : null}
    </article>
  )
}

interface Edit {
  readonly old_string?: unknown
  readonly new_string?: unknown
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null)

/** The full call: a Bash command, a file tool's path and diff, or any other tool's input. */
function Call({ block, project }: { block: Request; project: string | null }) {
  let input: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(block.input)
    if (parsed && typeof parsed === "object") input = parsed as Record<string, unknown>
  } catch {
    // Not JSON: shown as it came.
    return <pre style={code}>{block.input}</pre>
  }
  const command = text(input.command)
  if (block.name === "Bash" && command !== null) return <pre style={code}>{command}</pre>
  const path = text(input.file_path)
  const edits: readonly Edit[] | undefined =
    block.name === "Edit"
      ? [input]
      : block.name === "MultiEdit" && Array.isArray(input.edits)
        ? (input.edits as Edit[])
        : block.name === "Write"
          ? [{ old_string: null, new_string: input.content }]
          : undefined
  if (path === null || edits === undefined) return <pre style={code}>{JSON.stringify(input, null, 2)}</pre>
  return (
    <>
      <span style={{ fontFamily: fonts.mono, fontSize: 12.5 }}>{shownPath(project, path)}</span>
      <DiffView lines={edits.flatMap((e) => lineDiff(text(e.old_string), text(e.new_string)))} />
    </>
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
const code: CSSProperties = {
  margin: 0,
  padding: 10,
  maxHeight: 240,
  overflow: "auto",
  borderRadius: radius.control,
  background: colors.canvas,
  border: `1px solid ${colors.border}`,
  fontFamily: fonts.mono,
  fontSize: 12,
  whiteSpace: "pre-wrap"
}
