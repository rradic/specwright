import { useOpenSetupQuestions } from "../data/setup"
import { t } from "../i18n/t"
import { secondaryButton } from "../settings/buttons"
import { colors } from "../theme/tokens"

/**
 * "Setup incomplete" on a configured project's window while onboarding's plan still has open
 * questions on this machine (a colleague's committed config on a fresh machine, ticket #45); it
 * opens onboarding with only those.
 */
export function SetupBanner({ project, onFinish }: { project: string; onFinish: () => void }) {
  const { data: open } = useOpenSetupQuestions(project)
  if (!open || open.length === 0) return null
  return (
    <div
      role="alert"
      aria-labelledby="setup-incomplete"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "6px 12px",
        background: colors.surface,
        borderBottom: `1px solid ${colors.border}`,
        borderLeft: `3px solid ${colors.textMuted}`,
        fontSize: 13
      }}
    >
      <span style={{ flex: 1 }}>
        <strong id="setup-incomplete" style={{ fontWeight: 600, marginRight: 8 }}>
          {t("banner.setupIncomplete")}
        </strong>
        {t(open.length === 1 ? "banner.setupIncomplete.detail.one" : "banner.setupIncomplete.detail.other", { count: open.length })}
      </span>
      <button type="button" onClick={onFinish} style={secondaryButton()}>
        {t("banner.setupIncomplete.action")}
      </button>
    </div>
  )
}
