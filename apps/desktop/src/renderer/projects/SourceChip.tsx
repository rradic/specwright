import type { ProjectSource } from "../../shared/bridge"
import { t } from "../i18n/t"
import { colors, fonts } from "../theme/tokens"

/** The project's source as a neutral chip: it names a setting, not a state or an action. */
export function SourceChip({ source }: { source: ProjectSource }) {
  return (
    <span
      style={{
        flex: "0 0 auto",
        padding: "2px 8px",
        borderRadius: 999,
        border: `1px solid ${colors.border}`,
        color: source === "unset" ? colors.textSubtle : colors.textMuted,
        fontFamily: fonts.mono,
        fontSize: 11,
        fontStyle: source === "unset" ? "italic" : "normal"
      }}
    >
      {t(`project.source.${source}`)}
    </span>
  )
}

export function FolderIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ flex: "0 0 auto" }}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" stroke={colors.textMuted} strokeWidth="1.8" />
    </svg>
  )
}
