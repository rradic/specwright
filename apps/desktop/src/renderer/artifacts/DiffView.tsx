import type { DiffLine } from "@specwright/core"
import type { CSSProperties } from "react"
import { t } from "../i18n/t"
import { colors, fonts, radius } from "../theme/tokens"

const marks = { same: " ", added: "+", removed: "−" } as const
// Neutral tints: status colours mean ticket states only (Screens 1); the + and − marks carry the meaning.
const tints = { same: "transparent", added: "rgba(255,255,255,0.07)", removed: "rgba(0,0,0,0.35)" } as const

/** A line diff, each line marked + (added) or − (removed); the marks, not colour, tell them apart (Screens 2). */
export function DiffView({ lines, label }: { lines: readonly DiffLine[]; label?: string }) {
  return (
    <ul aria-label={label ?? t("artifact.diff.label")} style={box}>
      {lines.map((line, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines have no identity but their place
          key={i}
          style={{ display: "flex", background: tints[line.kind], color: line.kind === "removed" ? colors.textMuted : colors.text }}
        >
          <span aria-hidden="true" style={{ width: 16, flex: "0 0 auto", color: colors.textSubtle }}>
            {marks[line.kind]}
          </span>
          {line.kind === "same" ? null : (
            <span style={srOnly}>{t(line.kind === "added" ? "artifact.diff.added" : "artifact.diff.removed")}</span>
          )}
          <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{line.text}</span>
        </li>
      ))}
    </ul>
  )
}

const box: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: "6px 8px",
  fontFamily: fonts.mono,
  fontSize: 12,
  lineHeight: 1.5,
  background: colors.canvas,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.control,
  maxHeight: 320,
  overflow: "auto"
}

const srOnly: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap"
}
