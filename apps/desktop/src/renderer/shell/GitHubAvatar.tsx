import { useGitHubAccount } from "../data/credentials"
import { t } from "../i18n/t"
import { colors, target } from "../theme/tokens"
import { useUiStore } from "../ui/store"

/** The top bar's avatar: the GitHub account's, opening Settings → Accounts; a blank circle until one is connected. */
export function GitHubAvatar() {
  const account = useGitHubAccount()
  const openSettings = useUiStore((s) => s.setActiveScreen)
  return (
    <button
      type="button"
      aria-label={account ? t("shell.avatar.account", { login: account.label }) : t("shell.avatar.none")}
      onClick={() => openSettings("settings")}
      style={{
        width: target,
        height: target,
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: "pointer",
        display: "grid",
        placeItems: "center"
      }}
    >
      {account?.avatar ? (
        <img src={account.avatar} alt="" width={24} height={24} style={{ borderRadius: "50%", display: "block" }} />
      ) : (
        <span style={{ width: 24, height: 24, borderRadius: "50%", background: colors.raised, border: `1px solid ${colors.border}` }} />
      )}
    </button>
  )
}
