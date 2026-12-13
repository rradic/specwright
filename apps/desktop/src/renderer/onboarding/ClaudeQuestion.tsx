import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import type { Question } from "../../shared/bridge"
import { useBridge } from "../bridge/BridgeProvider"
import { credentialsKey } from "../data/credentials"
import { t } from "../i18n/t"
import { ClaudeCredentialField, refusalKey } from "../settings/ClaudeCredentialField"
import { SetupTokenTerminal } from "../terminal/SetupTokenTerminal"
import { colors } from "../theme/tokens"
import { reasonText } from "./reasons"

/**
 * "Claude for builds", answered by the credential stored for the user rather than by a card: while
 * none is stored, `claude setup-token` in the embedded terminal, whose token main captures and
 * stores, and below it the paste field, which always takes a token or an API key.
 */
export function ClaudeQuestion({ project, question, onSaved }: { project: string; question: Question; onSaved: () => void }) {
  const bridge = useBridge()
  const client = useQueryClient()
  const [refused, setRefused] = useState<string>()

  useEffect(
    () =>
      bridge.on("claudeCaptured", (result) => {
        void client.invalidateQueries({ queryKey: credentialsKey })
        if (result.ok) {
          setRefused(undefined)
          onSaved()
        } else {
          setRefused(t("onboarding.claude.captureRefused", { reason: t(refusalKey[result.refusal]) }))
        }
      }),
    [bridge, client, onSaved]
  )

  return (
    <fieldset style={{ margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <legend style={{ padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{t("onboarding.question.claude")}</legend>
      {question.answer === undefined ? (
        <>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{reasonText(question.reason)}</span>
          <span style={{ color: colors.textMuted, fontSize: 12 }}>{t("onboarding.claude.terminalLead")}</span>
          <SetupTokenTerminal project={project} />
          {refused ? (
            <p role="alert" style={{ margin: 0, fontSize: 12 }}>
              {refused}
            </p>
          ) : null}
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
