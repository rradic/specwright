import type { Question } from "../../shared/bridge"
import { t } from "../i18n/t"
import { GitHubConnect } from "../settings/GitHubConnect"
import { colors } from "../theme/tokens"
import { reasonText } from "./reasons"

/**
 * "GitHub account", asked when the source or PR is GitHub and answered by the account stored for
 * the user rather than by a card: the device flow, or `gh`'s login when it is installed.
 */
export function GitHubQuestion({ question, onConnected }: { question: Question; onConnected: () => void }) {
  return (
    <fieldset style={{ margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <legend style={{ padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{t("onboarding.question.github")}</legend>
      {question.answer === undefined ? (
        <>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{reasonText(question.reason)}</span>
          <GitHubConnect onConnected={onConnected} ghAvailable={question.options.some((o) => o.value === "gh")} />
        </>
      ) : (
        <>
          <span style={{ fontSize: 13 }}>{t("onboarding.github.connected", { login: question.answer })}</span>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{t("onboarding.github.manage")}</span>
        </>
      )}
    </fieldset>
  )
}
