import type { ReactNode } from "react"
import { t } from "../i18n/t"
import type { ScreenDefinition } from "../screens/registry"
import { colors, radius, sizes } from "../theme/tokens"
import type { ActiveScreen } from "../ui/store"

interface ActivityBarProps {
  /** Already in the prototype's order. */
  readonly screens: readonly ScreenDefinition[]
  readonly active: ActiveScreen | undefined
  readonly onSelect: (screen: ActiveScreen) => void
}

/** One button per registered screen, Settings pinned at the bottom. */
export function ActivityBar({ screens, active, onSelect }: ActivityBarProps) {
  return (
    <nav
      aria-label={t("shell.activityBar.label")}
      style={{
        flex: `0 0 ${sizes.activityBar}px`,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 4,
        padding: "10px 0",
        background: colors.surface,
        borderRight: `1px solid ${colors.border}`
      }}
    >
      {screens.map(({ id, label, icon: Icon }) => (
        <ActivityItem key={id} label={t(label)} selected={active === id} onClick={() => onSelect(id)}>
          <Icon />
        </ActivityItem>
      ))}
      <div style={{ flex: 1 }} />
      <ActivityItem label={t("screen.settings")} selected={active === "settings"} onClick={() => onSelect("settings")}>
        <SettingsIcon />
      </ActivityItem>
    </nav>
  )
}

function ActivityItem({
  label,
  selected,
  onClick,
  children
}: {
  label: string
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="sw-activity-item"
      aria-label={label}
      title={label}
      aria-pressed={selected}
      onClick={onClick}
      style={{
        width: sizes.activityItem,
        height: sizes.activityItem,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
        border: 0,
        borderRadius: radius.item,
        background: selected ? colors.raised : "transparent",
        color: selected ? colors.text : colors.textMuted
      }}
    >
      {children}
    </button>
  )
}

function SettingsIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    >
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  )
}
