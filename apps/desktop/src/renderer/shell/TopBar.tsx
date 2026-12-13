import type { ReactNode } from "react"
import { t } from "../i18n/t"
import { colors, radius, sizes, statusColors, target } from "../theme/tokens"

/** Places later tickets fill: each renders nothing until its feature lands. */
export interface TopBarSlots {
  readonly projectPicker?: ReactNode
  readonly tabs?: ReactNode
  readonly commands?: ReactNode
  readonly agentPicker?: ReactNode
  readonly avatar?: ReactNode
}

export function TopBar({ slots, decisionsWaiting }: { slots: TopBarSlots; decisionsWaiting: number }) {
  return (
    // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: <header> is not interactive; the explicit role lets it carry its label
    <header
      role="banner"
      aria-label={t("shell.topBar.label")}
      style={{
        minHeight: sizes.topBar,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "0 10px",
        background: colors.canvas,
        borderBottom: `1px solid ${colors.border}`
      }}
    >
      <Logo />
      {slots.projectPicker}
      <nav aria-label={t("shell.tabs.label")} style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 0 }}>
        {slots.tabs}
      </nav>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <DecisionsCounter count={decisionsWaiting} />
        {slots.commands}
        {slots.agentPicker}
        {slots.avatar}
      </div>
    </header>
  )
}

function Logo() {
  return (
    <svg role="img" aria-label={t("app.name")} width="20" height="20" viewBox="0 0 24 24" style={{ flex: "0 0 auto", marginRight: 6 }}>
      <rect x="2" y="2" width="20" height="20" rx="6" fill={colors.accent} />
      <path d="M8 8h8M8 12h5M8 16h8" stroke={colors.onAccent} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

/** "N decisions waiting", hidden at zero so the bar asks for attention only when something waits. */
function DecisionsCounter({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span
      role="status"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        minHeight: target,
        padding: "0 10px",
        borderRadius: radius.control,
        background: "rgba(242,180,90,0.12)",
        color: statusColors.running,
        fontSize: 12,
        fontWeight: 500
      }}
    >
      <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: "50%", background: statusColors.running }} />
      {t(count === 1 ? "shell.decisions.waiting.one" : "shell.decisions.waiting.other", { count })}
    </span>
  )
}
