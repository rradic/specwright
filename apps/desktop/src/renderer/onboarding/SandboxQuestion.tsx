import type { OnboardingAnswers, Question } from "../../shared/bridge"
import { t } from "../i18n/t"
import { SandboxAction } from "../sandbox/SandboxAction"
import { colors } from "../theme/tokens"
import { reasonText } from "./reasons"

/**
 * "Sandbox for builds", answered once the configured runtime runs and holds the image for the
 * current Dockerfile: its state and the one action that moves it on. `onChanged` reads the plan
 * again, which clears the question once the image is built.
 */
export function SandboxQuestion({
  project,
  answers,
  question,
  onChanged
}: {
  project: string
  answers: OnboardingAnswers
  question: Question
  onChanged: () => void
}) {
  if (question.reason.kind !== "sandbox") return null
  return (
    <fieldset style={{ margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <legend style={{ padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{t("onboarding.question.sandbox")}</legend>
      <span style={{ color: colors.textMuted, fontSize: 12 }}>{reasonText(question.reason)}</span>
      <SandboxAction project={project} answers={answers} status={question.reason.status} onChanged={onChanged} />
    </fieldset>
  )
}
