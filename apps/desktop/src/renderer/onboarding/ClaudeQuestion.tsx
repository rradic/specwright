import type { Question } from "../../shared/bridge"
import { t } from "../i18n/t"
import { ClaudeCredentialField } from "../settings/ClaudeCredentialField"
import { colors } from "../theme/tokens"
import { reasonText } from "./reasons"

/**
 * "Claude for builds", answered by the credential stored for the user rather than by a card:
 * a paste field while none is stored (the embedded `claude setup-token` terminal comes later).
 */
export function ClaudeQuestion({ question, onSaved }: { question: Question; onSaved: () => void }) {
  return (
    <fieldset style={{ margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <legend style={{ padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{t("onboarding.question.claude")}</legend>
      {question.answer === undefined ? (
        <>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{reasonText(question.reason)}</span>
          <ClaudeCredentialField onSaved={onSaved} />
        </>
      ) : (
        <>
          <span style={{ fontSize: 13 }}>
            {t(question.answer === "apiKey" ? "onboarding.claude.connected.apiKey" : "onboarding.claude.connected.oauthToken")}
          </span>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{t("onboarding.claude.manage")}</span>
        </>
      )}
    </fieldset>
  )
}
