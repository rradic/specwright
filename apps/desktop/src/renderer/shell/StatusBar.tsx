import type { ReactNode } from "react"
import { t } from "../i18n/t"
import { colors, sizes } from "../theme/tokens"

/** The current tab's lane on the start side, connections and the app version on the end side. */
export function StatusBar({ start, end, version }: { start?: ReactNode; end?: ReactNode; version: string | undefined }) {
  return (
    <footer
      role="contentinfo"
      aria-label={t("shell.statusBar.label")}
      style={{
        height: sizes.statusBar,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        padding: "0 12px",
        background: colors.surface,
        borderTop: `1px solid ${colors.border}`,
        fontSize: 11.5,
        color: colors.textMuted
      }}
    >
      <div style={{ display: "flex", gap: 16, alignItems: "center" }}>{start}</div>
      <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
        {end}
        {version ? <span>{t("shell.statusBar.version", { version })}</span> : null}
      </div>
    </footer>
  )
}
