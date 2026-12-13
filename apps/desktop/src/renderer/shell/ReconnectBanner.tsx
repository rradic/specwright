import { useGitHubAccount } from "../data/credentials"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors, statusColors } from "../theme/tokens"
import { useUiStore } from "../ui/store"

/** "Reconnect needed" on a project window once GitHub answered 401 to the account's token; it opens Settings → Accounts. */
export function ReconnectBanner() {
  const account = useGitHubAccount()
  const openSettings = useUiStore((s) => s.setActiveScreen)
  if (!account?.reconnect) return null
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "6px 12px",
        background: colors.surface,
        borderBottom: `1px solid ${colors.border}`,
        borderLeft: `3px solid ${statusColors.failed}`,
        fontSize: 13
      }}
    >
      <span style={{ flex: 1 }}>{t("banner.reconnect", { login: account.label })}</span>
      <button type="button" onClick={() => openSettings("settings")} style={secondaryButton()}>
        {t("banner.reconnect.action")}
      </button>
    </div>
  )
}
