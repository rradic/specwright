import type { CSSProperties, ReactNode } from "react"
import { colors, fonts, radius, target } from "../theme/tokens"

/** One listed item: its title, neutral tags (scope, state), then a muted detail line (path, description). */
export function ItemRow({
  active,
  onSelect,
  title,
  tags = [],
  detail
}: {
  active: boolean
  onSelect: () => void
  title: string
  tags?: readonly string[]
  detail?: string
}) {
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      onClick={onSelect}
      style={{ ...row, background: active ? colors.raised : "transparent", borderLeftColor: active ? colors.accent : "transparent" }}
    >
      <span style={{ fontSize: 13, color: colors.text }}>{title}</span>
      {tags.length === 0 ? null : (
        <span style={{ display: "flex", gap: 4 }}>
          {tags.map((tag) => (
            <span key={tag} style={tagStyle}>
              {tag}
            </span>
          ))}
        </span>
      )}
      {detail === undefined ? null : <span style={{ fontSize: 11.5, color: colors.textSubtle, fontFamily: fonts.mono }}>{detail}</span>}
    </button>
  )
}

/** A titled group of items, with notes (an empty state) below them. */
export function ItemGroup({ title, notes = [], children }: { title: string; notes?: readonly string[]; children?: ReactNode }) {
  return (
    <section aria-label={title} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <h2 style={groupHeading}>{title}</h2>
      {children}
      {notes.map((text) => (
        <p key={text} style={note}>
          {text}
        </p>
      ))}
    </section>
  )
}

const row: CSSProperties = {
  minHeight: target,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  padding: "6px 8px",
  border: "none",
  borderLeft: "2px solid transparent",
  borderRadius: radius.control,
  textAlign: "left",
  cursor: "pointer",
  fontFamily: fonts.sans
}

export const groupHeading: CSSProperties = {
  margin: "4px 0",
  fontSize: 11.5,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: 0.4,
  color: colors.textSubtle
}

export const note: CSSProperties = { margin: 0, fontSize: 12.5, color: colors.textMuted, lineHeight: 1.5 }

/** A neutral badge: a Library status is no ticket state, so it takes no status colour (CODING_STANDARDS, Screens 1). */
export const badge: CSSProperties = {
  alignSelf: "flex-start",
  padding: "2px 8px",
  border: `1px solid ${colors.border}`,
  borderRadius: 999,
  fontSize: 12,
  color: colors.text
}

const tagStyle: CSSProperties = { ...badge, padding: "0 6px", fontSize: 11, color: colors.textMuted }
