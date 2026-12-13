import type { Question, QuestionId } from "../../shared/bridge"
import { type MessageKey, t } from "../i18n/t"
import { colors, fonts, radius, target } from "../theme/tokens"
import { reasonText } from "./reasons"

/** Source and PR options are named in words; a branch or a path is shown as it is written. */
const named: Partial<Record<QuestionId, Record<string, readonly [MessageKey, MessageKey]>>> = {
  source: {
    local: ["onboarding.option.source.local", "onboarding.option.source.local.detail"],
    github: ["onboarding.option.source.github", "onboarding.option.source.github.detail"]
  },
  pr: {
    github: ["onboarding.option.pr.github", "onboarding.option.pr.github.detail"],
    none: ["onboarding.option.pr.none", "onboarding.option.pr.none.detail"]
  }
}

const titles: Record<QuestionId, MessageKey> = {
  source: "onboarding.question.source",
  pr: "onboarding.question.pr",
  base: "onboarding.question.base",
  github: "onboarding.question.github",
  claude: "onboarding.question.claude",
  sandbox: "onboarding.question.sandbox",
  git: "onboarding.question.git",
  identity: "onboarding.question.identity",
  adr: "onboarding.question.adr",
  glossary: "onboarding.question.glossary"
}

/** One question as a group of option cards; the recommended card is marked and says why. */
export function QuestionCard({ question, onAnswer }: { question: Question; onAnswer: (value: string) => void }) {
  return (
    <fieldset style={{ margin: 0, padding: 0, border: "none", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <legend style={{ padding: 0, marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{t(titles[question.id])}</legend>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 8 }}>
        {question.options.map((option) => {
          const words = named[question.id]?.[option.value]
          const chosen = question.answer === option.value
          const recommended = question.recommended === option.value
          const disabled = option.disabled !== undefined
          // A disabled option says why; the recommended one says what in the repo recommends it.
          const note = option.disabled ? reasonText(option.disabled) : recommended ? reasonText(question.reason) : undefined
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={chosen}
              disabled={disabled}
              onClick={() => onAnswer(option.value)}
              style={{
                minHeight: target,
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 4,
                padding: "10px 12px",
                textAlign: "left",
                borderRadius: radius.item,
                border: `1px solid ${chosen ? colors.accent : colors.border}`,
                background: colors.surface,
                color: disabled ? colors.textSubtle : colors.text,
                cursor: disabled ? "not-allowed" : "pointer",
                font: "inherit",
                fontSize: 13
              }}
            >
              <span style={{ display: "flex", gap: 8, alignItems: "center", width: "100%" }}>
                <span style={{ fontWeight: 500, fontFamily: words ? fonts.sans : fonts.mono }}>{words ? t(words[0]) : option.value}</span>
                {recommended && !disabled ? (
                  <span
                    style={{
                      marginLeft: "auto",
                      padding: "1px 6px",
                      borderRadius: 999,
                      border: `1px solid ${colors.border}`,
                      color: colors.textMuted,
                      fontSize: 11
                    }}
                  >
                    {t("onboarding.recommended")}
                  </span>
                ) : null}
              </span>
              {words ? <span style={{ color: colors.textMuted, fontSize: 12 }}>{t(words[1])}</span> : null}
              {note ? <span style={{ color: colors.textMuted, fontSize: 12 }}>{note}</span> : null}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
